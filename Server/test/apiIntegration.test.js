import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, getCorsOrigins, getServerConfig } from '../app.js';
import { createFakeApiDatabase } from './fakes/fakeApiDatabase.js';

const ownedInventory = {
  id: 'food-1', user_id: 7, ingredient_id: 1, name: 'Avocado', quantity: 2,
  calories: 160, serving_size: 100, unit: 'piece', expires_at: null,
};
const foreignInventory = { ...ownedInventory, id: 'private-item', user_id: 8, name: 'Private food' };
const recipeRow = {
  id: 'tomato-pasta', name: 'Tomato pasta', image: null, time_minutes: 20,
  category: 'Dinner', description: 'A quick pasta.', steps: '["Boil pasta.","Serve."]',
  ingredient_id: 3, position: 0, resolved_ingredient_id: 3, ingredient_name: 'Pasta',
};

let server;
let database;
let baseUrl;

beforeEach(() => vi.stubEnv('NODE_ENV', 'development'));

afterEach(async () => {
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  server = undefined;
  vi.unstubAllEnvs();
});

async function startApp(options = {}) {
  database = createFakeApiDatabase(options);
  server = createApp({ database }).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  return database;
}

async function request(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : undefined,
    headers: response.headers,
  };
}

describe('server configuration', () => {
  it('defaults to loopback host and port 3000', () => {
    expect(getServerConfig({})).toEqual({ host: '127.0.0.1', port: 3000 });
  });

  it('uses explicitly configured host and port', () => {
    expect(getServerConfig({ HOST: '100.113.155.0', PORT: '8001' }))
      .toEqual({ host: '100.113.155.0', port: 8001 });
  });

  it('defaults CORS to local development frontend origins', () => {
    expect(getCorsOrigins({})).toEqual([
      'http://localhost:8000',
      'http://127.0.0.1:8000',
    ]);
  });
});

describe('Express API integration', () => {
  it.each([
    'http://localhost:8000',
    'http://127.0.0.1:8000',
  ])('allows the local frontend origin %s', async (origin) => {
    await startApp();
    const response = await request('/api/recipes', { headers: { Origin: origin } });

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(origin);
  });

  it('allows a Tailscale frontend origin listed in CORS_ORIGINS', async () => {
    vi.stubEnv('CORS_ORIGINS', 'http://100.113.155.0:8000, https://team.example.test');
    await startApp();
    const response = await request('/api/recipes', {
      headers: { Origin: 'http://100.113.155.0:8000' },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('http://100.113.155.0:8000');
  });

  it('rejects a browser origin that is not in CORS_ORIGINS', async () => {
    await startApp();
    const response = await request('/api/recipes', {
      headers: { Origin: 'https://unapproved.example.test' },
    });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('allows requests without an Origin header', async () => {
    await startApp();
    const response = await request('/api/recipes');

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('runs inventory GET, POST, PATCH, and DELETE through the app and development identity', async () => {
    const db = await startApp({ inventory: [ownedInventory, foreignInventory] });
    const list = await request('/api/inventory?user_id=8', { headers: { 'x-user-id': '8' } });
    expect(list.status).toBe(200);
    expect(list.body).toEqual([{
      id: 'food-1', name: 'Avocado', quantity: 2, calories: 160, servingSize: 100, unit: 'piece',
    }]);

    const created = await request('/api/inventory', {
      method: 'POST',
      body: { name: 'Spinach', quantity: 1, calories: 23, servingSize: 100, unit: 'bag' },
    });
    expect(created.status).toBe(201);
    expect(db.inventoryDatabase.state.inventory.get(created.body.id).user_id).toBe(7);

    const updated = await request(`/api/inventory/${created.body.id}`, {
      method: 'PATCH', body: { quantity: 2 },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.quantity).toBe(2);

    const deleted = await request(`/api/inventory/${created.body.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(deleted.body).toBeUndefined();
    expect(db.inventoryDatabase.calls.filter(({ sql }) => sql.startsWith('SELECT id FROM users')))
      .toHaveLength(4);
  });

  it('rejects invalid bodies and gives the same not-found response for missing and foreign inventory IDs', async () => {
    await startApp({ inventory: [foreignInventory] });
    const invalid = await request('/api/inventory', {
      method: 'POST', body: { name: ' ', quantity: -1, calories: 0, servingSize: 1 },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    for (const id of ['unknown', 'private-item']) {
      const patch = await request(`/api/inventory/${id}`, { method: 'PATCH', body: { quantity: 3 } });
      const deletion = await request(`/api/inventory/${id}`, { method: 'DELETE' });
      expect(patch.status).toBe(404);
      expect(deletion.status).toBe(404);
      expect(patch.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Inventory item not found' } });
      expect(deletion.body).toEqual(patch.body);
    }
  });

  it('rejects a client user ID and does not let an identity header change ownership', async () => {
    const db = await startApp();
    const response = await request('/api/inventory', {
      method: 'POST',
      headers: { 'x-user-id': '8' },
      body: { name: 'Rice', quantity: 1, calories: 10, servingSize: 10, user_id: 8 },
    });
    expect(response.status).toBe(400);
    expect(db.inventoryDatabase.state.inventory.size).toBe(0);
  });

  it('returns a safe 503 when development identity cannot be resolved', async () => {
    await startApp({ identityRows: [] });
    const response = await request('/api/inventory');
    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'The request could not be completed',
      },
    });
  });

  it('serves shared recipe collection and detail without resolving a user', async () => {
    const db = await startApp({ recipeRows: [recipeRow] });
    const collection = await request('/api/recipes');
    const detail = await request('/api/recipes/tomato-pasta');

    expect(collection.status).toBe(200);
    expect(collection.body[0]).toMatchObject({
      id: 'tomato-pasta', time: 20, ingredients: ['Pasta'], steps: ['Boil pasta.', 'Serve.'],
    });
    expect(detail.status).toBe(200);
    expect(detail.body).toEqual(collection.body[0]);
    const missing = await request('/api/recipes/missing-recipe');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Recipe not found' } });
    expect(db.inventoryDatabase.calls.some(({ sql }) => sql.startsWith('SELECT id FROM users'))).toBe(false);
  });

  it('uses consistent errors for validation, unknown routes, and database failures', async () => {
    const db = await startApp();
    const invalidRecipeId = await request(`/api/recipes/${'r'.repeat(101)}`);
    expect(invalidRecipeId.status).toBe(400);
    expect(invalidRecipeId.body.error.code).toBe('VALIDATION_ERROR');

    const unknown = await request('/api/not-implemented');
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });

    db.inventoryDatabase.failWhen = (sql) => sql.includes('FROM inventory_items WHERE user_id = ? ORDER BY id');
    db.inventoryDatabase.failWhen.error = new Error('private database diagnostic');
    const failure = await request('/api/inventory');
    expect(failure.status).toBe(500);
    expect(failure.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });

  it('does not enable development identity in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const db = await startApp();
    const inventory = await request('/api/inventory');
    const recipes = await request('/api/recipes');

    expect(inventory.status).toBe(401);
    expect(inventory.body.error.code).toBe('AUTHENTICATION_REQUIRED');
    expect(recipes.status).toBe(200);
    expect(db.inventoryDatabase.calls.some(({ sql }) => sql.startsWith('SELECT id FROM users'))).toBe(false);
  });
});
