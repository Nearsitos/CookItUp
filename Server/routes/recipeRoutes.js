import { Router } from 'express';
import { createRecipeController } from '../controllers/recipeController.js';
import { createRecipeService } from '../services/recipeService.js';
import { validateRequest } from '../validation/requestValidation.js';
import { parseRecipeId } from '../validation/recipeValidation.js';

export function createRecipeRouter({ database }) {
  const router = Router();
  const controller = createRecipeController(createRecipeService({ database }));

  router.get('/', controller.list);
  router.get('/:id', validateRequest(parseRecipeId, 'params'), controller.get);

  return router;
}
