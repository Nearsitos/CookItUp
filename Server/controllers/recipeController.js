export function createRecipeController(service) {
  return {
    list: async (req, res, next) => {
      try {
        res.status(200).json(await service.list());
      } catch (error) {
        next(error);
      }
    },

    get: async (req, res, next) => {
      try {
        const recipe = await service.getById(req.validated.params.id);
        if (!recipe) {
          return next({
            status: 404,
            code: 'NOT_FOUND',
            message: 'Recipe not found',
          });
        }
        return res.status(200).json(recipe);
      } catch (error) {
        return next(error);
      }
    },
  };
}
