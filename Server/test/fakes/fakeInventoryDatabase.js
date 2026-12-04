export function createFakeInventoryDatabase({ inventory = [], identityRows = [{ id: 7 }] } = {}) {
  const state = {
    ingredients: new Map(),
    inventory: new Map(inventory.map((item) => [item.id, { ...item }])),
    nextIngredientId: 1,
  };
  const calls = [];
  const metrics = { commits: 0, rollbacks: 0, releases: 0 };
  const database = {
    calls,
    metrics,
    state,
    failWhen: null,
    async execute(sql, params = []) {
      return execute(sql, params, state);
    },
    async getConnection() {
      let transactionState = null;
      return {
        async beginTransaction() {
          transactionState = {
            ingredients: new Map([...state.ingredients].map(([key, value]) => [key, { ...value }])),
            inventory: new Map([...state.inventory].map(([key, value]) => [key, { ...value }])),
            nextIngredientId: state.nextIngredientId,
          };
        },
        async execute(sql, params = []) {
          return execute(sql, params, transactionState || state);
        },
        async commit() {
          state.ingredients = transactionState.ingredients;
          state.inventory = transactionState.inventory;
          state.nextIngredientId = transactionState.nextIngredientId;
          transactionState = null;
          metrics.commits += 1;
        },
        async rollback() {
          transactionState = null;
          metrics.rollbacks += 1;
        },
        release() {
          metrics.releases += 1;
        },
      };
    },
  };

  function execute(sql, params, activeState) {
    calls.push({ sql, params: [...params] });
    if (database.failWhen?.(sql, params)) {
      const error = database.failWhen.error || new Error('simulated database failure');
      database.failWhen = null;
      throw error;
    }

    const normalizedSql = sql.replace(/\s+/g, ' ').trim();
    if (normalizedSql.startsWith('SELECT id FROM users WHERE is_demo = 1')) {
      return [[...identityRows]];
    }
    if (normalizedSql.startsWith('SELECT id, name, quantity, calories, serving_size, unit FROM inventory_items WHERE user_id = ? ORDER BY id')) {
      const [userId] = params;
      const rows = [...activeState.inventory.values()]
        .filter((item) => String(item.user_id) === String(userId))
        .sort((left, right) => left.id.localeCompare(right.id));
      return [rows.map((item) => ({ ...item }))];
    }
    if (normalizedSql.startsWith('INSERT INTO ingredients')) {
      const [name, normalizedName] = params;
      if (!activeState.ingredients.has(normalizedName)) {
        activeState.ingredients.set(normalizedName, {
          id: activeState.nextIngredientId++,
          name,
          normalized_name: normalizedName,
        });
      }
      return [{ affectedRows: 1 }];
    }
    if (normalizedSql.startsWith('SELECT id FROM ingredients WHERE normalized_name = ?')) {
      const [normalizedName] = params;
      const ingredient = activeState.ingredients.get(normalizedName);
      return [ingredient ? [{ id: ingredient.id }] : []];
    }
    if (normalizedSql.startsWith('INSERT INTO inventory_items')) {
      const [id, userId, ingredientId, name, quantity, calories, servingSize, unit] = params;
      activeState.inventory.set(id, {
        id,
        user_id: userId,
        ingredient_id: ingredientId,
        name,
        quantity,
        calories,
        serving_size: servingSize,
        unit,
      });
      return [{ affectedRows: 1 }];
    }
    if (normalizedSql.startsWith('SELECT id, name, quantity, calories, serving_size, unit FROM inventory_items WHERE user_id = ? AND id = ?')) {
      const [userId, id] = params;
      const item = activeState.inventory.get(id);
      return [item && String(item.user_id) === String(userId) ? [{ ...item }] : []];
    }
    if (normalizedSql.startsWith('UPDATE inventory_items SET ')) {
      const match = normalizedSql.match(/^UPDATE inventory_items SET (.+) WHERE user_id = \? AND id = \?$/);
      if (!match) throw new Error(`Unrecognized update SQL: ${normalizedSql}`);
      const assignments = match[1].split(', ');
      const userId = params.at(-2);
      const id = params.at(-1);
      const item = activeState.inventory.get(id);
      if (!item || String(item.user_id) !== String(userId)) return [{ affectedRows: 0 }];
      const columns = { name: 'name', quantity: 'quantity', calories: 'calories', serving_size: 'serving_size', unit: 'unit' };
      let changed = false;
      assignments.forEach((assignment, index) => {
        const column = assignment.split(' = ')[0];
        const value = params[index];
        if (item[columns[column]] !== value) changed = true;
        item[columns[column]] = value;
      });
      return [{ affectedRows: changed ? 1 : 0 }];
    }
    if (normalizedSql.startsWith('DELETE FROM inventory_items WHERE user_id = ? AND id = ?')) {
      const [userId, id] = params;
      const item = activeState.inventory.get(id);
      if (!item || String(item.user_id) !== String(userId)) return [{ affectedRows: 0 }];
      activeState.inventory.delete(id);
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unrecognized fake SQL: ${normalizedSql}`);
  }

  return database;
}
