import { validationError } from './requestValidation.js';

export function parseRecipeId(params) {
  const id = params?.id;
  if (typeof id !== 'string' || !id.trim()) {
    throw validationError([{ field: 'id', message: 'Required' }]);
  }
  if (id.length > 100) {
    throw validationError([{ field: 'id', message: 'Must be at most 100 characters' }]);
  }
  return { id };
}
