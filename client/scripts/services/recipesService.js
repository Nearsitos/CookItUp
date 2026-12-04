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

// Recipe creation is not part of the implemented backend contract yet.
export async function addItem(item) {
  if (getDataMode() === "api") {
    throw new Error("Recipe creation is not supported by the CookItUp API.");
  }
  return { ...item, id: item.id || globalThis.crypto.randomUUID() };
}
