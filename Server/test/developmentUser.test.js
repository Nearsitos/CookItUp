import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDevelopmentUserMiddleware } from '../middleware/developmentUser.js';

afterEach(() => vi.unstubAllEnvs());

function responseHarness() {
  return {
    req: { body: { user_id: 999 }, query: { user_id: 999 }, headers: { 'x-user-id': '999' } },
    res: {},
    next: vi.fn(),
  };
}

describe('development user middleware', () => {
  it('resolves the unique marked demo user from the database, ignoring client identity', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const database = {
      execute: vi.fn().mockResolvedValue([[{ id: 42 }]]),
    };
    const middleware = createDevelopmentUserMiddleware({ database });
    const { req, res, next } = responseHarness();

    await middleware(req, res, next);

    expect(database.execute).toHaveBeenCalledWith(
      'SELECT id FROM users WHERE is_demo = 1 AND display_name = ? LIMIT 2',
      ['CookItUp starter demo'],
    );
    expect(req.user).toEqual({ id: 42 });
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });

  it.each([[], [{ id: 1 }, { id: 2 }]])('fails safely when demo user rows are %j', async (rows) => {
    vi.stubEnv('NODE_ENV', 'development');
    const middleware = createDevelopmentUserMiddleware({
      database: { execute: vi.fn().mockResolvedValue([rows]) },
    });
    const { req, res, next } = responseHarness();

    await middleware(req, res, next);

    expect(req.user).toBeUndefined();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 503,
      code: 'DEVELOPMENT_USER_UNAVAILABLE',
    }));
  });

  it('fails safely when the database lookup rejects without exposing the database error', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const middleware = createDevelopmentUserMiddleware({
      database: {
        execute: vi.fn().mockRejectedValue(new Error('private database connection detail')),
      },
    });
    const { req, res, next } = responseHarness();

    await middleware(req, res, next);

    expect(req.user).toBeUndefined();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 503,
      code: 'DEVELOPMENT_USER_UNAVAILABLE',
      message: 'The local development user could not be resolved',
    }));
    expect(next.mock.calls[0][0].message).not.toContain('private database connection detail');
  });

  it('cannot be constructed outside development', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createDevelopmentUserMiddleware({ database: {} }))
      .toThrow(/only be enabled when NODE_ENV=development/);
  });

  it('stops identifying users if the runtime switches to production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const database = { execute: vi.fn() };
    const middleware = createDevelopmentUserMiddleware({ database });
    const { req, res, next } = responseHarness();
    vi.stubEnv('NODE_ENV', 'production');

    await middleware(req, res, next);

    expect(database.execute).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 500,
      code: 'DEVELOPMENT_IDENTITY_DISABLED',
    }));
  });
});
