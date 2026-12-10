import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import pool from './db/connection.js';
import { createDevelopmentUserMiddleware } from './middleware/developmentUser.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createInventoryRouter } from './routes/inventoryRoutes.js';
import { createRecipeRouter } from './routes/recipeRoutes.js';
import { createRecipeAiRouter } from './routes/recipeAiRoutes.js';
import { createRecipeImportRouter } from './routes/recipeImportRoutes.js';

const DEFAULT_CORS_ORIGINS = ['http://localhost:8000', 'http://127.0.0.1:8000'];

export function getServerConfig(env = process.env) {
  return {
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 3000),
  };
}

export function getCorsOrigins(env = process.env) {
  if (env.CORS_ORIGINS === undefined) return DEFAULT_CORS_ORIGINS;
  return env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);
}

export function createApp({ database = pool } = {}) {
  const app = express();
  const allowedOrigins = getCorsOrigins();

  app.use(helmet());
  app.use((req, _res, next) => {
    const origin = req.get('Origin');
    if (origin && !allowedOrigins.includes(origin)) {
      return next({ status: 403, code: 'ORIGIN_NOT_ALLOWED', message: 'Origin is not allowed' });
    }
    return next();
  });
  app.use(cors({ origin: allowedOrigins }));
  app.use(express.json());

  app.get('/api/health', async (req, res) => {
    try {
      const connection = await database.getConnection();
      try {
        await connection.query('SELECT 1');
      } finally {
        connection.release();
      }

      res.json({
        status: 'healthy',
        database: 'connected',
        application: 'CookItUp',
      });
    } catch (error) {
      console.error('Database connection failed:', error.message);

      res.status(503).json({
        status: 'unhealthy',
        database: 'disconnected',
      });
    }
  });

  // Shared recipe reads do not depend on a development or authenticated user.
  app.use('/api/recipes', createRecipeRouter({ database }));
  // AI requests are stateless and use only the pantry/preferences sent for this request.
  app.use('/api/recipes/ai', createRecipeAiRouter());
  // Reads a recipe from a web page for "Import from a link"; saves nothing.
  app.use('/api/recipes/import', createRecipeImportRouter());

  // Health checks stay independent of application identity. Feature API
  // routes mounted below this point receive the development user context.
  if (process.env.NODE_ENV === 'development') {
    app.use('/api', createDevelopmentUserMiddleware({ database }));
  }

  app.use('/api/inventory', createInventoryRouter({ database }));

  app.get('/', (req, res) => {
    res.json({
      message: 'Welcome to the CookItUp API',
    });
  });

  app.use((req, _res, next) => {
    next({ status: 404, code: 'NOT_FOUND', message: 'Route not found' });
  });
  app.use(errorHandler);
  return app;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const app = createApp();
  const { host, port } = getServerConfig();
  const server = app.listen(port, host, () => {
    console.log(`CookItUp API running at http://${host}:${port}`);
  });

  process.on('SIGINT', async () => {
    await pool.end();
    server.close(() => process.exit(0));
  });
}
