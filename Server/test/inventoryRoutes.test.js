import { describe, expect, it } from 'vitest';
import { createInventoryRouter } from '../routes/inventoryRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { createFakeInventoryDatabase } from './fakes/fakeInventoryDatabase.js';

const starterItem = {
  id: 'food-1',
  user_id: 7,
  ingredient_id: 1,
  name: 'Avocado',
  quantity: 2,
  calories: 160,
  serving_size: 100,
  unit: 'piece',
  expires_at: null,
  created_at: 'internal',
};
const otherUserItem = {
  ...starterItem,
  id: 'private-item',
  user_id: 8,
  name: 'Private food',
};

let database;
let router;

async function startApi(options = {}) {
  database = createFakeInventoryDatabase(options);
  router = createInventoryRouter({ database });
  return database;
}

async function send(path, { method = 'GET', body, headers = {} } = {}) {
  const routePath = path.split('?')[0].replace(/^\/api\/inventory/, '') || '/';
  const route = router.stack
    .map((layer) => layer.route)
    .find((candidate) => candidate?.path === (routePath === '/' ? '/' : '/:id') && candidate.methods[method.toLowerCase()]);
  if (!route) throw new Error(`No route for ${method} ${path}`);

  const response = {
    statusCode: 200,
    body: undefined,
    ended: false,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; this.ended = true; return this; },
    end() { this.ended = true; return this; },
  };
  const req = {
    method,
    body,
    headers,
    query: Object.fromEntries(new URL(`http://localhost${path}`).searchParams),
    params: routePath === '/' ? {} : { id: decodeURIComponent(routePath.slice(1)) },
    validated: {},
    user: { id: 7 },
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

describe('inventory API', () => {
  it('GET returns only the resolved user inventory with frontend fields', async () => {
    const db = await startApi({ inventory: [starterItem, otherUserItem] });

    const response = await send('/api/inventory?user_id=8', {
      headers: { 'x-user-id': '8' },
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{
      id: 'food-1', name: 'Avocado', quantity: 2, calories: 160, servingSize: 100, unit: 'piece',
    }]);
    expect(Object.keys(response.body[0])).toEqual([
      'id', 'name', 'quantity', 'calories', 'servingSize', 'unit',
    ]);
    const listCall = db.calls.find(({ sql }) => sql.includes('FROM inventory_items WHERE user_id = ? ORDER BY id'));
    expect(listCall.params).toEqual([7]);
  });

  it('POST creates an item for req.user and resolves a shared ingredient', async () => {
    const db = await startApi();
    const response = await send('/api/inventory', {
      method: 'POST',
      body: { name: '  Baby Spinach ', quantity: 1.5, calories: 23, servingSize: 100, unit: 'bag' },
    });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      name: 'Baby Spinach', quantity: 1.5, calories: 23, servingSize: 100, unit: 'bag',
    });
    expect(response.body.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(db.state.inventory.get(response.body.id).user_id).toBe(7);
    expect(db.state.inventory.get(response.body.id).ingredient_id).toBe(1);
    expect(db.state.ingredients.has('baby spinach')).toBe(true);
    expect(db.metrics.commits).toBe(1);
    expect(db.metrics.rollbacks).toBe(0);
  });

  it('rejects a client-supplied user ID rather than trusting it', async () => {
    const db = await startApi();
    const response = await send('/api/inventory', {
      method: 'POST',
      body: { name: 'Rice', quantity: 1, calories: 100, servingSize: 100, user_id: 8 },
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(db.state.inventory.size).toBe(0);
  });

  it.each([
    [{ name: '   ', quantity: 1, calories: 1, servingSize: 1 }, 'name'],
    [{ name: 'Rice', quantity: -1, calories: 1, servingSize: 1 }, 'quantity'],
    [{ name: 'Rice', quantity: '1', calories: 1, servingSize: 1 }, 'quantity'],
    [{ name: 'Rice', quantity: 1, calories: -1, servingSize: 1 }, 'calories'],
    [{ name: 'Rice', quantity: 1, calories: 1, servingSize: 0 }, 'servingSize'],
    [{ name: 'Rice', quantity: 1, calories: 1, servingSize: 1, unit: '' }, 'unit'],
  ])('rejects invalid inventory input %j', async (body, field) => {
    await startApi();
    const response = await send('/api/inventory', { method: 'POST', body });
    expect(response.status).toBe(400);
    expect(response.body.error.details[0].field).toBe(field);
  });

  it('uses SQL placeholders for values, including names that look like SQL', async () => {
    const db = await startApi();
    const name = "Rice'); DELETE FROM users; --";
    const response = await send('/api/inventory', {
      method: 'POST',
      body: { name, quantity: 1, calories: 10, servingSize: 10 },
    });

    expect(response.status).toBe(201);
    const ingredientInsert = db.calls.find(({ sql }) => sql.includes('INSERT INTO ingredients'));
    expect(ingredientInsert.sql).toContain('VALUES (?, ?)');
    expect(ingredientInsert.sql).not.toContain(name);
    expect(ingredientInsert.params).toEqual([name, name.toLocaleLowerCase('en')]);
  });

  it('rolls back ingredient and inventory writes when item creation fails', async () => {
    const db = await startApi();
    db.failWhen = (sql) => sql.includes('INSERT INTO inventory_items');
    db.failWhen.error = new Error('private SQL failure');

    const response = await send('/api/inventory', {
      method: 'POST',
      body: { name: 'Rice', quantity: 1, calories: 10, servingSize: 10 },
    });

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
    expect(db.state.ingredients.size).toBe(0);
    expect(db.state.inventory.size).toBe(0);
    expect(db.metrics.rollbacks).toBe(1);
    expect(db.metrics.commits).toBe(0);
  });

  it('PATCH changes only supplied fields', async () => {
    const db = await startApi({ inventory: [starterItem] });
    const response = await send('/api/inventory/food-1', {
      method: 'PATCH',
      body: { quantity: 4 },
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: 'food-1', name: 'Avocado', quantity: 4, calories: 160, servingSize: 100, unit: 'piece',
    });
    const update = db.calls.find(({ sql }) => sql.startsWith('UPDATE inventory_items SET'));
    expect(update.sql).toContain('SET quantity = ? WHERE user_id = ? AND id = ?');
    expect(update.params).toEqual([4, 7, 'food-1']);
  });

  it('PATCH distinguishes omitted fields from explicit null values', async () => {
    const db = await startApi({ inventory: [starterItem] });
    const response = await send('/api/inventory/food-1', {
      method: 'PATCH',
      body: { calories: null, unit: null },
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: 'food-1', name: 'Avocado', quantity: 2, calories: null, servingSize: 100, unit: null,
    });
    const update = db.calls.find(({ sql }) => sql.startsWith('UPDATE inventory_items SET'));
    expect(update.params).toEqual([null, null, 7, 'food-1']);
  });

  it('PATCH cannot change ownership or server-managed identifiers', async () => {
    await startApi({ inventory: [starterItem] });
    const response = await send('/api/inventory/food-1', {
      method: 'PATCH',
      body: { user_id: 8, id: 'other-id', quantity: 3 },
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it.each(['missing-id', 'private-item'])('PATCH returns the same 404 for absent and non-owned IDs (%s)', async (id) => {
    const db = await startApi({ inventory: [otherUserItem] });
    const response = await send(`/api/inventory/${id}`, {
      method: 'PATCH', body: { quantity: 3 },
    });
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Inventory item not found' },
    });
    const update = db.calls.find(({ sql }) => sql.startsWith('UPDATE inventory_items SET'));
    expect(update.params.slice(-2)).toEqual([7, id]);
  });

  it.each(['missing-id', 'private-item'])('DELETE returns the same 404 for absent and non-owned IDs (%s)', async (id) => {
    const db = await startApi({ inventory: [otherUserItem] });
    const response = await send(`/api/inventory/${id}`, { method: 'DELETE' });
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Inventory item not found' },
    });
    const deletion = db.calls.find(({ sql }) => sql.startsWith('DELETE FROM inventory_items'));
    expect(deletion.params).toEqual([7, id]);
  });

  it('DELETE removes a matching item and returns no body', async () => {
    const db = await startApi({ inventory: [starterItem] });
    const response = await send('/api/inventory/food-1', { method: 'DELETE' });
    expect(response.status).toBe(204);
    expect(response.body).toBeUndefined();
    expect(db.state.inventory.size).toBe(0);
  });

  it('returns a generic error response when inventory SQL fails', async () => {
    const db = await startApi();
    db.failWhen = (sql) => sql.includes('FROM inventory_items WHERE user_id = ? ORDER BY id');
    db.failWhen.error = new Error('private database details');

    const response = await send('/api/inventory');
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
    expect(JSON.stringify(response.body)).not.toContain('private database details');
  });
});
