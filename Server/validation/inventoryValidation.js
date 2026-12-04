import { validationError } from './requestValidation.js';

const ITEM_ID_MAX_LENGTH = 100;
const DECIMAL_RULES = {
  quantity: { scale: 3, max: 999999999.999 },
  calories: { scale: 2, max: 99999999.99 },
  servingSize: { scale: 3, max: 9999999.999, min: 1 },
};
const WRITABLE_FIELDS = new Set(['name', 'quantity', 'calories', 'servingSize', 'unit']);

function invalid(field, message) {
  throw validationError([{ field, message }]);
}

function requireObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid('body', 'Must be a JSON object');
  }
}

function decimalPlaces(value) {
  const [coefficient, exponentPart] = String(value).toLowerCase().split('e');
  const fractionLength = coefficient.split('.')[1]?.length || 0;
  return fractionLength - Number(exponentPart || 0);
}

function parseWritableFields(body, { partial }) {
  requireObject(body);
  const keys = Object.keys(body);
  for (const field of keys) {
    if (!WRITABLE_FIELDS.has(field)) invalid(field, 'Unknown or read-only field');
  }

  if (!partial) {
    for (const field of ['name', 'quantity', 'calories', 'servingSize']) {
      if (!Object.hasOwn(body, field)) invalid(field, 'Required');
    }
  } else if (keys.length === 0) {
    invalid('body', 'At least one writable field is required');
  }

  const parsed = {};
  if (Object.hasOwn(body, 'name')) {
    if (typeof body.name !== 'string') invalid('name', 'Must be a string');
    const name = body.name.trim();
    if (!name) invalid('name', 'Must not be empty');
    if (name.length > 160) invalid('name', 'Must be at most 160 characters');
    parsed.name = name;
  }

  for (const field of ['quantity', 'calories', 'servingSize']) {
    if (!Object.hasOwn(body, field)) continue;
    const value = body[field];
    if (value === null && field !== 'quantity') {
      parsed[field] = null;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      invalid(field, field === 'quantity' ? 'Must be a finite number' : 'Must be a finite number or null');
    }
    const rule = DECIMAL_RULES[field];
    if (value < (rule.min ?? 0)) invalid(field, `Must be at least ${rule.min ?? 0}`);
    if (value > rule.max) invalid(field, 'Exceeds the database column range');
    if (decimalPlaces(value) > rule.scale) invalid(field, `Must have at most ${rule.scale} decimal places`);
    parsed[field] = value;
  }

  if (Object.hasOwn(body, 'unit')) {
    if (body.unit === null) {
      parsed.unit = null;
    } else if (typeof body.unit === 'string') {
      const unit = body.unit.trim();
      if (!unit) invalid('unit', 'Must not be empty or null');
      if (unit.length > 40) invalid('unit', 'Must be at most 40 characters');
      parsed.unit = unit;
    } else {
      invalid('unit', 'Must be a string or null');
    }
  }

  return parsed;
}

export function parseCreateInventory(body) {
  return parseWritableFields(body, { partial: false });
}

export function parsePatchInventory(body) {
  return parseWritableFields(body, { partial: true });
}

export function parseInventoryId(params) {
  const id = params?.id;
  if (typeof id !== 'string' || !id.trim()) invalid('id', 'Required');
  if (id.length > ITEM_ID_MAX_LENGTH) invalid('id', `Must be at most ${ITEM_ID_MAX_LENGTH} characters`);
  return { id };
}
