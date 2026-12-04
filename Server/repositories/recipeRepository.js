const RECIPE_QUERY_FIELDS = `
  SELECT r.id, r.name, r.image, r.time_minutes, r.category, r.description, r.steps,
         ri.ingredient_id, ri.position, i.id AS resolved_ingredient_id, i.name AS ingredient_name
  FROM recipes AS r
  LEFT JOIN recipe_ingredients AS ri ON ri.recipe_id = r.id
  LEFT JOIN ingredients AS i ON i.id = ri.ingredient_id`;

function parseSteps(value) {
  let steps = value;
  if (typeof steps === 'string') {
    try {
      steps = JSON.parse(steps);
    } catch {
      throw new Error('Stored recipe steps are malformed');
    }
  }
  if (!Array.isArray(steps) || !steps.every((step) => typeof step === 'string')) {
    throw new Error('Stored recipe steps are not a string array');
  }
  return steps;
}

function mapRecipeRows(rows) {
  const recipes = new Map();
  for (const row of rows) {
    let recipe = recipes.get(row.id);
    if (!recipe) {
      recipe = {
        id: String(row.id),
        name: row.name,
        image: row.image ?? null,
        time: row.time_minutes === null ? null : Number(row.time_minutes),
        category: row.category ?? null,
        description: row.description ?? null,
        ingredients: [],
        steps: parseSteps(row.steps),
      };
      recipes.set(row.id, recipe);
    }

    if (row.ingredient_id !== null && row.ingredient_id !== undefined) {
      if (row.resolved_ingredient_id === null || row.resolved_ingredient_id === undefined) {
        throw new Error('A recipe ingredient could not be resolved');
      }
      if (typeof row.ingredient_name !== 'string') {
        throw new Error('A recipe ingredient name is invalid');
      }
      recipe.ingredients.push(row.ingredient_name);
    }
  }
  return [...recipes.values()];
}

export async function list(database) {
  const [rows] = await database.execute(
    `${RECIPE_QUERY_FIELDS} ORDER BY r.id ASC, ri.position ASC`,
  );
  return mapRecipeRows(rows);
}

export async function findById(database, id) {
  const [rows] = await database.execute(
    `${RECIPE_QUERY_FIELDS} WHERE r.id = ? ORDER BY ri.position ASC`,
    [id],
  );
  const [recipe] = mapRecipeRows(rows);
  return recipe ?? null;
}

export { mapRecipeRows, parseSteps };
