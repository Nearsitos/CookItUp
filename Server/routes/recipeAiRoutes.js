import { Router } from 'express';
import { createGeminiRecipeService } from '../services/geminiRecipeService.js';
import { validateRequest } from '../validation/requestValidation.js';
import { parseRecipeSubstitutions, parseRecipeSuggestion } from '../validation/recipeAiValidation.js';

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 8;

function createRateLimiter() {
  const requests = new Map();
  return function recipeAiRateLimit(req, _res, next) {
    const now = Date.now();
    const ip = req.ip || 'unknown';
    let entry = requests.get(ip);
    if (!entry || now - entry.startedAt >= WINDOW_MS) {
      entry = { startedAt: now, count: 0 };
      requests.set(ip, entry);
    }
    entry.count += 1;
    if (entry.count > MAX_REQUESTS_PER_WINDOW) {
      return next({ status: 429, code: 'AI_RATE_LIMITED', message: 'Too many AI requests. Try again in a minute.' });
    }
    if (requests.size > 1000) {
      for (const [key, value] of requests) {
        if (now - value.startedAt >= WINDOW_MS) requests.delete(key);
      }
      while (requests.size > 1000) requests.delete(requests.keys().next().value);
    }
    return next();
  };
}

export function createRecipeAiRouter({ service = createGeminiRecipeService() } = {}) {
  const router = Router();
  const rateLimit = createRateLimiter();
  router.use(rateLimit);

  router.post('/suggestions', validateRequest(parseRecipeSuggestion), async (req, res, next) => {
    try {
      return res.status(200).json(await service.suggest(req.validated.body));
    } catch (error) {
      if (error?.public) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return next(error);
    }
  });

  router.post('/substitutions', validateRequest(parseRecipeSubstitutions), async (req, res, next) => {
    try {
      return res.status(200).json(await service.substitutions(req.validated.body));
    } catch (error) {
      if (error?.public) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return next(error);
    }
  });

  return router;
}
