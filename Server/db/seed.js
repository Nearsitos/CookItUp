import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
dotenv.config({ path: path.join(root, '.env') });
const db = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  connectionLimit: 2,
});
const readJson = async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8'));

async function main() {
  const [inventory, recipes] = await Promise.all([
    readJson('client/data/inventory.json'), readJson('client/data/recipes.json'),
  ]);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [existing] = await connection.execute('SELECT id FROM users WHERE is_demo = 1 AND display_name = ? LIMIT 1', ['CookItUp starter demo']);
    let userId = existing[0]?.id;
    if (!userId) {
      const [inserted] = await connection.execute('INSERT INTO users (display_name, is_demo) VALUES (?, 1)', ['CookItUp starter demo']);
      userId = inserted.insertId;
    }

    for (const item of inventory) {
      const normalized = item.name.trim().toLocaleLowerCase('en');
      await connection.execute('INSERT INTO ingredients (name, normalized_name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)', [item.name, normalized]);
      const [[ingredient]] = await connection.execute('SELECT id FROM ingredients WHERE normalized_name = ?', [normalized]);
      await connection.execute(`INSERT INTO inventory_items (id, user_id, ingredient_id, name, quantity, calories, serving_size, unit)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE ingredient_id = VALUES(ingredient_id), name = VALUES(name), quantity = VALUES(quantity), calories = VALUES(calories), serving_size = VALUES(serving_size), unit = VALUES(unit)`,
      [item.id, userId, ingredient.id, item.name, item.quantity, item.calories, item.servingSize, item.unit]);
    }

    for (const recipe of recipes) {
      await connection.execute(`INSERT INTO recipes (id, name, image, time_minutes, category, description, steps, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        ON DUPLICATE KEY UPDATE name = VALUES(name), image = VALUES(image), time_minutes = VALUES(time_minutes), category = VALUES(category), description = VALUES(description), steps = VALUES(steps), is_demo = 1`,
      [recipe.id, recipe.name, recipe.image ?? null, recipe.time, recipe.category, recipe.description, JSON.stringify(recipe.steps)]);
      await connection.execute('DELETE FROM recipe_ingredients WHERE recipe_id = ?', [recipe.id]);
      for (const [position, name] of recipe.ingredients.entries()) {
        const normalized = name.trim().toLocaleLowerCase('en');
        await connection.execute('INSERT INTO ingredients (name, normalized_name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)', [name, normalized]);
        const [[ingredient]] = await connection.execute('SELECT id FROM ingredients WHERE normalized_name = ?', [normalized]);
        await connection.execute('INSERT INTO recipe_ingredients (recipe_id, ingredient_id, position) VALUES (?, ?, ?)', [recipe.id, ingredient.id, position]);
      }
    }
    await connection.commit();
    console.log(`Imported ${inventory.length} demo inventory records and ${recipes.length} demo recipes from client/data/.`);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); await db.end(); }
}

main().catch((error) => { console.error(`Seed import failed: ${error.message}`); process.exitCode = 1; });
