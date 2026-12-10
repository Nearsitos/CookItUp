import { validationError } from './requestValidation.js';

const DIETS = new Set(['vegetarian', 'vegan', 'pescatarian', 'gluten-free', 'dairy-free']);
const ALLERGIES = new Set(['peanuts', 'tree-nuts', 'dairy', 'eggs', 'gluten', 'soy', 'fish', 'shellfish', 'sesame']);
const INVENTORY_LIMIT = 60;

function invalid(field, message) {
  throw validationError([{ field, message }]);
}

function requireObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(field, 'Must be a JSON object');
}

function onlyFields(value, fields, field) {
  for (const key of Object.keys(value)) {
    if (!fields.has(key)) invalid(field ? `${field}.${key}` : key, 'Unknown field');
  }
}

function stringList(value, field, { maxItems = 12, maxLength = 80, allowed } = {}) {
  if (!Array.isArray(value) || value.length > maxItems) invalid(field, `Must be an array with at most ${maxItems} items`);
  const result = value.map((item, index) => {
    if (typeof item !== 'string' || !item.trim() || item.trim().length > maxLength) {
      invalid(`${field}[${index}]`, `Must be a non-empty string up to ${maxLength} characters`);
    }
    const normalized = item.trim();
    if (allowed && !allowed.has(normalized)) invalid(`${field}[${index}]`, 'Unknown preference');
    return normalized;
  });
  return [...new Set(result)];
}

function preferences(value) {
  requireObject(value, 'preferences');
  onlyFields(value, new Set(['diets', 'allergies', 'customAllergies']), 'preferences');
  return {
    diets: stringList(value.diets ?? [], 'preferences.diets', { allowed: DIETS }),
    allergies: stringList(value.allergies ?? [], 'preferences.allergies', { allowed: ALLERGIES }),
    // Free-text allergies the list doesn't cover ("kiwi"). Short words only.
    customAllergies: stringList(value.customAllergies ?? [], 'preferences.customAllergies', {
      maxItems: 20,
      maxLength: 40,
    }).map((term) => term.toLowerCase()),
  };
}

function validDate(value) {
  if (value === null || value === undefined || value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function inventory(value) {
  if (!Array.isArray(value) || value.length > INVENTORY_LIMIT) invalid('inventory', `Must be an array with at most ${INVENTORY_LIMIT} items`);
  return value.map((item, index) => {
    requireObject(item, `inventory[${index}]`);
    onlyFields(item, new Set(['name', 'quantity', 'unit', 'expiryDate']), `inventory[${index}]`);
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name || name.length > 120) invalid(`inventory[${index}].name`, 'Must contain 1 to 120 characters');
    const quantity = item.quantity === undefined ? 1 : item.quantity;
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) {
      invalid(`inventory[${index}].quantity`, 'Must be a non-negative number');
    }
    const unit = item.unit == null ? '' : item.unit;
    if (typeof unit !== 'string' || unit.trim().length > 30) {
      invalid(`inventory[${index}].unit`, 'Must be a string up to 30 characters');
    }
    const expiryDate = item.expiryDate ?? null;
    if (!validDate(expiryDate)) invalid(`inventory[${index}].expiryDate`, 'Must be a valid YYYY-MM-DD date or null');
    return { name, quantity, unit: unit.trim(), expiryDate };
  });
}

function common(body) {
  requireObject(body, 'body');
  const parsedInventory = inventory(body.inventory);
  const parsedPreferences = preferences(body.preferences ?? {});
  return { inventory: parsedInventory, preferences: parsedPreferences };
}

export function parseRecipeSuggestion(body) {
  requireObject(body, 'body');
  onlyFields(body, new Set(['inventory', 'preferences', 'priority', 'context']));
  const parsed = common(body);
  const priority = body.priority ?? 'expiring_first';
  if (!['expiring_first', 'none'].includes(priority)) invalid('priority', 'Must be expiring_first or none');
  const context = body.context == null ? '' : body.context;
  if (typeof context !== 'string' || context.trim().length > 120) invalid('context', 'Must be a string up to 120 characters');
  return { ...parsed, priority, context: context.trim() };
}

export function parseRecipeSubstitutions(body) {
  requireObject(body, 'body');
  onlyFields(body, new Set(['inventory', 'preferences', 'recipe']));
  const parsed = common(body);
  requireObject(body.recipe, 'recipe');
  onlyFields(body.recipe, new Set(['name', 'ingredients']), 'recipe');
  const name = typeof body.recipe.name === 'string' ? body.recipe.name.trim() : '';
  if (!name || name.length > 160) invalid('recipe.name', 'Must contain 1 to 160 characters');
  const ingredients = stringList(body.recipe.ingredients, 'recipe.ingredients', { maxItems: 40, maxLength: 120 });
  if (!ingredients.length) invalid('recipe.ingredients', 'At least one ingredient is required');
  return { ...parsed, recipe: { name, ingredients } };
}
