export function createDevelopmentUserMiddleware({ database }) {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error('Development user middleware can only be enabled when NODE_ENV=development');
  }

  return async function developmentUserMiddleware(req, res, next) {
    // Recheck at request time so changing the runtime environment cannot leave
    // this development identity active after a production transition.
    if (process.env.NODE_ENV !== 'development') {
      return next({
        status: 500,
        code: 'DEVELOPMENT_IDENTITY_DISABLED',
        message: 'Development identity is unavailable in this environment',
      });
    }

    try {
      const [rows] = await database.execute(
        'SELECT id FROM users WHERE is_demo = 1 AND display_name = ? LIMIT 2',
        ['CookItUp starter demo'],
      );

      if (rows.length !== 1) {
        return next({
          status: 503,
          code: 'DEVELOPMENT_USER_UNAVAILABLE',
          message: 'The local development user is missing or ambiguous',
        });
      }

      req.user = { id: rows[0].id };
      return next();
    } catch {
      return next({
        status: 503,
        code: 'DEVELOPMENT_USER_UNAVAILABLE',
        message: 'The local development user could not be resolved',
      });
    }
  };
}
