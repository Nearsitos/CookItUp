import { createFakeInventoryDatabase } from './fakeInventoryDatabase.js';
import { createFakeRecipeDatabase } from './fakeRecipeDatabase.js';

export function createFakeApiDatabase({
  inventory = [],
  identityRows = [{ id: 7 }],
  recipeRows = [],
  recipeDetailRows = recipeRows,
} = {}) {
  const inventoryDatabase = createFakeInventoryDatabase({ inventory, identityRows });
  const recipeDatabase = createFakeRecipeDatabase({
    collectionRows: recipeRows,
    detailRows: recipeDetailRows,
  });

  return {
    inventoryDatabase,
    recipeDatabase,
    execute(sql, params) {
      if (sql.includes('FROM recipes AS r')) return recipeDatabase.execute(sql, params);
      return inventoryDatabase.execute(sql, params);
    },
    getConnection() {
      return inventoryDatabase.getConnection();
    },
  };
}
