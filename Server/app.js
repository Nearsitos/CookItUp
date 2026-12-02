<<<<<<< Updated upstream
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './db/pool.js';
import inventoryRouter from './routes/inventory.js';

const app = express();
const port = Number(process.env.PORT || 3000);
const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client');

app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch {
    res.status(503).json({ status: 'unavailable', database: 'disconnected' });
  }
});

app.use('/api/inventory', inventoryRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use('/api', (error, _req, res, _next) => {
  const status = error.status && error.status >= 400 && error.status < 500 ? error.status : 500;
  res.status(status).json({ error: status === 500 ? 'Internal server error' : error.message });
});
app.use(express.static(clientDir));

app.listen(port, '0.0.0.0', () => {
  console.log(`CookItUp server listening on port ${port}`);
});
=======
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import pool from './db/connection.js';
import { createDevelopmentUserMiddleware } from './middleware/developmentUser.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createInventoryRouter } from './routes/inventoryRoutes.js';
import { createRecipeRouter } from './routes/recipeRoutes.js';

export function createApp({ database = pool } = {}) {
  const app = express();

  app.use(helmet());
  app.use(cors());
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
  const server = app.listen(process.env.PORT || 3000, () => {
    console.log(`CookItUp API running at http://localhost:${process.env.PORT || 3000}`);
  });

  process.on('SIGINT', async () => {
    await pool.end();
    server.close(() => process.exit(0));
  });
}
>>>>>>> Stashed changes
