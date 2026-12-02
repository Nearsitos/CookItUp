import { describe, expect, it } from 'vitest';
import { createRecipeRouter } from '../routes/recipeRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { createFakeRecipeDatabase } from './fakes/fakeRecipeDatabase.js';

const basicRecipeRow = {
  id: 'spinach-feta-omelet',
  name: 'Spinach & feta omelet',
  image: 'https://example.test/omelet.jpg',
  time_minutes: 15,
  category: 'Breakfast',
  description: 'A quick omelet.',
  steps: JSON.stringify(['Whisk eggs.', 'Cook gently.']),
};

function ingredientRow(recipe, position, id, name) {
  return {
    ...recipe,
    ingredient_id: id,
    position,
    resolved_ingredient_id: id,
    ingredient_name: name,
  };
}

let router;
let database;

function setup(options = {}) {
  database = createFakeRecipeDatabase(options);
  router = createRecipeRouter({ database });
  return database;
}

async function send(path) {
  const routePath = path.replace(/^\/api\/recipes/, '') || '/';
  const route = router.stack
    .map((layer) => layer.route)
    .find((candidate) => candidate?.path === (routePath === '/' ? '/' : '/:id') && candidate.methods.get);
  if (!route) throw new Error(`No GET route for ${path}`);

  const response = {
    statusCode: 200,
    body: undefined,
    ended: false,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; this.ended = true; return this; },
  };
  const req = {
    method: 'GET',
    params: routePath === '/' ? {} : { id: decodeURIComponent(routePath.slice(1)) },
    validated: {},
  };
  let forwardedError;
  const handlers = route.stack.map((layer) => layer.handle);

  async function invoke(index) {
    if (index >= handlers.length || response.ended || forwardedError) return;
    let nextPromise;
    const next = (error) => {
      if (error) {
        forwardedError = error;
        return;
      }
      nextPromise = invoke(index + 1);
      return nextPromise;
    };
    try {
      await handlers[index](req, response, next);
      if (nextPromise) await nextPromise;
    } catch (error) {
      forwardedError = error;
    }
  }

  await invoke(0);
  if (forwardedError) errorHandler(forwardedError, req, response, () => {});
  return { status: response.statusCode, body: response.body };
}

describe('recipe retrieval API', () => {
  it('retrieves the shared collection and maps database fields to frontend fields', async () => {
    setup({ collectionRows: [
      ingredientRow(basicRecipeRow, 0, 1, 'Eggs'),
      ingredientRow(basicRecipeRow, 1, 2, 'Baby spinach'),
    ] });

    const response = await send('/api/recipes');

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{
      id: 'spinach-feta-omelet',
      name: 'Spinach & feta omelet',
      image: 'https://example.test/omelet.jpg',
      time: 15,
      category: 'Breakfast',
      description: 'A quick omelet.',
      ingredients: ['Eggs', 'Baby spinach'],
      steps: ['Whisk eggs.', 'Cook gently.'],
    }]);
  });

  it('orders detail ingredients by recipe_ingredients.position', async () => {
    setup({ detailRows: [
      ingredientRow(basicRecipeRow, 2, 3, 'Feta cheese'),
      ingredientRow(basicRecipeRow, 0, 1, 'Eggs'),
      ingredientRow(basicRecipeRow, 1, 2, 'Baby spinach'),
    ] });

    const response = await send('/api/recipes/spinach-feta-omelet');

    expect(response.status).toBe(200);
    expect(response.body.ingredients).toEqual(['Eggs', 'Baby spinach', 'Feta cheese']);
    expect(database.calls[0].sql).toContain('ORDER BY ri.position ASC');
    expect(database.calls[0].params).toEqual(['spinach-feta-omelet']);
  });

  it('returns steps as an array and includes only ingredient names supported by the schema', async () => {
    setup({ detailRows: [ingredientRow(basicRecipeRow, 0, 1, 'Eggs')] });
    const response = await send('/api/recipes/spinach-feta-omelet');

    expect(Array.isArray(response.body.steps)).toBe(true);
    expect(response.body.ingredients).toEqual(['Eggs']);
    expect(response.body.ingredients[0]).toBeTypeOf('string');
  });

  it('returns empty ingredient and step arrays safely', async () => {
    setup({ detailRows: [{ ...basicRecipeRow, steps: '[]', ingredient_id: null, position: null, resolved_ingredient_id: null, ingredient_name: null }] });
    const response = await send('/api/recipes/spinach-feta-omelet');

    expect(response.status).toBe(200);
    expect(response.body.ingredients).toEqual([]);
    expect(response.body.steps).toEqual([]);
  });

  it('returns 404 when the recipe does not exist', async () => {
    setup({ detailRows: [] });
    const response = await send('/api/recipes/no-such-recipe');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Recipe not found' } });
  });

  it('validates recipe IDs before querying', async () => {
    setup();
    const response = await send(`/api/recipes/${'x'.repeat(101)}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(database.calls).toHaveLength(0);
  });

  it('handles malformed stored step JSON with a safe error response', async () => {
    setup({ detailRows: [{ ...basicRecipeRow, steps: '{invalid json' }] });
    const response = await send('/api/recipes/spinach-feta-omelet');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });

  it('does not return a partially assembled recipe when an ingredient relationship is unresolved', async () => {
    setup({ detailRows: [{
      ...basicRecipeRow,
      ingredient_id: 999,
      position: 0,
      resolved_ingredient_id: null,
      ingredient_name: null,
    }] });
    const response = await send('/api/recipes/spinach-feta-omelet');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });

  it('uses one collection query for all recipes and orders rows explicitly', async () => {
    const secondRecipe = { ...basicRecipeRow, id: 'tomato-pasta', name: 'Tomato pasta' };
    setup({ collectionRows: [
      ingredientRow(secondRecipe, 0, 3, 'Pasta'),
      ingredientRow(basicRecipeRow, 1, 2, 'Spinach'),
      ingredientRow(basicRecipeRow, 0, 1, 'Eggs'),
    ] });

    const response = await send('/api/recipes');

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(2);
    expect(database.calls).toHaveLength(1);
    expect(database.calls[0].sql).toContain('ORDER BY r.id ASC, ri.position ASC');
  });

  it('returns a safe error if collection SQL fails', async () => {
    setup({ failure: new Error('private database details') });
    const response = await send('/api/recipes');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
    expect(JSON.stringify(response.body)).not.toContain('private database details');
  });

  it('binds the detail ID as a parameter', async () => {
    setup({ detailRows: [basicRecipeRow] });
    await send('/api/recipes/recipe-1');

    expect(database.calls[0].sql).toContain('WHERE r.id = ?');
    expect(database.calls[0].sql).not.toContain('recipe-1');
    expect(database.calls[0].params).toEqual(['recipe-1']);
  });
});
