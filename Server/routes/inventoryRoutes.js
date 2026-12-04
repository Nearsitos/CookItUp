import { Router } from 'express';
import { createInventoryController } from '../controllers/inventoryController.js';
import { createInventoryService } from '../services/inventoryService.js';
import { validateRequest } from '../validation/requestValidation.js';
import {
  parseCreateInventory,
  parseInventoryId,
  parsePatchInventory,
} from '../validation/inventoryValidation.js';

function requireUser(req, res, next) {
  if (!req.user?.id) {
    return next({
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      message: 'A resolved user is required for inventory access',
    });
  }
  return next();
}

export function createInventoryRouter({ database }) {
  const router = Router();
  const controller = createInventoryController(createInventoryService({ database }));

  router.get('/', requireUser, controller.list);
  router.post('/', requireUser, validateRequest(parseCreateInventory), controller.create);
  router.patch(
    '/:id',
    requireUser,
    validateRequest(parseInventoryId, 'params'),
    validateRequest(parsePatchInventory),
    controller.update,
  );
  router.delete(
    '/:id',
    requireUser,
    validateRequest(parseInventoryId, 'params'),
    controller.remove,
  );

  return router;
}
