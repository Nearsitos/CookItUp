export function createInventoryController(service) {
  return {
    list: async (req, res, next) => {
      try {
        res.status(200).json(await service.list(req.user.id));
      } catch (error) {
        next(error);
      }
    },

    create: async (req, res, next) => {
      try {
        const item = await service.create(req.user.id, req.validated.body);
        res.status(201).json(item);
      } catch (error) {
        next(error);
      }
    },

    update: async (req, res, next) => {
      try {
        const item = await service.update(
          req.user.id,
          req.validated.params.id,
          req.validated.body,
        );
        if (!item) {
          return next({
            status: 404,
            code: 'NOT_FOUND',
            message: 'Inventory item not found',
          });
        }
        return res.status(200).json(item);
      } catch (error) {
        return next(error);
      }
    },

    remove: async (req, res, next) => {
      try {
        const deleted = await service.remove(req.user.id, req.validated.params.id);
        if (!deleted) {
          return next({
            status: 404,
            code: 'NOT_FOUND',
            message: 'Inventory item not found',
          });
        }
        return res.status(204).end();
      } catch (error) {
        return next(error);
      }
    },
  };
}
