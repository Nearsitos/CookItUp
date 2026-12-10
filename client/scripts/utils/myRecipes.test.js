import { describe, it, expect } from "vitest";
import {
  parseIngredientLine,
  buildRecipe,
  ingredientLines,
  cleanStoredRecipe,
  loadProfileRecipes,
  saveProfileRecipes,
  readRecipeFile,
  recipeFile,
  mergeRecipes,
  findDuplicateRecipe,
  sourceKey,
  cleanVideo,
  STORAGE_KEY,
} from "./myRecipes.js";

describe("parseIngredientLine", () => {
  const p = (line) => {
    const { name, quantity, unit } = parseIngredientLine(line);
    return [name, quantity, unit];
  };

  it("splits amount, unit and name", () => {
    expect(p("2 cups flour")).toEqual(["Flour", 2, "cup"]);
    expect(p("2 1/2 cups flour, sifted")).toEqual(["Flour", 2.5, "cup"]);
    expect(p("1½ tbsp olive oil")).toEqual(["Olive oil", 1.5, "tbsp"]);
    expect(p("½ tsp salt")).toEqual(["Salt", 0.5, "tsp"]);
    expect(p("3 Tbsp. butter (softened)")).toEqual(["Butter", 3, "tbsp"]);
    expect(p("400 g nopales")).toEqual(["Nopales", 400, "g"]);
    expect(p("8 fl oz milk")).toEqual(["Milk", 8, "fl oz"]);
    expect(p("1 cup of rice")).toEqual(["Rice", 1, "cup"]);
  });

  it("keeps counted items as counts", () => {
    expect(p("3 eggs")).toEqual(["Eggs", 3, null]);
    expect(p("2 cloves garlic, minced")).toEqual(["Garlic", 2, "clove"]);
    expect(p("1-2 jalapeños")).toEqual(["Jalapeños", 1, null]);
    expect(p("- 1 can black beans")).toEqual(["Black beans", 1, "can"]);
  });

  it("handles lines without an amount", () => {
    expect(p("Salt and pepper to taste")).toEqual(["Salt and pepper to taste", null, null]);
    expect(p("fresh basil")).toEqual(["Fresh basil", null, null]);
  });
});

describe("buildRecipe", () => {
  const fields = {
    name: "  Grandma's   pancakes ",
    ingredients: "2 cups flour\n2 eggs\n\n1 cup milk\nSalt",
    steps: "1. Mix everything.\n2) Cook on a hot pan.\n",
    time: "20",
    servings: "4",
    calories: "",
    category: "",
  };

  it("builds a recipe the rest of the app can use", () => {
    const recipe = buildRecipe(fields, { now: 0 });
    expect(recipe).toMatchObject({
      name: "Grandma's pancakes",
      time: 20,
      servings: 4,
      calories: null,
      category: "My recipes",
      ingredients: ["Flour", "Eggs", "Milk", "Salt"],
      amounts: {
        Flour: { quantity: 2, unit: "cup" },
        Eggs: { quantity: 2, unit: null },
        Milk: { quantity: 1, unit: "cup" },
      },
      steps: ["Mix everything.", "Cook on a hot pan."],
      mine: true,
      source: "homemade",
    });
    expect(recipe.id).toMatch(/^my-/);
  });

  it("says what's missing", () => {
    expect(() => buildRecipe({ name: "", ingredients: "", steps: "" })).toThrow(
      "Add a name, at least one ingredient, at least one step.",
    );
  });

  it("only keeps uploaded photos and https links", () => {
    const base = { name: "x", ingredients: "1 egg", steps: "Cook" };
    expect(buildRecipe({ ...base, image: "data:image/jpeg;base64,AAA" }).image).toBe("data:image/jpeg;base64,AAA");
    expect(buildRecipe({ ...base, image: "https://example.com/a.jpg" }).image).toBe("https://example.com/a.jpg");
    expect(buildRecipe({ ...base, image: "javascript:alert(1)" }).image).toBe("");
    expect(buildRecipe({ ...base, image: "https://x.com/a.jpg') ; background:url('evil" }).image).toBe("");
    // Brackets are fine inside the quotes (Allrecipes photo addresses use them).
    const allrecipes = "https://www.allrecipes.com/thmb/x=/1500x0/filters:no_upscale():max_bytes(150000)/b.jpg";
    expect(buildRecipe({ ...base, image: allrecipes }).image).toBe(allrecipes);
  });

  it("can be turned back into lines for editing", () => {
    const recipe = buildRecipe(fields);
    const fmt = (q, u) => (u ? `${q} ${u}` : String(q));
    expect(ingredientLines(recipe, fmt)).toEqual(["2 cup Flour", "2 Eggs", "1 cup Milk", "Salt"]);
    expect(cleanStoredRecipe(recipe)).toEqual(recipe);
  });
});

describe("saving per profile", () => {
  const memory = () => {
    const data = {};
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) };
  };
  const recipe = buildRecipe({ name: "Toast", ingredients: "1 slice bread", steps: "Toast it" });

  it("keeps each profile's recipes separate", () => {
    const storage = memory();
    saveProfileRecipes(storage, "me", [recipe]);
    saveProfileRecipes(storage, "partner", []);
    expect(loadProfileRecipes(storage, "me")).toEqual([recipe]);
    expect(loadProfileRecipes(storage, "partner")).toEqual([]);
    expect(loadProfileRecipes(storage, "nobody")).toEqual([]);
  });

  it("ignores broken saved data", () => {
    const storage = memory();
    storage.setItem(STORAGE_KEY, "{not json");
    expect(loadProfileRecipes(storage, "me")).toEqual([]);
    storage.setItem(STORAGE_KEY, JSON.stringify({ me: [recipe, { name: "no steps" }, null] }));
    expect(loadProfileRecipes(storage, "me")).toEqual([recipe]);
  });
});

describe("recipe files", () => {
  const a = buildRecipe({ name: "Toast", ingredients: "1 slice bread", steps: "Toast it" }, { id: "my-a" });
  const b = buildRecipe({ name: "Tea", ingredients: "1 tea bag\n1 cup water", steps: "Steep" }, { id: "my-b" });

  it("round-trips through a file", () => {
    const text = JSON.stringify(recipeFile([a, b], "Spencer"));
    expect(readRecipeFile(text)).toEqual({ recipes: [a, b], skipped: 0 });
  });

  it("counts recipes it can't use and rejects other files", () => {
    expect(readRecipeFile(JSON.stringify({ recipes: [a, { name: "bad" }] }))).toEqual({
      recipes: [a],
      skipped: 1,
    });
    expect(() => readRecipeFile("hello")).toThrow("isn't a CookItUp recipe file");
    expect(() => readRecipeFile(JSON.stringify({ items: [] }))).toThrow();
  });

  it("merges without duplicates and gives clashing ids a new one", () => {
    const sameIdDifferentRecipe = { ...b, id: "my-a" };
    const result = mergeRecipes([a], [a, sameIdDifferentRecipe]);
    expect(result.added).toBe(1);
    expect(result.recipes.map((r) => r.name)).toEqual(["Toast", "Tea"]);
    expect(result.recipes[1].id).not.toBe("my-a");
  });
});

describe("duplicate recipes", () => {
  const web = (name, ingredients, { url, author } = {}) =>
    buildRecipe(
      { name, ingredients: ingredients.join("\n"), steps: "Cook it." },
      { source: "web", sourceUrl: url, author },
    );
  const SHAWARMA = ["chicken thighs", "garlic", "cumin", "paprika", "lemon", "yogurt", "pita"];
  const alPastor = web("Al Pastor Shawarma", SHAWARMA, {
    url: "https://www.tiktok.com/@chefa/video/1?is_from_webapp=1",
    author: "@chefa",
  });

  it("treats the same link as the same recipe, ignoring tracking bits", () => {
    expect(sourceKey("https://www.site.com/r/x/?utm=1#top")).toBe("site.com/r/x");
    const again = web("Totally renamed", ["salt"], { url: "https://tiktok.com/@chefa/video/1/" });
    expect(findDuplicateRecipe(again, [alPastor])).toMatchObject({ reason: "same-link", recipe: { id: alPastor.id } });
  });

  it("flags a near-identical recipe from the same creator", () => {
    const v2 = web("Al Pastor Shawarma Bowls", [...SHAWARMA, "rice"], { url: "https://tiktok.com/@chefa/video/2", author: "chefa" });
    expect(findDuplicateRecipe(v2, [alPastor])).toMatchObject({ reason: "similar" });
    const retitled = web("Pineapple Chicken Wraps With Garlic Sauce And Al Pastor Spice", SHAWARMA, { url: "https://tiktok.com/@chefa/video/4", author: "@chefa" });
    expect(findDuplicateRecipe(retitled, [alPastor])).toMatchObject({ reason: "similar" });
  });

  it("keeps close recipes from different creators", () => {
    const other = web("Al Pastor Shawarma", SHAWARMA, { url: "https://tiktok.com/@chefb/video/9", author: "@chefb" });
    expect(findDuplicateRecipe(other, [alPastor])).toBeNull();
    const site = web("Chicken Shawarma", SHAWARMA, { url: "https://www.allrecipes.com/recipe/1" });
    const otherSite = web("Chicken Shawarma", SHAWARMA, { url: "https://www.bbcgoodfood.com/recipes/2" });
    expect(findDuplicateRecipe(otherSite, [site])).toBeNull();
  });

  it("doesn't flag different dishes from the same creator", () => {
    const soup = web("Chicken Gnocchi Soup", ["chicken", "gnocchi", "cream", "spinach"], { url: "https://tiktok.com/@chefa/video/3", author: "@chefa" });
    expect(findDuplicateRecipe(soup, [alPastor])).toBeNull();
  });

  it("skips file recipes that duplicate saved ones", () => {
    const copy = { ...alPastor, id: "my-other" };
    expect(mergeRecipes([alPastor], [copy]).added).toBe(0);
  });
});

describe("recipes saved with a video", () => {
  const fields = { name: "Mac and cheese", ingredients: "1/3 cup butter\n2 cups cheddar", steps: "" };

  it("lets the video stand in for the steps", () => {
    expect(() => buildRecipe(fields)).toThrow("at least one step");
    const recipe = buildRecipe(fields, {
      source: "web",
      sourceUrl: "https://www.tiktok.com/@chefzealand/video/7711165554341580063",
      author: "@chefzealand",
      video: { provider: "tiktok", id: "7711165554341580063" },
    });
    expect(recipe).toMatchObject({ steps: [], author: "@chefzealand", video: { provider: "tiktok", id: "7711165554341580063" } });
    expect(cleanStoredRecipe(JSON.parse(JSON.stringify(recipe)))).toEqual(recipe);
  });

  it("only keeps TikTok videos with a numeric id", () => {
    expect(cleanVideo({ provider: "tiktok", id: "7711165554341580063" })).toEqual({ provider: "tiktok", id: "7711165554341580063" });
    expect(cleanVideo({ provider: "tiktok", id: "1?x=<script>" })).toBeNull();
    expect(cleanVideo({ provider: "youtube", id: "12345678901" })).toBeNull();
    expect(cleanStoredRecipe({ ...buildRecipe({ ...fields, steps: "Bake." }), video: { provider: "tiktok", id: "javascript:1" } }).video).toBeUndefined();
  });
});

describe("amounts written after the name", () => {
  const read = (line) => {
    const { name, quantity, unit } = parseIngredientLine(line);
    return [name, quantity, unit];
  };

  it("reads amounts in brackets, after a dash or colon, or at the end", () => {
    expect(read("Garlic (5 cloves)")).toEqual(["Garlic", 5, "clove"]);
    expect(read("Chicken breast (2)")).toEqual(["Chicken breast", 2, null]);
    expect(read("Tomato Paste (1 ½ tbsp)")).toEqual(["Tomato Paste", 1.5, "tbsp"]);
    expect(read("Parmigiano Reggiano (2 cups grated)")).toEqual(["Parmigiano Reggiano", 2, "cup"]);
    expect(read("Spinach (1 hand full)")).toEqual(["Spinach", 1, "handful"]);
    expect(read("Black beans (2 cans, drained)")).toEqual(["Black beans", 2, "can"]);
    expect(read("Mozzarella (8 oz), shredded")).toEqual(["Mozzarella", 8, "oz"]);
    expect(read("Heavy cream - 2 cups")).toEqual(["Heavy cream", 2, "cup"]);
    expect(read("Butter: 3 tbsp")).toEqual(["Butter", 3, "tbsp"]);
    expect(read("Heavy cream 2 cups")).toEqual(["Heavy cream", 2, "cup"]);
    expect(read("1 head roasted garlic")).toEqual(["Roasted garlic", 1, "head"]);
    expect(read("1-2 Ibs skirt steak")).toEqual(["Skirt steak", 1, "lb"]);
    expect(read("1 jar of chickpeas, rinsed")).toEqual(["Chickpeas", 1, "jar"]);
    expect(read("1/2 a red onion sliced thin")).toEqual(["Red onion sliced thin", 0.5, null]);
    expect(read("1/3-1/4 cup olive oil")).toEqual(["Olive oil", 1 / 3, "cup"]);
  });

  it("reads a whole number with a fraction sign", () => {
    expect(read("1 ½ tbsp Tomato Paste")).toEqual(["Tomato Paste", 1.5, "tbsp"]);
  });

  it("doesn't mistake other numbers or notes for amounts", () => {
    expect(read("Chicken 65")).toEqual(["Chicken 65", null, null]);
    expect(read("Salt (tt)")).toEqual(["Salt", null, null]);
    expect(read("Bouillon (I used the roasted chicken base)")).toEqual(["Bouillon", null, null]);
  });

  it("repairs recipes saved before this was read right", () => {
    const old = {
      id: "my-old",
      name: "Soup",
      ingredients: ["½ tbsp Tomato Paste", "Garlic"],
      amounts: { "½ tbsp Tomato Paste": { quantity: 1, unit: null }, Garlic: { quantity: 5, unit: "clove" } },
      steps: [],
      source: "web",
      video: { provider: "tiktok", id: "7446820131843640622" },
    };
    expect(cleanStoredRecipe(old)).toMatchObject({
      ingredients: ["Tomato Paste", "Garlic"],
      amounts: { "Tomato Paste": { quantity: 1.5, unit: "tbsp" }, Garlic: { quantity: 5, unit: "clove" } },
    });
  });
});
