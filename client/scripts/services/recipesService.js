import { getDataMode } from "../config.js";
import { api } from "./api.js";

// Fetch paths resolve from client/index.html, not from this module's directory.
const MOCK_URL = "./data/recipes.json";

async function getMockRecipes() {
  const response = await fetch(MOCK_URL);
  if (!response.ok) throw new Error(`Could not load mock recipes (HTTP ${response.status}).`);
  return response.json();
}

export async function getrecipe() {
  return getDataMode() === "mock" ? getMockRecipes() : api.get("/api/recipes");
}

export async function getRecipeById(id) {
  if (getDataMode() === "api") return api.get(`/api/recipes/${encodeURIComponent(id)}`);
  const recipes = await getMockRecipes();
  const recipe = recipes.find((item) => item.id === id);
  if (!recipe) throw new Error(`Recipe not found: ${id}`);
  return recipe;
}

// AI requests always go through Express so the Gemini key stays server-side.
export async function suggestRecipes(input) {
  return api.post('/api/recipes/ai/suggestions', input);
}

export async function getRecipeSubstitutions(input) {
  return api.post('/api/recipes/ai/substitutions', input);
}

// Reads a recipe from a web page. Runs on the server: browsers can't read
// other websites. Returns { recipe } with the fields of a recipe draft; for a
// TikTok link, needsCaption is true when TikTok didn't send the caption (it
// can then be pasted in and sent as caption).
export async function importRecipeFromUrl(url, caption = "") {
  return api.post("/api/recipes/import", caption ? { url, caption } : { url });
}

// Recipe creation is not part of the implemented backend contract yet.
export async function addItem(item) {
  if (getDataMode() === "api") {
    throw new Error("Recipe creation is not supported by the CookItUp API.");
  }
  return { ...item, id: item.id || globalThis.crypto.randomUUID() };
}
