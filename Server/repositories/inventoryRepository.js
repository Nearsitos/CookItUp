const SELECT_FIELDS = `id, name, quantity, calories, serving_size, unit`;

function toApiItem(row) {
  const numeric = (value) => value === null || value === undefined ? null : Number(value);
  return {
    id: String(row.id),
    name: row.name,
    quantity: numeric(row.quantity),
    calories: numeric(row.calories),
    servingSize: numeric(row.serving_size),
    unit: row.unit ?? null,
  };
}

export async function listByUserId(database, userId) {
  const [rows] = await database.execute(
    `SELECT ${SELECT_FIELDS} FROM inventory_items WHERE user_id = ? ORDER BY id`,
    [userId],
  );
  return rows.map(toApiItem);
}

export async function resolveIngredient(connection, name) {
  const normalizedName = name.trim().toLocaleLowerCase('en');
  await connection.execute(
    `INSERT INTO ingredients (name, normalized_name) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE normalized_name = VALUES(normalized_name)`,
    [name, normalizedName],
  );
  const [rows] = await connection.execute(
    'SELECT id FROM ingredients WHERE normalized_name = ?',
    [normalizedName],
  );
  if (rows.length !== 1) throw new Error('Ingredient could not be resolved');
  return rows[0].id;
}

export async function insertItem(connection, item) {
  await connection.execute(
    `INSERT INTO inventory_items
      (id, user_id, ingredient_id, name, quantity, calories, serving_size, unit)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      item.id,
      item.userId,
      item.ingredientId,
      item.name,
      item.quantity,
      item.calories,
      item.servingSize,
      item.unit ?? null,
    ],
  );
}

export async function findById(database, userId, id) {
  const [rows] = await database.execute(
    `SELECT ${SELECT_FIELDS} FROM inventory_items WHERE user_id = ? AND id = ? LIMIT 1`,
    [userId, id],
  );
  return rows.length ? toApiItem(rows[0]) : null;
}

const PATCH_COLUMNS = Object.freeze({
  name: 'name',
  quantity: 'quantity',
  calories: 'calories',
  servingSize: 'serving_size',
  unit: 'unit',
});

export async function patchById(database, userId, id, patch) {
  const entries = Object.entries(patch);
  const assignments = entries.map(([field]) => `${PATCH_COLUMNS[field]} = ?`);
  const values = entries.map(([, value]) => value);
  await database.execute(
    `UPDATE inventory_items SET ${assignments.join(', ')} WHERE user_id = ? AND id = ?`,
    [...values, userId, id],
  );
  return findById(database, userId, id);
}

export async function deleteById(database, userId, id) {
  const [result] = await database.execute(
    'DELETE FROM inventory_items WHERE user_id = ? AND id = ?',
    [userId, id],
  );
  return result.affectedRows > 0;
}

export { toApiItem };
