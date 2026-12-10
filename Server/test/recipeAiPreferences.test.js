import { describe, it, expect } from 'vitest';
import { parseRecipeSuggestion, parseRecipeSubstitutions } from '../validation/recipeAiValidation.js';
import {
  createGeminiRecipeService,
  matchesCustomAllergy,
  matchesPreferences,
} from '../services/geminiRecipeService.js';

const inventory = [{ name: 'Spinach', quantity: 1, unit: 'bag', expiryDate: null }];

describe('custom allergies in AI requests', () => {
  it('accepts custom allergies and lowercases them', () => {
    const parsed = parseRecipeSuggestion({
      inventory,
      preferences: { diets: [], allergies: ['peanuts'], customAllergies: [' Kiwi ', 'mustard'] },
    });
    expect(parsed.preferences.customAllergies).toEqual(['kiwi', 'mustard']);
  });

  it('still works without them', () => {
    expect(parseRecipeSuggestion({ inventory, preferences: { allergies: [] } }).preferences.customAllergies).toEqual(
      [],
    );
  });

  it('rejects too many or too long', () => {
    const many = Array.from({ length: 21 }, (_, i) => `food${i}`);
    expect(() => parseRecipeSuggestion({ inventory, preferences: { customAllergies: many } })).toThrow();
    expect(() =>
      parseRecipeSuggestion({ inventory, preferences: { customAllergies: ['x'.repeat(41)] } }),
    ).toThrow();
    expect(() =>
      parseRecipeSubstitutions({
        inventory,
        preferences: { customAllergies: 'kiwi' },
        recipe: { name: 'Salad', ingredients: ['spinach'] },
      }),
    ).toThrow();
  });
});

describe('matchesCustomAllergy', () => {
  it('matches whole words and plurals', () => {
    expect(matchesCustomAllergy('egg', '2 eggs')).toBe(true);
    expect(matchesCustomAllergy('egg', 'eggplant')).toBe(false);
    expect(matchesCustomAllergy('strawberry', 'fresh strawberries')).toBe(true);
    expect(matchesCustomAllergy('kiwis', 'kiwi')).toBe(true);
    expect(matchesCustomAllergy('pine nuts', 'toasted pine nuts')).toBe(true);
  });

  it('is part of the preference check', () => {
    const prefs = { diets: [], allergies: [], customAllergies: ['kiwi'] };
    expect(matchesPreferences('sliced kiwi', prefs)).toBe(true);
    expect(matchesPreferences('mango', prefs)).toBe(false);
  });
});

describe('Gemini results are filtered for custom allergies', () => {
  const reply = (data) => async () => ({
    ok: true,
    json: async () => ({ output_text: JSON.stringify(data) }),
  });

  it('drops swaps that contain a custom allergy', async () => {
    const service = createGeminiRecipeService({
      env: { GEMINI_API_KEY: 'test' },
      fetchImpl: reply({
        substitutions: [
          { ingredient: 'lemon', replacement: 'kiwi juice', reason: 'tart' },
          { ingredient: 'lemon', replacement: 'lime juice', reason: 'tart' },
        ],
      }),
    });
    const result = await service.substitutions({
      inventory,
      preferences: { diets: [], allergies: [], customAllergies: ['kiwi'] },
      recipe: { name: 'Salad', ingredients: ['lemon'] },
    });
    expect(result.substitutions.map((s) => s.replacement)).toEqual(['lime juice']);
  });

  it('drops recipes that contain a custom allergy', async () => {
    const recipe = (title, ingredients) => ({
      title,
      description: 'Tasty',
      category: 'Dinner',
      timeMinutes: 20,
      ingredients,
      usesInventory: [],
      missingIngredients: [],
      steps: ['Mix', 'Serve'],
      substitutions: [],
    });
    const service = createGeminiRecipeService({
      env: { GEMINI_API_KEY: 'test' },
      fetchImpl: reply({
        recipes: [recipe('Mustard chicken', ['chicken', 'dijon mustard']), recipe('Spinach salad', ['spinach'])],
      }),
    });
    const result = await service.suggest({
      inventory,
      preferences: { diets: [], allergies: [], customAllergies: ['mustard'] },
      priority: 'expiring_first',
      context: '',
    });
    expect(result.recipes.map((r) => r.title)).toEqual(['Spinach salad']);
  });
});
