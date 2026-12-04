import { getDataMode } from "./config.js";
import { getrecipe } from "./services/recipesService.js";

function normalizeRecipe(recipe) {
  if (!recipe || typeof recipe !== "object" || Array.isArray(recipe)) {
    throw new Error("The recipe service returned an invalid recipe.");
  }
  if ((typeof recipe.id !== "string" && typeof recipe.id !== "number") || !recipe.name) {
    throw new Error("The recipe service returned a recipe without an ID or name.");
  }
  if (!Array.isArray(recipe.ingredients) || !Array.isArray(recipe.steps)) {
    throw new Error(`Recipe “${recipe.name}” has invalid ingredients or steps.`);
  }

  const rawTime = recipe.time ?? recipe.time_minutes;
  const time = rawTime === null || rawTime === undefined || rawTime === ""
    ? null
    : Number(rawTime);
  if (time !== null && (!Number.isFinite(time) || time < 0)) {
    throw new Error(`Recipe “${recipe.name}” has an invalid preparation time.`);
  }
  const optionalNumber = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };

  return {
    ...recipe,
    id: String(recipe.id),
    name: String(recipe.name),
    image: typeof recipe.image === "string" ? recipe.image : "",
    time,
    category: typeof recipe.category === "string" && recipe.category.trim()
      ? recipe.category
      : "Uncategorized",
    description: typeof recipe.description === "string" ? recipe.description : "",
    servings: optionalNumber(recipe.servings),
    calories: optionalNumber(recipe.calories),
    ingredients: recipe.ingredients.filter((item) => typeof item === "string"),
    steps: recipe.steps.filter((step) => typeof step === "string"),
  };
}

function normalizeCollection(value) {
  if (!Array.isArray(value)) throw new Error("The recipe service returned an invalid collection.");
  return value.map(normalizeRecipe);
}

export function createRecipeStore({
  service = { getRecipes: getrecipe },
  mode = getDataMode,
  fallback = [],
} = {}) {
  const state = { recipes: [], status: "loading", error: "" };
  let inFlight = null;
  let requestVersion = 0;

  async function performLoad(requestMode, version) {
    state.status = "loading";
    state.error = "";
    state.recipes = [];
    try {
      const recipes = normalizeCollection(await service.getRecipes());
      if (version !== requestVersion) return state.recipes;
      if (mode() !== requestMode) {
        state.status = "error";
        state.error = "Data mode changed while recipes were loading. Retry to load the selected mode.";
        return state.recipes;
      }
      state.recipes = recipes;
      state.status = "ready";
      return state.recipes;
    } catch (error) {
      if (version !== requestVersion) return state.recipes;
      if (mode() !== requestMode) {
        state.recipes = [];
        state.status = "error";
        state.error = "Data mode changed while recipes were loading. Retry to load the selected mode.";
        throw new Error(state.error);
      }
      if (requestMode === "mock") {
        state.recipes = normalizeCollection(structuredClone(fallback));
        state.status = "ready";
        return state.recipes;
      }
      state.recipes = [];
      state.status = "error";
      state.error = error?.message || "Could not load recipes.";
      throw error;
    }
  }

  function load() {
    const requestMode = mode();
    if (inFlight?.mode === requestMode) return inFlight.promise;
    const version = ++requestVersion;
    const entry = { mode: requestMode, promise: null };
    entry.promise = performLoad(requestMode, version).finally(() => {
      if (inFlight === entry) inFlight = null;
    });
    inFlight = entry;
    return entry.promise;
  }

  return { load, state };
}
