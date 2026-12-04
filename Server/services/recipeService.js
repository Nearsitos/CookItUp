import * as recipeRepository from '../repositories/recipeRepository.js';

export function createRecipeService({ database, repository = recipeRepository }) {
  return {
    list() {
      return repository.list(database);
    },

    getById(id) {
      return repository.findById(database, id);
    },
  };
}
