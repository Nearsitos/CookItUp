import { Router } from 'express';
import { createRecipeImportService } from '../services/recipeImportService.js';

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 10;

// Same idea as the AI routes: a few imports a minute per address.
function createRateLimiter() {
  const requests = new Map();
  return function recipeImportRateLimit(req, _res, next) {
    const now = Date.now();
    const ip = req.ip || 'unknown';
    let entry = requests.get(ip);
    if (!entry || now - entry.startedAt >= WINDOW_MS) {
      entry = { startedAt: now, count: 0 };
      requests.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > MAX_REQUESTS_PER_WINDOW) {
      return next({ status: 429, code: 'IMPORT_RATE_LIMITED', message: 'Too many imports. Try again in a minute.', public: true });
    }
    if (requests.size > 1000) requests.clear();
    return next();
  };
}

export function createRecipeImportRouter({ service = createRecipeImportService() } = {}) {
  const router = Router();
  router.use(createRateLimiter());

  // POST /api/recipes/import { url, caption? } -> { recipe, needsCaption? }
  // (a draft; nothing is saved). caption is for TikTok links.
  router.post('/', async (req, res, next) => {
    const url = req.body?.url;
    if (typeof url !== 'string' || !url.trim() || url.length > 2000) {
      return next({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: [{ field: 'url', message: 'Must be a web address up to 2000 characters' }],
      });
    }
    const caption = req.body?.caption ?? '';
    if (typeof caption !== 'string' || caption.length > 5000) {
      return next({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: [{ field: 'caption', message: 'Must be text up to 5000 characters' }],
      });
    }
    try {
      return res.status(200).json(await service.importFromUrl(url.trim(), { caption: caption.trim() }));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
