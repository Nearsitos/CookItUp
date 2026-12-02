import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const migrationUrl = new URL('../db/migrations/002_seed_dietary_preferences.sql', import.meta.url);
const expected = [
  ['vegetarian', 'Vegetarian', 'diet'],
  ['vegan', 'Vegan', 'diet'],
  ['pescatarian', 'Pescatarian', 'diet'],
  ['gluten-free', 'Gluten-free', 'diet'],
  ['dairy-free', 'Dairy-free', 'diet'],
  ['peanuts', 'Peanuts', 'allergy'],
  ['tree-nuts', 'Tree nuts', 'allergy'],
  ['dairy', 'Dairy', 'allergy'],
  ['eggs', 'Eggs', 'allergy'],
  ['gluten', 'Gluten / wheat', 'allergy'],
  ['soy', 'Soy', 'allergy'],
  ['fish', 'Fish', 'allergy'],
  ['shellfish', 'Shellfish', 'allergy'],
  ['sesame', 'Sesame', 'allergy'],
];

describe('dietary preference catalog migration', () => {
  it('contains every current client identifier with the expected kind', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    for (const [id, label, kind] of expected) {
      expect(sql).toContain(`('${id}', '${label}', '${kind}')`);
    }
  });

  it('is additive and idempotent without changing prior migrations', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    expect(sql).toMatch(/ON DUPLICATE KEY UPDATE/i);
    expect(sql).not.toMatch(/\b(DROP|TRUNCATE|DELETE)\b/i);
  });
});
