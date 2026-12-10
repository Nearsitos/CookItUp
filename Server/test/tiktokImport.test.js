import { describe, it, expect } from 'vitest';
import express from 'express';
import {
  isTikTokUrl,
  isShortTikTokUrl,
  videoIdFromUrl,
  parseTikTokPage,
  parseCaption,
  standardNames,
} from '../services/tiktokRecipe.js';
import { createRecipeImportService } from '../services/recipeImportService.js';
import { createRecipeImportRouter } from '../routes/recipeImportRoutes.js';
import { createGeminiRecipeService } from '../services/geminiRecipeService.js';
import { errorHandler } from '../middleware/errorHandler.js';

const IANKYO = "Chicken Gnocchi Choke Me Soup 🤪 Ingredients:  - Chicken Chest (2) - Preferred Seasoning Blend (tt) - Salt (tt) - Black Pepper (tt) -  - Shallot (2) - Garlic (5 cloves) - Sun Dried Tomato (¼ cup) - Tomato Paste (1 ½ tbsp) - Preferred Seasoning Blend (2 tbsp) - Chicken Stock (6 cups) - Heavy Cream (2 cups) - Parmigiano Regiano (2 cups grated) - Unsalted Butter (3 tbsp) - Spinach (1 hand full) -  - Gnocchi (1lb) #cooking #recipe #easyrecipes #quickrecipes #affordable #gnocchi #soup ";
const JOSE = "My wife’s husband is going to love these scalloped potatoes….. #potatoes #cheese Here’s the recipe my bois  5 Yukons potatoes 4 oz butter 1/2 onion diced 1Tbsp kosher ocean 5 cloves garlic minced 1/4 Cup flour 12oz heavy cream 12oz chicken stock 1 tsp chopped rosemary 1/2 tsp nutmeg 1/2 tsp Cayenne pepper 1/2 cup shredded cheddar Gruyère cheese before broiling Chives to garnish";
const ZEALAND = "Mac and Cheese is an absolute must on Thanksgiving, here’s how I make mine 🤤 Next video I’ll show you how to make some bangin cornbread stuffing as well  Ingredients: 1/3 cup Butter (5 1/2 ish tbsp)  1/3 cup flour  ~ 3-4 cups whole milk (adjust for your desired thickness)  1 tbsp garlic powder  2 tbsp smoked paprika  1/2 tbsp cayenne pepper 1/2 tsp ground ginger  1/2 cup heavy cream 2 tbsp Dijon mustard  Salt and pepper to taste  2 slices American Cheese  2 cups Mild-Medium Cheddar  1 cup Gruyère Cheese  1 cup Gouda  2 cups Mozzarella Cheese 2 pounds your pasta of choice  Chives to garnish  #macandcheese #cheese #thanksgiving #cheesy #recipe ";
const SHAWARMA = "One-Pan Chicken Shawarma Rice Bowls 🔥 All the shawarma flavor, none of the extra steps… juicy spiced chicken, onion rice pilaf, refreshing salad and a creamy garlic sauce 🤌 For the Chicken: -1.5 lbs (680g) boneless, skinless chicken thighs -Seasoning: 1 tbsp paprika, 1 tbsp cumin, 1 tbsp onion powder, 2 tsp coriander, 1 tsp allspice, 2 tsp turmeric, 2 tsp pepper, 1 tsp salt -3 tbsp olive oil + 8 garlic cloves -½ lemon, juiced -2 tsp bouillon (I used the roasted chicken base from @Better Than Bouillon) For the Rice: -3 tbsp butter + 1 ½ cups yellow onion, diced -1 tbsp turmeric, 2 tsp paprika, 2 tsp garlic powder, 2 tsp pepper -1 ½ cups basmati rice -3 cups hot water  -3 tsp bouillon  For the Fresh Sumac Salad: -½ large red onion, thinly sliced -1 cup cherry tomatoes, quartered -1 cup cucumber, sliced then halved -1 tsp salt, 1 tsp black pepper & 2 tsp sumac -½ lemon, juiced For the Garlic Sauce: -¼ cup mayonnaise + ¼ cup plain Greek yogurt -2 to 3 garlic cloves + 1 tbsp fresh parsley -1 tsp salt + 1 tsp black pepper -½ lemon, juiced + 1 tbsp olive oil 1. In a bowl, combine the chicken with the spices, olive oil, garlic, lemon juice and bouillon. Mix well. Marinate for as long as your patience can handle. 2. Heat a large pan over medium-high heat and add a drizzle of olive oil. Sear the chicken 5 min per side. 3. Add the butter and onion, then the spices and rice. Toast 2 min. 4. Add water and bouillon, cover and cook 15 min. #shawarma #recipe";

const ARIANA = "chimichurri steak salad 🥗 🥩  ingredients you'll need: 1-2 Ibs skirt steak  marinade: 3 tbsp olive oil  juice of 1-2 limes 2 tbsp soy sauce 1 tbsp minced garlic seasonings: oregano, cumin, chili powder, paprika, salt, and black pepper chimichurri: 1 cup minced parsley 1 tbsp minced garlic  splash of red wine vinegar 1/3-1/4 cup olive oil seasonings: oregano, red pepper flakes, salt, and black pepper chickpeas: 1 jar of chickpeas, rinsed and pat dry seasonings: garlic and herb seasoning, paprika, and black pepper  bake in the oven at 350F for 20 minutes 1 can of yellow corn, charred 1 jalepeno diced 1 cucumber chopped 1 box of cherry tomatoes, halved 1/2 a red onion sliced thin 1 avocado handful of minced cilantro #salad #steak #Foodtok #EasyRecipe #DinnerIdeas ";
const MEATLICIOUS = "Crispy Garlic Parm Fried Chicken Recipe ⬇️ Extra crispy, juicy fried chicken tossed in my homemade roasted garlic Parmesan sauce.  INGREDIENTS CHICKEN MARINADE + Bone-in chicken pieces + Buttermilk + Salt + Paprika + Garlic powder + Onion powder + Black pepper + Mustard powder + Curry powder + Kimchi juice + Lemon juice + Fresh thyme + Fresh rosemary SEASONED FLOUR + All-purpose flour + Paprika + Onion powder + Garlic powder + Salt + Black pepper + Cayenne pepper + Mustard powder + Curry powder + Oil for frying GARLIC PARMESAN SAUCE + 1 head roasted garlic + ½ c Spicy Mayo + 2 tbsp grated Parmesan + 1 tbsp apple cider vinegar + 1 tsp lemon juice + 1 tsp sugar + ½ tsp salt + ¼ tsp crushed red pepper flakes + ¼ tsp dried oregano + ¼ tsp dried basil + ¼ tsp black pepper + 1 red Fresno chile, finely minced DIRECTIONS + STEP 1: MARINATE Combine all marinade ingredients, add chicken, and refrigerate overnight. + STEP 2: MAKE THE SAUCE Roast garlic until soft and golden. Squeeze out the cloves and mash into a paste. Mix with all remaining sauce ingredients and refrigerate for 20–30 minutes. + STEP 3: DREDGE Combine flour and seasonings. Remove chicken from buttermilk and thoroughly coat in seasoned flour. Let rest for 5–10 minutes. + STEP 4: FIRST FRY Fry chicken at 320°F for 8–9 minutes or longer depending on size. Cook to at least 165°F internally, then rest on a wire rack for 5 minutes. + STEP 5: SECOND FRY Increase oil temperature to 350°F and fry again for 2–3 minutes until extra crispy. Season lightly with salt immediately. + STEP 6: SAUCE & SERVE Coat the crispy fried chicken in garlic Parmesan sauce and serve with homemade spicy ranch. Enjoy! #friedchicken #garlicparmesan #crispychicken #chickenrecipes #comfortfood";

const videoPage = (item) => `<html><head></head><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
  __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: item } } },
})}</script></body></html>`;
const ZEALAND_ITEM = {
  id: '7711165554341580063',
  desc: ZEALAND,
  author: { uniqueId: 'chefzealand', nickname: 'Zealand' },
  video: { cover: 'https://p16-sign.tiktokcdn-us.com/cover.jpeg?x-expires=1' },
};

describe('TikTok links', () => {
  it('recognizes TikTok links and video ids', () => {
    expect(isTikTokUrl('https://www.tiktok.com/@iankyo/video/7446820131843640622?is_from_webapp=1')).toBe(true);
    expect(isTikTokUrl('https://vm.tiktok.com/ZMabc123/')).toBe(true);
    expect(isTikTokUrl('https://nottiktok.com/@a/video/1')).toBe(false);
    expect(isShortTikTokUrl('https://vm.tiktok.com/ZMabc123/')).toBe(true);
    expect(isShortTikTokUrl('https://www.tiktok.com/t/ZTabc/')).toBe(true);
    expect(videoIdFromUrl('https://www.tiktok.com/@iankyo/video/7446820131843640622?is_from_webapp=1')).toBe('7446820131843640622');
    expect(videoIdFromUrl('https://www.tiktok.com/@iankyo')).toBeNull();
  });

  it('reads the caption, author and cover from the video page', () => {
    expect(parseTikTokPage(videoPage(ZEALAND_ITEM))).toEqual({
      id: '7711165554341580063',
      caption: ZEALAND.trim(),
      handle: 'chefzealand',
      nickname: 'Zealand',
      cover: 'https://p16-sign.tiktokcdn-us.com/cover.jpeg?x-expires=1',
    });
    const sigi = `<script id="SIGI_STATE" type="application/json">${JSON.stringify({ ItemModule: { 123456789: { id: '123456789', desc: 'Toast', author: 'cook' } } })}</script>`;
    expect(parseTikTokPage(sigi)).toMatchObject({ id: '123456789', caption: 'Toast', handle: 'cook' });
    expect(parseTikTokPage('<html>log in</html>')).toBeNull();
  });
});

describe('parseCaption', () => {
  it('reads a bulleted list with amounts in brackets', () => {
    const recipe = parseCaption(IANKYO);
    expect(recipe.name).toBe('Chicken Gnocchi Choke Me Soup');
    expect(recipe.ingredientLines).toContain('5 cloves Garlic');
    expect(recipe.ingredientLines).toContain('1 ½ tbsp Tomato Paste');
    expect(recipe.ingredientLines).toContain('Salt');
    expect(recipe.ingredientLines).toContain('1lb Gnocchi');
    expect(recipe.ingredientLines.join(' ')).not.toMatch(/#|tt\)/);
    expect(recipe.steps).toEqual([]);
  });

  it('splits a run-together list after "here\'s the recipe"', () => {
    const recipe = parseCaption(JOSE);
    expect(recipe.name).toBe('My wife’s husband is going to love these scalloped potatoes');
    expect(recipe.ingredientLines.slice(0, 4)).toEqual(['5 Yukons potatoes', '4 oz butter', '1/2 onion diced', '1Tbsp kosher ocean']);
    expect(recipe.ingredientLines).toContain('12oz chicken stock');
  });

  it('reads grouped ingredients and numbered steps', () => {
    const recipe = parseCaption(SHAWARMA);
    expect(recipe.name).toBe('One-Pan Chicken Shawarma Rice Bowls');
    expect(recipe.description).toMatch(/^All the shawarma flavor/);
    expect(recipe.ingredientLines.slice(0, 3)).toEqual(['1.5 lbs (680g) boneless, skinless chicken thighs', '1 tbsp paprika', '1 tbsp cumin']);
    expect(recipe.ingredientLines).toContain('1 ½ cups yellow onion, diced');
    expect(recipe.ingredientLines).toContain('2 to 3 garlic cloves');
    expect(recipe.ingredientLines.some((line) => /:|\+|&$/.test(line))).toBe(false);
    expect(recipe.steps).toHaveLength(4);
    expect(recipe.steps[0]).toMatch(/^In a bowl, combine the chicken/);
  });

  it('splits items where line breaks became spaces', () => {
    const recipe = parseCaption(ZEALAND);
    expect(recipe.name).toBe('Mac and Cheese is an absolute must on Thanksgiving');
    expect(recipe.ingredientLines).toContain('1/3 cup Butter (5 1/2 ish tbsp)');
    expect(recipe.ingredientLines).toContain('1/2 tbsp cayenne pepper');
    expect(recipe.ingredientLines).toContain('1/2 tsp ground ginger');
    expect(recipe.ingredientLines).toContain('2 pounds your pasta of choice');
    expect(recipe.ingredientLines).toHaveLength(17);
  });

  it('reads "+" bullets, section titles in capitals and "STEP 1: TITLE" steps', () => {
    const recipe = parseCaption(standardNames(MEATLICIOUS));
    expect(recipe.name).toBe('Crispy Garlic Parmesan Fried Chicken');
    expect(recipe.description).toMatch(/^Extra crispy, juicy fried chicken/);
    expect(recipe.ingredientLines.slice(0, 3)).toEqual(['Bone-in chicken pieces', 'Buttermilk', 'Salt']);
    expect(recipe.ingredientLines).toContain('All-purpose flour');
    expect(recipe.ingredientLines).toContain('½ c Spicy Mayo');
    expect(recipe.ingredientLines.at(-1)).toBe('1 red Fresno chile, finely minced');
    expect(recipe.ingredientLines.join(' ')).not.toMatch(/[A-Z]{4}|DIRECTIONS|STEP/);
    expect(recipe.steps).toHaveLength(6);
    expect(recipe.steps[0]).toBe('Marinate: Combine all marinade ingredients, add chicken, and refrigerate overnight.');
    expect(recipe.steps[5]).toMatch(/^Sauce & serve: Coat the crispy fried chicken/);
  });

  it('reads lowercase group labels, plain lists and steps mixed into the ingredients', () => {
    const recipe = parseCaption(standardNames(ARIANA));
    expect(recipe.name).toBe('Chimichurri steak salad');
    expect(recipe.ingredientLines.slice(0, 11)).toEqual([
      '1-2 Ibs skirt steak', '3 tbsp olive oil', 'juice of 1-2 limes', '2 tbsp soy sauce', '1 tbsp minced garlic',
      'oregano', 'cumin', 'chili powder', 'paprika', 'salt', 'black pepper',
    ]);
    expect(recipe.ingredientLines).toContain('1/3-1/4 cup olive oil');
    expect(recipe.ingredientLines).toContain('1 jar of chickpeas, rinsed and pat dry');
    expect(recipe.ingredientLines).toContain('1 jalapeño diced');
    expect(recipe.ingredientLines.slice(-2)).toEqual(['1 avocado', 'handful of minced cilantro']);
    expect(recipe.ingredientLines.join(' ')).not.toMatch(/:|bake|\band\b$/);
    expect(recipe.steps).toEqual(['Bake in the oven at 350F for 20 minutes']);
  });

  it('handles other common caption styles', () => {
    const emoji = parseCaption('Garlic Butter Rice 🍚 so easy!! Ingredients ✅ 2 cups jasmine rice ✅ 3 tbsp butter ✅ salt to taste Directions ➡️ Rinse the rice ➡️ Melt butter ➡️ Add rice and water, simmer 15 min #rice');
    expect(emoji).toMatchObject({
      name: 'Garlic Butter Rice',
      ingredientLines: ['2 cups jasmine rice', '3 tbsp butter', 'salt to taste'],
      steps: ['Rinse the rice', 'Melt butter', 'Add rice and water, simmer 15 min'],
    });
    const shouting = parseCaption('EASY TACOS 🌮 INGREDIENTS: 1 LB GROUND BEEF, 1 PACKET TACO SEASONING, 8 TORTILLAS STEPS: 1. BROWN THE BEEF 2. FILL TORTILLAS');
    expect(shouting).toMatchObject({
      name: 'Easy tacos',
      ingredientLines: ['1 lb ground beef', '1 packet taco seasoning', '8 tortillas'],
      steps: ['Brown the beef', 'Fill tortillas'],
    });
    const method = parseCaption("Lemon pasta 🍋 You'll need: 200g spaghetti, 1 lemon, 2 tbsp butter. Method: Boil pasta. Toss with butter and lemon. Serve.");
    expect(method.ingredientLines).toEqual(['200g spaghetti', '1 lemon', '2 tbsp butter']);
    expect(method.steps).toEqual(['Boil pasta.', 'Toss with butter and lemon.', 'Serve.']);
    const pasted = parseCaption('Pancakes!\nIngredients\n1 cup flour\n1 egg\nInstructions\n1) Whisk everything\n2) Cook on a hot pan');
    expect(pasted).toMatchObject({ name: 'Pancakes', ingredientLines: ['1 cup flour', '1 egg'], steps: ['Whisk everything', 'Cook on a hot pan'] });
    const dashes = parseCaption('Brownies - Ingredients: - 1/2 cup butter - 2 eggs Steps: - Melt butter - Bake at 350F for 25 min');
    expect(dashes).toMatchObject({ ingredientLines: ['1/2 cup butter', '2 eggs'], steps: ['Melt butter', 'Bake at 350F for 25 min'] });
  });

  it('returns nothing for a caption with no recipe', () => {
    expect(parseCaption('so good 😍 #food #fyp')).toMatchObject({ ingredientLines: [], steps: [] });
  });
});

describe('playful ingredient names', () => {
  it('uses the usual grocery names', () => {
    expect(standardNames('Chicken Chest (2), kosher ocean, S&P, EVOO, parm, mozz, sketti, Parmigiano Regiano, 5 Yukons potatoes, chix thighs, cow juice'))
      .toBe('Chicken breast (2), kosher salt, Salt and pepper, Extra virgin olive oil, parmesan, mozzarella, spaghetti, Parmigiano Reggiano, 5 Yukon gold potatoes, chicken thighs, milk');
  });

  it('leaves ordinary words alone', () => {
    const text = 'parmesan-crusted Yukon gold potatoes, chicken breasts, sparmint, chestnut';
    expect(standardNames(text)).toBe(text);
    expect(standardNames('Crispy Garlic Parm Chicken, PARM crust')).toBe('Crispy Garlic Parmesan Chicken, PARMESAN crust');
  });
});

describe('importing a TikTok', () => {
  const service = (overrides = {}) =>
    createRecipeImportService({
      fetcher: async (url) => ({ html: videoPage(ZEALAND_ITEM), finalUrl: url }),
      coverFetcher: async () => 'data:image/jpeg;base64,AAAA',
      captionOrganizer: null,
      ...overrides,
    });

  it('builds a draft from the caption with the video to play', async () => {
    const { recipe, needsCaption } = await service().importFromUrl('https://www.tiktok.com/@chefzealand/video/7711165554341580063?is_from_webapp=1');
    expect(needsCaption).toBe(false);
    expect(recipe).toMatchObject({
      name: 'Mac and Cheese is an absolute must on Thanksgiving',
      author: '@chefzealand',
      sourceUrl: 'https://www.tiktok.com/@chefzealand/video/7711165554341580063',
      video: { provider: 'tiktok', id: '7711165554341580063' },
      image: 'data:image/jpeg;base64,AAAA',
    });
    expect(recipe.ingredientLines).toHaveLength(17);
  });

  it('follows a short share link to the video', async () => {
    const { recipe } = await service({
      fetcher: async () => ({ html: videoPage(ZEALAND_ITEM), finalUrl: 'https://www.tiktok.com/@chefzealand/video/7711165554341580063' }),
    }).importFromUrl('https://vm.tiktok.com/ZMabc123/');
    expect(recipe.video.id).toBe('7711165554341580063');
  });

  it('asks for the caption when TikTok did not send it, then uses a pasted one', async () => {
    const blocked = service({ fetcher: async (url) => ({ html: '<html>Log in</html>', finalUrl: url }) });
    const url = 'https://www.tiktok.com/@iankyo/video/7446820131843640622';
    const first = await blocked.importFromUrl(url);
    expect(first).toMatchObject({ needsCaption: true, recipe: { author: '@iankyo', video: { id: '7446820131843640622' }, ingredientLines: [] } });
    let fetched = false;
    const pasted = await service({ fetcher: async () => { fetched = true; throw new Error('not needed'); } }).importFromUrl(url, { caption: IANKYO });
    expect(fetched).toBe(false);
    expect(pasted.needsCaption).toBe(false);
    expect(pasted.recipe.name).toBe('Chicken Gnocchi Choke Me Soup');
    expect(pasted.recipe.ingredientLines[0]).toBe('2 Chicken breast');
    expect(pasted.recipe.ingredientLines).toContain('2 cups grated Parmigiano Reggiano');
  });

  it('uses Gemini when it works and falls back when it does not', async () => {
    const url = 'https://www.tiktok.com/@chefzealand/video/7711165554341580063';
    const tidy = await service({ captionOrganizer: async () => ({ name: 'Mac and Cheese', description: '', ingredientLines: ['1/3 cup butter'], steps: [] }) }).importFromUrl(url);
    expect(tidy.recipe.name).toBe('Mac and Cheese');
    const fallback = await service({ captionOrganizer: async () => { throw new Error('down'); } }).importFromUrl(url);
    expect(fallback.recipe.ingredientLines).toHaveLength(17);
  });

  it('rejects a TikTok link that is not one video', async () => {
    await expect(service({ fetcher: async (url) => ({ html: '<html></html>', finalUrl: url }) }).importFromUrl('https://www.tiktok.com/@chefzealand'))
      .rejects.toMatchObject({ status: 422, code: 'NOT_A_TIKTOK_VIDEO' });
  });

  it('limits a pasted caption in the route', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/recipes/import', createRecipeImportRouter({ service: service() }));
    app.use(errorHandler);
    const server = app.listen(0);
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://www.tiktok.com/@a/video/12345678901', caption: 'x'.repeat(5001) }),
      });
      expect(res.status).toBe(400);
    } finally {
      server.close();
    }
  });
});

describe('Gemini caption cleanup', () => {
  it('keeps only what the caption says', async () => {
    const reply = {
      name: 'Mac and Cheese',
      description: 'A Thanksgiving must.',
      ingredients: ['1/3 cup Butter', '1 cup Gouda', '2 cups lobster'],
      steps: ['Preheat the oven to 400 and bake the lobster thermidor until golden'],
    };
    const fetchImpl = async () => ({ ok: true, json: async () => ({ outputs: [{ type: 'text', text: JSON.stringify(reply) }] }) });
    const gemini = createGeminiRecipeService({ env: { GEMINI_API_KEY: 'test' }, fetchImpl });
    const result = await gemini.organizeCaption({ caption: ZEALAND });
    expect(result.name).toBe('Mac and Cheese');
    expect(result.ingredientLines).toEqual(['1/3 cup Butter', '1 cup Gouda']);
    expect(result.steps).toEqual([]);
  });
});
