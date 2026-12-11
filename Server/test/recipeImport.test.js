import { describe, it, expect } from 'vitest';
import express from 'express';
import {
  isPublicAddress,
  checkImportUrl,
  parseRecipeFromHtml,
  minutesFromDuration,
  createRecipeImportService,
} from '../services/recipeImportService.js';
import { createRecipeImportRouter } from '../routes/recipeImportRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';

const page = (jsonLd) => `<html><head><title>x</title>
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body>hi</body></html>`;

const RECIPE = {
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Best Banana Bread',
  image: ['https://example.com/banana.jpg'],
  description: 'Moist &amp; easy <b>banana</b> bread.',
  totalTime: 'PT1H15M',
  recipeYield: ['12', '12 slices'],
  recipeCategory: 'Bread, Dessert',
  author: [{ '@type': 'Person', name: 'Jane Baker' }],
  nutrition: { '@type': 'NutritionInformation', calories: '231 kcal' },
  recipeIngredient: ['3 ripe bananas, mashed', '1/3 cup melted butter', '1 &frac12; cups flour'],
  recipeInstructions: [
    { '@type': 'HowToSection', name: 'Batter', itemListElement: [
      { '@type': 'HowToStep', text: 'Preheat the oven to 350&deg;F.' },
      { '@type': 'HowToStep', text: 'Mix bananas and butter.' },
    ] },
    { '@type': 'HowToStep', text: 'Bake for 1 hour.' },
  ],
};

describe('parseRecipeFromHtml', () => {
  it('reads schema.org recipe data', () => {
    expect(parseRecipeFromHtml(page(RECIPE), 'https://example.com/r/1')).toEqual({
      name: 'Best Banana Bread',
      image: 'https://example.com/banana.jpg',
      time: 75,
      servings: 12,
      calories: 231,
      category: 'Bread',
      description: 'Moist & easy banana bread.',
      author: 'Jane Baker',
      ingredientLines: ['3 ripe bananas, mashed', '1/3 cup melted butter', '1 ½ cups flour'],
      steps: ['Preheat the oven to 350°F.', 'Mix bananas and butter.', 'Bake for 1 hour.'],
    });
  });

  it('finds the recipe inside @graph and arrays, with plain-text steps', () => {
    const graph = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Page' },
        { '@type': ['Recipe', 'NewsArticle'], name: 'Tea', recipeIngredient: ['1 tea bag'], recipeInstructions: 'Boil water.\nSteep.', prepTime: 'PT2M', cookTime: 'PT3M', image: { url: '/tea.jpg' } },
      ],
    };
    const result = parseRecipeFromHtml(page(graph), 'https://tea.example/a');
    expect(result).toMatchObject({ name: 'Tea', time: 5, steps: ['Boil water.', 'Steep.'], image: 'https://tea.example/tea.jpg' });
    expect(parseRecipeFromHtml(page([{ '@type': 'Organization' }, graph]), 'https://tea.example/').name).toBe('Tea');
  });

  it('keeps long steps (up to 600 characters)', () => {
    const long = 'Stir. '.repeat(80).trim(); // 479 characters
    const result = parseRecipeFromHtml(page({ ...RECIPE, recipeInstructions: [{ '@type': 'HowToStep', text: long }] }), 'https://x.com/');
    expect(result.steps[0]).toBe(long);
  });

  it('returns null when there is no recipe', () => {
    expect(parseRecipeFromHtml('<html><body>No recipe</body></html>', 'https://x.com/')).toBeNull();
    expect(parseRecipeFromHtml(page({ '@type': 'Article', name: 'News' }), 'https://x.com/')).toBeNull();
    expect(parseRecipeFromHtml('<script type="application/ld+json">{broken</script>', 'https://x.com/')).toBeNull();
  });

  it('drops images that are not plain https addresses', () => {
    const sneaky = { ...RECIPE, image: "https://x.com/a.jpg'); background: url('evil" };
    expect(parseRecipeFromHtml(page(sneaky), 'https://x.com/').image).toBe('');
    expect(parseRecipeFromHtml(page({ ...RECIPE, image: 'http://x.com/a.jpg' }), 'https://x.com/').image).toBe('');
  });
});

describe('minutesFromDuration', () => {
  it('reads ISO 8601 durations', () => {
    expect(minutesFromDuration('PT45M')).toBe(45);
    expect(minutesFromDuration('PT1H')).toBe(60);
    expect(minutesFromDuration('P1DT2H')).toBe(1560);
    expect(minutesFromDuration('soon')).toBeNull();
  });
});

describe('address safety', () => {
  it('only allows public addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.20', '172.20.0.5', '169.254.169.254', '0.0.0.0', '100.64.1.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['8.8.8.8', '151.101.1.69', '2606:4700::6810:84e5']) expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('rejects unsafe or odd URLs before connecting', () => {
    for (const url of [
      'ftp://example.com/r',
      'http://localhost:3000/',
      'http://127.0.0.1/',
      'http://192.168.0.10/recipe',
      'http://[::1]/',
      'https://user:pass@example.com/',
      'https://example.com:8080/',
      'http://intranet/',
      'not a url',
    ]) {
      expect(() => checkImportUrl(url), url).toThrow();
    }
    expect(checkImportUrl('https://www.allrecipes.com/recipe/1/').hostname).toBe('www.allrecipes.com');
  });
});

describe('POST /api/recipes/import', () => {
  const appWith = (fetcher) => {
    const app = express();
    app.use(express.json());
    app.use('/api/recipes/import', createRecipeImportRouter({ service: createRecipeImportService({ fetcher }) }));
    app.use(errorHandler);
    return app;
  };
  const call = async (app, body) => {
    const server = app.listen(0);
    try {
      const { port } = server.address();
      const response = await fetch(`http://127.0.0.1:${port}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    } finally {
      server.close();
    }
  };

  it('returns a recipe draft', async () => {
    const result = await call(appWith(async () => ({ html: page(RECIPE), finalUrl: 'https://example.com/r' })), { url: 'https://example.com/r' });
    expect(result.status).toBe(200);
    expect(result.body.recipe.name).toBe('Best Banana Bread');
  });

  it('explains when the page has no recipe', async () => {
    const result = await call(appWith(async () => ({ html: '<p>hi</p>', finalUrl: 'https://example.com/' })), { url: 'https://example.com/' });
    expect(result.status).toBe(422);
    expect(result.body.error.message).toMatch(/Couldn't find a recipe/);
  });

  it('validates the body', async () => {
    const result = await call(appWith(async () => ({})), { url: 42 });
    expect(result.status).toBe(400);
  });

  it('passes the safety error through with its message', async () => {
    const result = await call(createRecipeImportRouterApp(), { url: 'http://127.0.0.1/' });
    expect(result.status).toBe(400);
    expect(result.body.error.message).toMatch(/not a public web site/);
  });

  function createRecipeImportRouterApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/recipes/import', createRecipeImportRouter());
    app.use(errorHandler);
    return app;
  }
});
