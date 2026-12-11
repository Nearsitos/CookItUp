import {
  daysUntil,
  expiryStatus,
  expiryLabel,
  isISODate,
  compareExpiry,
} from "./utils/dates.js";
import {
  ALLERGENS,
  DIETS,
  allergenLabel,
  builtInAllergenFor,
  cleanCustomAllergy,
  CUSTOM_ALLERGY_LIMIT,
  checkRecipe,
  dietLabel,
  matchesCustomAllergy,
  emptyPreferences,
} from "./dietary.js";
import { getDataMode } from "./config.js";
import { createInventoryStore } from "./inventoryStore.js";
import { createRecipeStore } from "./recipeStore.js";
import { categoryOptions, filterRecipes } from "./recipeFiltering.js";
import { scaleQuantity, formatAmount } from "./utils/servings.js";
import {
  expiringItemsUsed,
  compareExpiringUse,
  expiringUseLabel,
  promotedExpiring,
} from "./utils/expiringFirst.js";
import {
  getRecipeSubstitutions,
  suggestRecipes,
  importRecipeFromUrl,
} from "./services/recipesService.js";
import {
  buildRecipe,
  ingredientLines,
  loadProfileRecipes,
  saveProfileRecipes,
  recipeFile,
  readRecipeFile,
  mergeRecipes,
  findDuplicateRecipe,
  cleanVideo,
  isSafeImage,
  LIMITS as MY_RECIPE_LIMITS,
} from "./utils/myRecipes.js";
import { createScreenWakeLock } from "./utils/wakeLock.js";
import { normalizeBarcode, nameWithBrand } from "./utils/barcode.js";
import {
  caloriesFor,
  toUsUnit,
  SERVING_UNITS,
  scanUnitOptions,
  convertAmount,
} from "./utils/units.js";
import { estimateExpiry, describeDays, PLACE_LABELS } from "./utils/shelfLife.js";
import { lookupBarcode, productPageUrl } from "./services/foodLookupService.js";
import { cameraAvailable, scanBarcode } from "./services/barcodeScanner.js";
const foodEmojis = {
  avocado: "🥑",
  "baby spinach": "🥬",
  spinach: "🥬",
  eggs: "🥚",
  egg: "🥚",
  "feta cheese": "🧀",
  cheese: "🧀",
  "greek yogurt": "🥣",
  yogurt: "🥣",
  lemon: "🍋",
  pasta: "🍝",
  tomatoes: "🍅",
  tomato: "🍅",
  onion: "🧅",
  rice: "🍚",
  chicken: "🍗",
  beef: "🥩",
  garlic: "🧄",
  bread: "🍞",
  "olive oil": "🫒",
  honey: "🍯",
  default: "🧺",
};
// Rough calories/serving-size guesses for common ingredients, used to
// prefill the add-ingredient form while the user is still typing the name.
// These are ballpark figures, not nutrition facts — the user can always
// overwrite them, and anything not in this list is simply left blank.
const nutritionGuesses = {
  avocado: { calories: 160, servingSize: 100 },
  "baby spinach": { calories: 23, servingSize: 100 },
  spinach: { calories: 23, servingSize: 100 },
  eggs: { calories: 72, servingSize: 50 },
  egg: { calories: 72, servingSize: 50 },
  "feta cheese": { calories: 264, servingSize: 100 },
  "greek yogurt": { calories: 97, servingSize: 100 },
  yogurt: { calories: 97, servingSize: 100 },
  lemon: { calories: 29, servingSize: 100 },
  pasta: { calories: 131, servingSize: 100 },
  rice: { calories: 130, servingSize: 100 },
  tomatoes: { calories: 18, servingSize: 100 },
  tomato: { calories: 18, servingSize: 100 },
  onion: { calories: 40, servingSize: 100 },
  garlic: { calories: 149, servingSize: 100 },
  bread: { calories: 265, servingSize: 100 },
  chicken: { calories: 165, servingSize: 100 },
  beef: { calories: 250, servingSize: 100 },
  butter: { calories: 717, servingSize: 100 },
  milk: { calories: 42, servingSize: 100 },
  cheese: { calories: 350, servingSize: 100 },
  "olive oil": { calories: 884, servingSize: 100 },
  honey: { calories: 304, servingSize: 100 },
};
function guessNutrition(name) {
  const key = normalized(name);
  if (!key) return null;
  if (nutritionGuesses[key]) return nutritionGuesses[key];
  const match = Object.keys(nutritionGuesses).find((candidate) =>
    key.includes(candidate),
  );
  return match ? nutritionGuesses[match] : null;
}
const $ = (selector) => document.querySelector(selector);
const state = {
  inventory: [],
  inventoryStatus: "loading",
  recipes: [],
  recipesStatus: "loading",
  recipesError: "",
  aiRecipes: [],
  aiRecipeStatus: "idle",
  aiRecipeError: "",
  aiSubstitutions: [],
  aiSubstitutionStatus: "idle",
  aiSubstitutionError: "",
  page: "dashboard",
  search: "",
  sort: "expiry", // most expired first by default
  heroSlide: 1,
  prefs: emptyPreferences(),
  showHiddenRecipes: false,
  profile: { name: "Christopher Rubio", role: "Household Manager" },
  shoppingList: [],
  mealPlan: {},
  favorites: { recipes: [], shopping: [], ingredients: [] },
};
const preferencesKey = "cookitup-preferences";
const profileKey = "cookitup-profile";
const accountsKey = "cookitup-accounts";
const shoppingListKey = "cookitup-shopping-list";
const mealPlanKey = "cookitup-meal-plan";
const favoritesKey = "cookitup-favorites";
// The meal plan is keyed by local calendar date:
// { "2026-12-10": { breakfast: id|null, lunch: id|null, dinner: id|null } }.
const mealPlanMeals = [
  { key: "breakfast", label: "Breakfast", icon: "☀" },
  { key: "lunch", label: "Lunch", icon: "◐" },
  { key: "dinner", label: "Dinner", icon: "☾" },
];
// How far ahead the calendar strip reaches, and how many days count as "this week".
const MEALPLAN_RANGE_DAYS = 28;
const MEALPLAN_WEEK_DAYS = 7;
const weekdayKeys = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const inventoryCategories = [
  "Meats & Protein",
  "Greens",
  "Grains",
  "Dairy",
  "Produce",
  "Seasonings",
  "Other",
];
// Where an ingredient is physically kept. This is a second, independent
// grouping from food type (inventoryCategories above) — the inventory page
// groups by storage location, while the add/edit dialog's "Food type" select
// still drives recipe matching and the emoji/keyword heuristics.
const storageLocations = [
  { id: "fridge", label: "Refrigerated", icon: "fridge" },
  { id: "freezer", label: "Frozen", icon: "freezer" },
  { id: "pantry", label: "Room temperature", icon: "pantry" },
  { id: "seasonings", label: "Seasonings", icon: "seasonings" },
  { id: "other", label: "Other", icon: "other" },
];
function storageLocation(item) {
  const explicit = storageLocations.find(
    (location) => location.id === normalized(item?.storage),
  );
  if (explicit) return explicit.id;
  const name = normalized(typeof item === "string" ? item : item.name);
  if (/\bfrozen\b/.test(name)) return "freezer";
  const category = inventoryCategory(item);
  // Seasonings get their own card even though most of them live at room
  // temperature, so they don't get lost among grains and other pantry staples.
  if (category === "Seasonings") return "seasonings";
  if (["Dairy", "Meats & Protein", "Greens", "Produce"].includes(category))
    return "fridge";
  if (category === "Grains") return "pantry";
  return "other";
}
// Thin outline icons (not emoji) that identify each storage card at a
// glance. They inherit color from the card via `currentColor`.
const storageIcons = {
  fridge:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"></rect><line x1="5" y1="10" x2="19" y2="10"></line><line x1="8" y1="5" x2="8" y2="7"></line><line x1="8" y1="13" x2="8" y2="15"></line></svg>',
  freezer:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="2" x2="12" y2="22"></line><line x1="4" y1="7" x2="20" y2="17"></line><line x1="20" y1="7" x2="4" y2="17"></line></svg>',
  pantry:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"></rect><line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line></svg>',
  seasonings:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 9h6l-.8 11.2a2 2 0 0 1-2 1.8h-.4a2 2 0 0 1-2-1.8z"></path><path d="M9.5 9V6a2.5 2.5 0 0 1 5 0v3"></path><line x1="10.8" y1="3.6" x2="10.8" y2="3.61"></line><line x1="13.2" y1="3.6" x2="13.2" y2="3.61"></line></svg>',
  other:
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11 L11 3 H19 V11 L11 19 Z"></path><circle cx="15" cy="7" r="1.4" fill="currentColor" stroke="none"></circle></svg>',
};
const fallbackInventory = [
  {
    id: "food-1",
    name: "Avocado",
    quantity: 2,
    calories: 160,
    servingSize: 100,
    unit: "piece",
  },
  {
    id: "food-2",
    name: "Baby spinach",
    quantity: 1,
    calories: 23,
    servingSize: 100,
    unit: "bag",
  },
  {
    id: "food-3",
    name: "Eggs",
    quantity: 6,
    calories: 72,
    servingSize: 50,
    unit: "piece",
  },
  {
    id: "food-4",
    name: "Feta cheese",
    quantity: 1,
    calories: 264,
    servingSize: 100,
    unit: "block",
  },
  {
    id: "food-5",
    name: "Greek yogurt",
    quantity: 1,
    calories: 97,
    servingSize: 100,
    unit: "tub",
  },
  {
    id: "food-6",
    name: "Lemon",
    quantity: 2,
    calories: 29,
    servingSize: 100,
    unit: "piece",
  },
  {
    id: "food-7",
    name: "Pasta",
    quantity: 1,
    calories: 131,
    servingSize: 100,
    unit: "box",
  },
  {
    id: "food-8",
    name: "Tomatoes",
    quantity: 4,
    calories: 18,
    servingSize: 100,
    unit: "piece",
  },
  {
    id: "food-9",
    name: "Olive oil",
    quantity: 1,
    calories: 884,
    servingSize: 100,
    unit: "bottle",
  },
  {
    id: "food-10",
    name: "Garlic",
    quantity: 3,
    calories: 149,
    servingSize: 100,
    unit: "clove",
  },
];
const inventoryStore = createInventoryStore({ fallback: fallbackInventory });
const fallbackRecipes = [
  {
    id: "spinach-feta-omelet",
    name: "Spinach & feta omelet",
    time: 15,
    category: "Breakfast",
    description: "A fluffy omelet filled with greens and salty feta.",
    ingredients: ["Eggs", "Baby spinach", "Feta cheese"],
    steps: [
      "Whisk the eggs.",
      "Wilt spinach in a pan.",
      "Cook the eggs gently and finish with feta.",
    ],
  },
  {
    id: "lemon-yogurt-pasta",
    name: "Creamy lemon yogurt pasta",
    time: 20,
    category: "Dinner",
    description: "Bright lemon and tangy yogurt make a silky pasta sauce.",
    ingredients: ["Pasta", "Greek yogurt", "Lemon", "Feta cheese"],
    steps: [
      "Cook the pasta.",
      "Stir yogurt with lemon.",
      "Toss together with a little pasta water and top with feta.",
    ],
  },
  {
    id: "tomato-spinach-pasta",
    name: "Tomato & spinach skillet pasta",
    time: 25,
    category: "Dinner",
    description: "Cozy pasta with juicy tomatoes and tender greens.",
    ingredients: ["Pasta", "Tomatoes", "Baby spinach", "Lemon"],
    steps: [
      "Cook the pasta.",
      "Simmer chopped tomatoes.",
      "Add spinach and pasta, then finish with lemon.",
    ],
  },
  {
    id: "avocado-yogurt-toast",
    name: "Avocado yogurt toast",
    time: 10,
    category: "Lunch",
    description: "Creamy avocado, tangy yogurt, and bright lemon on toast.",
    ingredients: ["Avocado", "Greek yogurt", "Lemon", "Bread"],
    steps: [
      "Toast bread.",
      "Mash avocado with lemon.",
      "Spread on toast and finish with yogurt.",
    ],
  },
  {
    id: "tomato-feta-salad",
    name: "Tomato & feta salad",
    time: 10,
    category: "Lunch",
    description: "A fresh salad with crunchy greens and a lemony finish.",
    ingredients: ["Tomatoes", "Baby spinach", "Feta cheese", "Lemon"],
    steps: [
      "Slice tomatoes and chop spinach.",
      "Add feta.",
      "Dress with lemon and olive oil.",
    ],
  },
];
const recipeStore = createRecipeStore({ fallback: fallbackRecipes });
let toastTimer;
let editingItemId = null;

async function loadData() {
  state.prefs = loadPreferences();
  state.shoppingList = loadShoppingList();
  state.mealPlan = loadMealPlan();
  state.favorites = loadFavorites();
  migrateShoppingFavorites();
  state.accounts = loadAccounts();
  state.activeAccountId = state.accounts[0].id;
  state.profile = { name: state.accounts[0].name, role: state.accounts[0].role };
  state.myRecipes = loadMyRecipes();
  refreshRecipeList();
  state.inventoryStatus = "loading";
  renderInventory();
  renderRecipes();
  renderDashboard();
  const inventoryLoad = inventoryStore.load().catch(() => {});
  const recipesLoad = loadRecipes();
  await Promise.all([inventoryLoad, recipesLoad]);
  state.inventory = inventoryStore.state.items;
  state.inventoryStatus = inventoryStore.state.status;
  render();
}

async function loadRecipes({ renderDuringLoad = false } = {}) {
  state.recipesStatus = "loading";
  state.recipesError = "";
  state.baseRecipes = [];
  refreshRecipeList();
  if (renderDuringLoad) {
    renderRecipes();
    renderDashboard();
  }
  try {
    state.baseRecipes = await recipeStore.load();
  } catch {
    // The store retains the API error and deliberately leaves API data empty.
  }
  state.recipesStatus = recipeStore.state.status;
  state.recipesError = recipeStore.state.error;
  state.baseRecipes = recipeStore.state.recipes;
  refreshRecipeList();
  if (renderDuringLoad) {
    renderRecipes();
    renderDashboard();
  }
}

function loadSavedProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(profileKey));
    return saved && typeof saved.name === "string" && typeof saved.role === "string"
      ? saved
      : null;
  } catch {
    return null;
  }
}

function loadAccounts() {
  try {
    const saved = JSON.parse(localStorage.getItem(accountsKey));
    if (
      Array.isArray(saved) &&
      saved.length &&
      saved.every(
        (a) => a.id && typeof a.name === "string" && typeof a.role === "string",
      )
    ) {
      return saved;
    }
  } catch {
    /* fall through to the default below */
  }
  const seed = loadSavedProfile() || state.profile;
  return [{ id: "me", name: seed.name, role: seed.role }];
}
function saveAccounts() {
  try {
    localStorage.setItem(accountsKey, JSON.stringify(state.accounts));
  } catch {
    /* The current session still works without browser storage. */
  }
}
function switchAccount(id) {
  const account = state.accounts.find((a) => a.id === id);
  if (!account) return;
  state.activeAccountId = id;
  state.profile = { name: account.name, role: account.role };
  // Each profile has its own "My recipes".
  state.myRecipes = loadMyRecipes();
  refreshRecipeList();
  render();
}

// --- Dietary preferences: saved per browser, like the inventory. ----------
function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey));
    const known = (list, options) =>
      Array.isArray(list)
        ? list.filter((id) => options.some((option) => option.id === id))
        : [];
    const custom = Array.isArray(saved?.customAllergies)
      ? saved.customAllergies.filter((term) => typeof term === "string").map(cleanCustomAllergy)
      : [];
    return {
      diets: known(saved?.diets, DIETS),
      allergies: known(saved?.allergies, ALLERGENS),
      customAllergies: [...new Set(custom.filter(Boolean))].slice(0, CUSTOM_ALLERGY_LIMIT),
    };
  } catch {
    return emptyPreferences();
  }
}
function savePreferences() {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(state.prefs));
  } catch {
    /* Preferences still apply for this session without browser storage. */
  }
}
const fallbackShoppingList = [
  { id: "sl-1", name: "Greek yogurt", note: "From your pantry", source: "pantry", checked: false },
  { id: "sl-2", name: "Eggs", note: "From your pantry", source: "pantry", checked: false },
  { id: "sl-3", name: "Baby spinach", note: "From your pantry", source: "pantry", checked: false },
  { id: "sl-4", name: "Paper towels", note: "", source: "manual", checked: false },
  { id: "sl-5", name: "Olive oil", note: "", source: "manual", checked: false },
  { id: "sl-6", name: "Dish soap", note: "", source: "manual", checked: true },
];
function loadShoppingList() {
  try {
    const saved = JSON.parse(localStorage.getItem(shoppingListKey));
    if (Array.isArray(saved) && saved.every((item) => item.id && typeof item.name === "string")) {
      return saved;
    }
  } catch {
    /* fall through to the sample list below */
  }
  return fallbackShoppingList.map((item) => ({ ...item }));
}
function saveShoppingList() {
  try {
    localStorage.setItem(shoppingListKey, JSON.stringify(state.shoppingList));
  } catch {
    /* The shopping list still works for this session without browser storage. */
  }
}
// --- Meal plan dates (local time, YYYY-MM-DD) -------------------------------
function localISO(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function dateFromISO(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}
function todayISO() {
  return localISO(new Date());
}
function addDaysISO(iso, days) {
  const date = dateFromISO(iso);
  date.setDate(date.getDate() + days);
  return localISO(date);
}
// Today and the days after it, as ISO dates.
function upcomingDates(count) {
  const today = todayISO();
  return Array.from({ length: count }, (_, index) => addDaysISO(today, index));
}
function isTodayISO(iso) {
  return iso === todayISO();
}
// "Today", "Tomorrow", or e.g. "Fri, Dec 11".
function relativeDayLabel(iso) {
  if (isTodayISO(iso)) return "Today";
  if (iso === addDaysISO(todayISO(), 1)) return "Tomorrow";
  return dateFromISO(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}
function longDayLabel(iso) {
  return dateFromISO(iso).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}
function emptyMealDay() {
  return Object.fromEntries(mealPlanMeals.map(({ key }) => [key, null]));
}
function normalizeMealDay(value) {
  const day = emptyMealDay();
  // Plans saved before meals existed held a single recipe id per day.
  if (typeof value === "string") day.dinner = value;
  else mealPlanMeals.forEach(({ key }) => {
    if (typeof value?.[key] === "string") day[key] = value[key];
  });
  return day;
}
// Older plans were keyed by weekday ("mon"…"sun"); those move to the next
// matching date from today. Days more than two weeks past are dropped.
function normalizeMealPlan(raw) {
  const plan = {};
  const oldest = addDaysISO(todayISO(), -14);
  Object.entries(raw || {}).forEach(([key, value]) => {
    let iso = null;
    if (isISODate(key)) iso = key;
    else if (weekdayKeys.includes(key)) {
      const offset = (weekdayKeys.indexOf(key) - new Date().getDay() + 7) % 7;
      iso = addDaysISO(todayISO(), offset);
    }
    if (!iso || iso < oldest) return;
    const day = normalizeMealDay(value);
    if (mealPlanMeals.some(({ key: meal }) => day[meal])) plan[iso] = day;
  });
  return plan;
}
function loadMealPlan() {
  try {
    const saved = JSON.parse(localStorage.getItem(mealPlanKey));
    if (saved && typeof saved === "object") return normalizeMealPlan(saved);
  } catch {
    /* fall through to the sample plan below */
  }
  const today = todayISO();
  return normalizeMealPlan({
    [today]: { dinner: "tomato-feta-salad" },
    [addDaysISO(today, 1)]: { lunch: "lemon-yogurt-pasta" },
  });
}
function plannedRecipe(iso, mealKey) {
  return findRecipeById(state.mealPlan[iso]?.[mealKey]);
}
// Recipe ids planned from today over the next `days` days.
function plannedRecipeIds(days = MEALPLAN_WEEK_DAYS) {
  return upcomingDates(days).flatMap((iso) =>
    mealPlanMeals.map(({ key }) => state.mealPlan[iso]?.[key]).filter(Boolean),
  );
}
function mealPlanMeal(mealKey) {
  return mealPlanMeals.find((meal) => meal.key === mealKey);
}
function saveMealPlan() {
  try {
    localStorage.setItem(mealPlanKey, JSON.stringify(state.mealPlan));
  } catch {
    /* The meal plan still works for this session without browser storage. */
  }
}
function loadFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem(favoritesKey));
    if (saved && typeof saved === "object") {
      return {
        recipes: Array.isArray(saved.recipes)
          ? saved.recipes.filter((id) => typeof id === "string")
          : [],
        // Shopping favorites are saved by name too, so they stay after the
        // item is checked off and cleared from the list. (Older saves used
        // list item ids; migrateShoppingFavorites() turns those into names.)
        shopping: Array.isArray(saved.shopping)
          ? saved.shopping.filter((entry) => typeof entry === "string" && entry.trim())
          : [],
        // Ingredients are saved by name, not inventory id, so a favorite
        // survives using an item up and adding it again later.
        ingredients: Array.isArray(saved.ingredients)
          ? saved.ingredients.filter((name) => typeof name === "string" && name.trim())
          : [],
      };
    }
  } catch {
    /* fall through to empty favorites */
  }
  return { recipes: [], shopping: [], ingredients: [] };
}
function saveFavorites() {
  try {
    localStorage.setItem(favoritesKey, JSON.stringify(state.favorites));
  } catch {
    /* Favorites still work for this session without browser storage. */
  }
}
function isFavoriteRecipe(id) {
  return state.favorites.recipes.includes(id);
}
// Older saves stored shopping favorites as list item ids ("sl-4"): swap
// each for the item's name, and drop ids whose item is already gone.
function migrateShoppingFavorites() {
  const names = [];
  state.favorites.shopping.forEach((entry) => {
    const item = state.shoppingList.find((listItem) => listItem.id === entry);
    const name = item ? item.name : /^sl-/.test(entry) ? "" : entry.trim();
    if (name && !names.some((saved) => normalized(saved) === normalized(name))) names.push(name);
  });
  const changed = names.join("\n") !== state.favorites.shopping.join("\n");
  state.favorites.shopping = names;
  if (changed) saveFavorites();
}
function isFavoriteShopping(name) {
  const key = normalized(name);
  return state.favorites.shopping.some((saved) => normalized(saved) === key);
}
function isFavoriteIngredient(name) {
  const key = normalized(name);
  return state.favorites.ingredients.some((saved) => normalized(saved) === key);
}
function toggleFavoriteIngredient(name) {
  const key = normalized(name);
  if (!key) return;
  const list = state.favorites.ingredients;
  const index = list.findIndex((saved) => normalized(saved) === key);
  if (index >= 0) list.splice(index, 1);
  else list.push(name.trim());
  saveFavorites();
  renderInventory();
  renderShoppingList();
  renderFavorites();
  renderDashboard();
}
function favoriteCount() {
  const { recipes, shopping, ingredients } = state.favorites;
  return recipes.length + shopping.length + ingredients.length;
}
function toggleFavoriteRecipe(id) {
  const list = state.favorites.recipes;
  const index = list.indexOf(id);
  if (index >= 0) list.splice(index, 1);
  else list.push(id);
  saveFavorites();
  renderRecipes();
  renderFavorites();
  renderDashboard();
  syncFavoriteRecipeButtons(id);
}
function toggleFavoriteShopping(name) {
  const key = normalized(name);
  if (!key) return;
  const list = state.favorites.shopping;
  const index = list.findIndex((saved) => normalized(saved) === key);
  if (index >= 0) list.splice(index, 1);
  else list.push(name.trim());
  saveFavorites();
  renderShoppingList();
  renderFavorites();
  renderDashboard();
}
// The recipe detail dialog isn't rebuilt by renderRecipes()/renderFavorites(),
// so its own heart button (if open) needs its state nudged separately.
function syncFavoriteRecipeButtons(id) {
  const active = isFavoriteRecipe(id);
  document.querySelectorAll("[data-favorite-recipe]").forEach((button) => {
    if (button.dataset.favoriteRecipe !== id) return;
    button.classList.toggle("is-favorite", active);
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", active ? "Remove from favorites" : "Add to favorites");
    button.textContent = active ? "♥" : "♡";
  });
}
function favoriteRecipeButton(id, className = "recipe-favorite") {
  const active = isFavoriteRecipe(id);
  return `<button type="button" class="${className}${active ? " is-favorite" : ""}" data-favorite-recipe="${escapeHtml(id)}" aria-pressed="${active}" aria-label="${active ? "Remove from favorites" : "Add to favorites"}">${active ? "♥" : "♡"}</button>`;
}
function favoriteIngredientButton(name, className = "favorite-toggle") {
  const active = isFavoriteIngredient(name);
  return `<button type="button" class="${className}${active ? " is-favorite" : ""}" data-favorite-ingredient="${escapeHtml(name)}" aria-pressed="${active}" aria-label="${active ? `Remove ${escapeHtml(name)} from favorites` : `Add ${escapeHtml(name)} to favorites`}" title="${active ? "Remove from favorites" : "Add to favorites"}">${active ? "♥" : "♡"}</button>`;
}
function favoriteShoppingButton(name) {
  const active = isFavoriteShopping(name);
  return `<button type="button" class="favorite-toggle${active ? " is-favorite" : ""}" data-favorite-shopping="${escapeHtml(name)}" aria-pressed="${active}" aria-label="${active ? `Remove ${escapeHtml(name)} from favorites` : `Add ${escapeHtml(name)} to favorites`}">${active ? "♥" : "♡"}</button>`;
}
// A favorite shopping item, listed whether or not it's on the list right now,
// with one tap to put it (back) on the list.
function favoriteShoppingRowHtml(name) {
  const item = state.shoppingList.find((listItem) => normalized(listItem.name) === normalized(name));
  const onList = item && !item.checked;
  const status = !item ? "Not on your list" : item.checked ? "Checked off on your list" : "On your list";
  return `
    <li class="shopping-row favorite-ingredient-row${onList ? "" : " is-out"}">
      <span class="favorite-ingredient-emoji" aria-hidden="true">${emojiFor(name)}</span>
      <div class="shopping-row-body">
        <strong>${escapeHtml(name)}</strong>
        <span class="shopping-row-meta">${escapeHtml(status)}</span>
      </div>
      <button type="button" class="button secondary favorite-ingredient-shop" data-add-shopping-name="${escapeHtml(name)}" data-add-shopping-source="manual" ${onList ? "disabled" : ""}>${onList ? "✓ On list" : "＋ Shopping list"}</button>
      ${favoriteShoppingButton(name)}
    </li>`;
}
function findRecipeById(id) {
  return (
    state.recipes.find((recipe) => recipe.id === id) ||
    fallbackRecipes.find((recipe) => recipe.id === id) ||
    null
  );
}
// Adds an item unless something with the same name is already on the list.
// Returns whether it was actually added, so callers can report it accurately.
function addToShoppingList(name, note, source) {
  const key = normalized(name);
  if (!key) return false;
  if (state.shoppingList.some((item) => normalized(item.name) === key)) return false;
  state.shoppingList.push({
    id: `sl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    note: note || "",
    source,
    checked: false,
  });
  saveShoppingList();
  return true;
}
// Compares each planned meal's ingredients against what's in stock, and adds
// anything missing (or out of stock) to the shopping list.
function addMissingFromMealPlan() {
  const plannedIds = plannedRecipeIds();
  if (!plannedIds.length) {
    showToast("Plan a meal in the next 7 days to generate a shopping list.");
    return;
  }
  const inStock = availableNames();
  const missing = new Map();
  plannedIds.forEach((recipeId) => {
    const recipe = findRecipeById(recipeId);
    recipe?.ingredients.forEach((ingredient) => {
      const key = normalized(ingredient);
      if (!inStock.has(key) && !missing.has(key)) missing.set(key, ingredient);
    });
  });
  let added = 0;
  missing.forEach((name) => {
    if (addToShoppingList(name, "For your meal plan", "mealplan")) added += 1;
  });
  renderShoppingList();
  renderDashboard();
  showToast(
    added
      ? `Added ${added} ingredient${added === 1 ? "" : "s"} to your shopping list.`
      : "Your pantry already has everything for the next 7 days.",
  );
}
// Lets the recipe dialog slot the currently open recipe into a day. Shows
// what each day already holds so picking one makes it clear it'll be replaced.
// --- From the recipe dialog: choose a meal, then a day. ----------------------
let mealPickMeal = "dinner";
// "Add to meal plan" steps: pick a day → pick a meal → done.
let mealPickDay = null;
let mealPickDone = false;
function guessMeal(recipe) {
  const text = normalized(`${recipe.category} ${recipe.name}`);
  if (/\b(breakfast|brunch|omelet|omelette|pancakes?|toast|oats|oatmeal|granola|smoothie)\b/.test(text))
    return "breakfast";
  if (/\b(lunch|salad|sandwich|wrap|soup)\b/.test(text)) return "lunch";
  return "dinner";
}
function openMealPlanPicker() {
  const recipe = findRecipeById(openRecipeId);
  if (!recipe) return;
  mealPickMeal = guessMeal(recipe);
  mealPickDay = null;
  mealPickDone = false;
  $("#mealplan-pick-recipe").textContent = recipe.name;
  renderMealPlanPicker();
  $("#mealplan-pick-dialog").showModal();
}
function mealPickStep(number, text) {
  return `<p class="mealplan-pick-step"><span>${number}</span> ${text}</p>`;
}
function renderMealPlanPicker() {
  const body = $("#mealplan-pick-body");
  const actions = $("#mealplan-pick-actions");
  const recipe = findRecipeById(openRecipeId);
  const cancel = `<button type="submit" class="button secondary" value="cancel">Cancel</button>`;

  // Step 3: added.
  if (mealPickDone && recipe && mealPickDay) {
    const meal = mealPlanMeal(mealPickMeal);
    body.innerHTML = `<div class="mealplan-pick-done">
      <span class="mealplan-pick-done-icon" aria-hidden="true">✓</span>
      <h3>Added to your meal plan</h3>
      <p><strong>${escapeHtml(recipe.name)}</strong></p>
      <p>${escapeHtml(longDayLabel(mealPickDay))} · ${meal.icon} ${escapeHtml(meal.label)}</p>
    </div>`;
    actions.innerHTML = `<button type="submit" class="button secondary" value="done">Done</button>
      <button type="button" class="button primary" data-mealplan-pick-view>View meal plan</button>`;
    actions.querySelector("[data-mealplan-pick-view]").focus();
    return;
  }

  // Step 2: which meal on that day.
  if (mealPickDay) {
    body.innerHTML = `${mealPickStep(2, `Which meal on ${escapeHtml(longDayLabel(mealPickDay))}?`)}
      <div class="mealplan-meal-picker">
        ${mealPlanMeals
          .map((meal) => {
            const current = plannedRecipe(mealPickDay, meal.key);
            const status = current
              ? current.id === openRecipeId
                ? "Already planned"
                : `Replaces “${current.name}”`
              : "Open";
            return `<button type="button" class="mealplan-meal-pick${current ? " is-taken" : ""}${meal.key === mealPickMeal ? " is-suggested" : ""}" data-mealplan-pick-meal="${meal.key}">
              <span class="mealplan-meal-pick-icon" aria-hidden="true">${meal.icon}</span>
              <strong>${escapeHtml(meal.label)}</strong>
              <span>${escapeHtml(status)}</span>
              ${meal.key === mealPickMeal ? `<em>Suggested</em>` : ""}
            </button>`;
          })
          .join("")}
      </div>`;
    actions.innerHTML = `<button type="button" class="button secondary" data-mealplan-pick-back>‹ Back</button>${cancel}`;
    return;
  }

  // Step 1: which day.
  body.innerHTML = `${mealPickStep(1, "Pick a day")}
    <div class="mealplan-day-picker">
      ${upcomingDates(14)
        .map((iso) => {
          const planned = mealPlanMeals.filter((meal) => plannedRecipe(iso, meal.key));
          const hasThis = mealPlanMeals.some((meal) => state.mealPlan[iso]?.[meal.key] === openRecipeId);
          const status = hasThis
            ? "Already has this recipe"
            : planned.length === 3
              ? "All 3 meals planned"
              : planned.length
                ? `${planned.length} of 3 meals planned`
                : "Nothing planned";
          const label = relativeDayLabel(iso);
          return `<button type="button" class="mealplan-day-pick${planned.length === 3 ? " is-taken" : ""}" data-mealplan-day="${iso}">
            <strong>${escapeHtml(label)}${label === "Tomorrow" ? ` <small>${escapeHtml(dateFromISO(iso).toLocaleDateString("en-US", { weekday: "long" }))}</small>` : ""}</strong>
            <span class="mealplan-day-pick-meta">
              <span class="mealplan-day-pick-dots" aria-hidden="true">${mealPlanMeals
                .map((meal) => `<i class="mealplan-dot mealplan-dot--${meal.key}${plannedRecipe(iso, meal.key) ? " is-planned" : ""}"></i>`)
                .join("")}</span>
              <span>${escapeHtml(status)}</span>
              <span class="mealplan-day-pick-arrow" aria-hidden="true">›</span>
            </span>
          </button>`;
        })
        .join("")}
    </div>`;
  actions.innerHTML = cancel;
}
function assignMealPlanSlot(iso, mealKey, recipeId, { quiet = false } = {}) {
  const recipe = findRecipeById(recipeId);
  const meal = mealPlanMeal(mealKey);
  if (!recipe || !meal || !isISODate(iso)) return;
  state.mealPlan[iso] = { ...emptyMealDay(), ...state.mealPlan[iso], [mealKey]: recipeId };
  saveMealPlan();
  // Show the day that just changed.
  selectedMealDate = iso;
  renderMealPlan({ revealSelected: true });
  renderDashboard();
  if (!quiet)
    showToast(`${recipe.name} added to ${relativeDayLabel(iso)} · ${meal.label.toLowerCase()}.`);
}
function removeMealPlanSlot(iso, mealKey) {
  if (!state.mealPlan[iso]) return;
  state.mealPlan[iso][mealKey] = null;
  if (mealPlanMeals.every(({ key }) => !state.mealPlan[iso][key])) delete state.mealPlan[iso];
  saveMealPlan();
  renderMealPlan();
  renderDashboard();
}

// --- Plan a meal: choose day + meal, browse recipes, preview, then add. ------
// Opened from the "Plan a meal" button and from an empty slot (pre-filled).
let recipePickTarget = null; // { day: ISO date, meal }
let recipePreviewId = null; // recipe shown in the preview step, if any
function openRecipePicker(iso, mealKey) {
  if (!mealPlanMeal(mealKey) || !isISODate(iso)) return;
  recipePickTarget = { day: iso, meal: mealKey };
  recipePreviewId = null;
  recipePickMonth = iso.slice(0, 7);
  recipePickCalOpen = false;
  $("#recipe-pick-search").value = "";
  renderRecipePicker();
  $("#recipe-pick-dialog").showModal();
  $("#recipe-pick-search").focus();
}
function renderRecipePicker() {
  if (!recipePickTarget) return;
  const { day, meal } = recipePickTarget;
  const mealInfo = mealPlanMeal(meal);
  renderRecipePickCalendar();
  $("#recipe-pick-meals").innerHTML = mealPlanMeals
    .map(
      (item) =>
        `<button type="button" class="meal-tab${item.key === meal ? " is-active" : ""}" data-recipe-pick-meal="${item.key}" aria-pressed="${item.key === meal}"><span aria-hidden="true">${item.icon}</span> ${item.label}</button>`,
    )
    .join("");
  const current = plannedRecipe(day, meal);
  $("#recipe-pick-slot").innerHTML = current
    ? `<span class="recipe-pick-slot-taken">Currently “${escapeHtml(current.name)}” — adding will replace it.</span>`
    : ["Today", "Tomorrow"].includes(relativeDayLabel(day))
      ? `${relativeDayLabel(day)}'s ${mealInfo.label.toLowerCase()} is open.`
      : `${mealInfo.label} on ${escapeHtml(relativeDayLabel(day))} is open.`;

  const previewing = Boolean(recipePreviewId && findRecipeById(recipePreviewId));
  $("#recipe-pick-browse").hidden = previewing;
  $("#recipe-pick-preview").hidden = !previewing;
  const addLabel = `Add to ${mealInfo.label.toLowerCase()} · ${relativeDayLabel(day)}`;
  if (previewing) {
    $("#recipe-pick-title").textContent = "Check the recipe";
    $("#recipe-pick-preview").innerHTML = recipePreviewHtml(findRecipeById(recipePreviewId));
    $("#recipe-pick-actions").innerHTML = `
      <button type="button" class="button secondary" data-recipe-pick-back>‹ Back</button>
      <button type="button" class="button primary" data-recipe-pick-confirm>${escapeHtml(addLabel)}</button>`;
    return;
  }
  $("#recipe-pick-title").textContent = "Pick a recipe";
  $("#recipe-pick-actions").innerHTML =
    '<button type="submit" class="button secondary" value="cancel">Cancel</button>';
  renderRecipePickList();
}
// A small month calendar for choosing the day. Days from today through the
// planning range can be picked; a dot marks days whose chosen meal is taken.
let recipePickMonth = ""; // "YYYY-MM" currently shown
let recipePickCalOpen = false; // the calendar opens from the date button
function renderRecipePickCalendar() {
  const { day, meal } = recipePickTarget;
  const dateLabel = ["Today", "Tomorrow"].includes(relativeDayLabel(day))
    ? `${relativeDayLabel(day)} · ${dateFromISO(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`
    : longDayLabel(day);
  const toggle = `<button type="button" class="pick-cal-toggle${recipePickCalOpen ? " is-open" : ""}" data-recipe-pick-cal-toggle aria-expanded="${recipePickCalOpen}" aria-controls="recipe-pick-cal-panel">
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>
      <span class="pick-cal-toggle-label"><small>Day</small>${escapeHtml(dateLabel)}</span>
      <span class="pick-cal-toggle-hint">${recipePickCalOpen ? "Close" : "Change"}</span>
    </button>`;
  if (!recipePickCalOpen) {
    $("#recipe-pick-cal").innerHTML = toggle;
    return;
  }
  const first = todayISO();
  const last = addDaysISO(first, MEALPLAN_RANGE_DAYS - 1);
  const [year, month] = recipePickMonth.split("-").map(Number);
  const start = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const offset = (start.getDay() + 6) % 7; // Monday-first weeks
  const monthLabel = start.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const canPrev = `${recipePickMonth}-01` > first;
  const canNext = localISO(new Date(year, month, 1)) <= last;
  const cells = [];
  for (let i = 0; i < offset; i += 1) cells.push('<span class="pick-cal-blank"></span>');
  for (let date = 1; date <= daysInMonth; date += 1) {
    const iso = localISO(new Date(year, month - 1, date));
    const inRange = iso >= first && iso <= last;
    const taken = Boolean(state.mealPlan[iso]?.[meal]);
    const classes = [
      "pick-cal-day",
      iso === day ? "is-selected" : "",
      isTodayISO(iso) ? "is-today" : "",
      taken ? "is-taken" : "",
    ].filter(Boolean).join(" ");
    cells.push(
      `<button type="button" class="${classes}" data-recipe-pick-day="${iso}" ${inRange ? "" : "disabled"} aria-pressed="${iso === day}" aria-label="${escapeHtml(longDayLabel(iso))}${isTodayISO(iso) ? " (today)" : ""}${taken ? `, ${mealPlanMeal(meal).label.toLowerCase()} already planned` : ""}">${date}</button>`,
    );
  }
  $("#recipe-pick-cal").innerHTML = `${toggle}
    <div class="pick-cal-panel" id="recipe-pick-cal-panel">
    <div class="pick-cal-head">
      <button type="button" class="pick-cal-nav" data-recipe-pick-month="-1" aria-label="Previous month" ${canPrev ? "" : "disabled"}>‹</button>
      <strong>${escapeHtml(monthLabel)}</strong>
      <button type="button" class="pick-cal-nav" data-recipe-pick-month="1" aria-label="Next month" ${canNext ? "" : "disabled"}>›</button>
    </div>
    <div class="pick-cal-grid" role="group" aria-label="${escapeHtml(monthLabel)}">
      ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => `<span class="pick-cal-weekday" aria-hidden="true">${name.slice(0, 2)}</span>`).join("")}
      ${cells.join("")}
    </div>
    </div>`;
}
function renderRecipePickList() {
  const list = $("#recipe-pick-list");
  if (state.recipesStatus === "loading") {
    list.innerHTML = '<p class="recipe-pick-empty" role="status">Loading recipes…</p>';
    return;
  }
  const query = normalized($("#recipe-pick-search").value);
  // Recipes with any of your allergies never show here; recipes
  // that break a diet do, tagged. Favorites first, then ones suited to the meal.
  const entries = rankedRecipes()
    .filter((item) => !item.diet.hidden)
    .filter(({ recipe }) =>
      !query ||
      normalized(`${recipe.name} ${recipe.category} ${recipe.ingredients.join(" ")}`).includes(query),
    )
    .sort(
      (a, b) =>
        Number(isFavoriteRecipe(b.recipe.id)) - Number(isFavoriteRecipe(a.recipe.id)) ||
        Number(guessMeal(b.recipe) === recipePickTarget.meal) -
          Number(guessMeal(a.recipe) === recipePickTarget.meal),
    );
  list.innerHTML = entries.length
    ? entries
        .map(
          ({ recipe, missing, diet }) => `
        <li>
          <button type="button" class="recipe-pick-item" data-pick-recipe="${escapeHtml(recipe.id)}" aria-label="See ${escapeHtml(recipe.name)}">
            <span class="recipe-pick-photo" style="background-image:url('${escapeHtml(recipe.image || "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=200&q=70")}')"></span>
            <span class="recipe-pick-text">
              <strong>${isFavoriteRecipe(recipe.id) ? '<span class="recipe-pick-heart" aria-label="Favorite">♥</span> ' : ""}${escapeHtml(recipe.name)}</strong>
              <small>${recipeTimeLabel(recipe)} · ${escapeHtml(recipe.category || "Meal")} · ${recipe.ingredients.length === 0 ? "no ingredients listed" : missing ? `${missing} to get` : "ready to make"}</small>
              ${diet.flagged ? `<span class="diet-flags">${dietFlagsHtml(diet)}</span>` : ""}
            </span>
            <span class="recipe-pick-chevron" aria-hidden="true">›</span>
          </button>
        </li>`,
        )
        .join("")
    : `<p class="recipe-pick-empty">${query ? "No recipes match that search." : "No recipes fit your preferences yet."}</p>`;
}
// The box before each recipe ingredient: ticked when it's in your kitchen,
// empty when you still need to get it. Screen readers get the words instead.
function ingredientMark(have) {
  return `<span class="ing-mark${have ? " is-have" : ""}" aria-hidden="true">${have ? "✓" : ""}</span><span class="visually-hidden">${have ? "In your kitchen: " : "Need to get: "}</span>`;
}
// What's in a recipe, compactly: photo, facts, ingredients (with what's on
// hand ticked) and steps — enough to decide before adding it to the plan.
function recipePreviewHtml(recipe) {
  const pantry = availableNames();
  const { hits } = recipeMatch(recipe);
  const diet = checkRecipe(recipe, state.prefs);
  const facts = [
    recipeTimeLabel(recipe),
    recipe.servings ? `${recipe.servings} servings` : "",
    recipe.calories ? `${formatNumber(recipe.calories)} kcal / serving` : "",
    recipe.category || "",
  ].filter(Boolean);
  const ingredients = recipe.ingredients.length
    ? `<ul class="recipe-pick-ingredients">${recipe.ingredients
        .map((ingredient) => {
          const have = pantry.has(normalized(ingredient));
          return `<li class="${have ? "is-have" : ""}">${ingredientMark(have)}${escapeHtml(ingredient)}</li>`;
        })
        .join("")}</ul>`
    : '<p class="ingredient-empty">No ingredients are listed for this recipe.</p>';
  const steps = recipe.steps?.length
    ? `<ol class="recipe-pick-steps">${recipe.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>`
    : '<p class="ingredient-empty">No cooking steps are listed for this recipe.</p>';
  return `
    <div class="recipe-pick-hero" style="background-image:url('${escapeHtml(recipe.image || "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=900&q=80")}')" role="img" aria-label="${escapeHtml(recipe.name)}"></div>
    <div class="recipe-pick-preview-head">
      <h3>${escapeHtml(recipe.name)}</h3>
      ${favoriteRecipeButton(recipe.id, "recipe-favorite-detail")}
    </div>
    <p class="recipe-pick-facts">${facts.map(escapeHtml).join(" · ")}</p>
    ${recipe.description ? `<p class="recipe-pick-desc">${escapeHtml(recipe.description)}</p>` : ""}
    ${diet.flagged ? `<div class="diet-flags">${dietFlagsHtml(diet)}</div>` : ""}
    <h4>Ingredients <small>${recipe.ingredients.length ? `you have ${hits.length} of ${recipe.ingredients.length}` : ""}</small></h4>
    ${ingredients}
    <details class="recipe-pick-steps-wrap">
      <summary>Steps (${recipe.steps?.length || 0})</summary>
      ${steps}
    </details>`;
}
function preferenceCount() {
  return (
    state.prefs.diets.length +
    state.prefs.allergies.length +
    (state.prefs.customAllergies?.length ?? 0)
  );
}
// How to describe recipes hidden for allergens (built-in or typed in).
function blockedReason() {
  return "your allergens";
}
// The typed-in ("Something else?") allergies an ingredient name contains.
function customAllergiesIn(name) {
  return (state.prefs.customAllergies ?? []).filter((term) =>
    matchesCustomAllergy(term, name),
  );
}
function preferenceSummary() {
  const parts = [];
  if (state.prefs.diets.length)
    parts.push(state.prefs.diets.map(dietLabel).join(", "));
  const avoiding = [
    ...state.prefs.allergies.map((id) => allergenLabel(id).toLowerCase()),
    ...(state.prefs.customAllergies ?? []),
  ];
  if (avoiding.length) parts.push(`avoiding ${avoiding.join(", ")}`);
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function emojiFor(name) {
  return foodEmojis[name.toLowerCase()] || foodEmojis.default;
}
function normalized(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}
function inventoryCategory(item) {
  const explicit = inventoryCategories.find(
    (category) => normalized(category) === normalized(item.category),
  );
  if (explicit) return explicit;
  const name = normalized(typeof item === "string" ? item : item.name);
  if (/\b(chicken|beef|pork|turkey|bacon|sausage|fish|salmon|tuna|shrimp|meat|egg|eggs)\b/.test(name))
    return "Meats & Protein";
  if (/\b(spinach|lettuce|kale|arugula|chard|collard|greens)\b/.test(name))
    return "Greens";
  if (/\b(pasta|rice|quinoa|oats|bread|flour|barley|couscous|grain|cereal)\b/.test(name))
    return "Grains";
  if (/\b(cheese|milk|yogurt|butter|cream|dairy)\b/.test(name))
    return "Dairy";
  if (/\b(salt|black pepper|white pepper|peppercorn|spice|seasoning|garlic|basil|oregano|paprika|cumin|thyme|rosemary|cilantro|parsley|chili|oil|vinegar|sauce)\b/.test(name))
    return "Seasonings";
  if (/\b(avocado|tomato|tomatoes|lemon|lime|onion|potato|carrot|apple|banana|pepper|peppers|broccoli|cucumber|fruit|vegetable)\b/.test(name))
    return "Produce";
  return "Other";
}
function availableNames() {
  return new Set(
    state.inventory
      .filter((item) => Number(item.quantity) > 0)
      .map((item) => normalized(item.name)),
  );
}
function recipeMatch(recipe) {
  const have = availableNames();
  const hits = recipe.ingredients.filter((ingredient) =>
    have.has(normalized(ingredient)),
  );
  return {
    hits,
    missing: recipe.ingredients.length - hits.length,
    percent: recipe.ingredients.length
      ? Math.round((hits.length / recipe.ingredients.length) * 100)
      : 0,
  };
}
function recipeTimeLabel(recipe, unit = "min") {
  return recipe.time === null ? "Time not listed" : `${recipe.time} ${unit}`;
}
function recipeMetricLabel(value, label, unit) {
  return value === null || value === undefined
    ? `${label} not listed`
    : `${formatNumber(value)} ${unit}`;
}
// Every recipe, with its pantry match and dietary check. Recipes that fit the
// user's preferences come first, then diet conflicts, then allergen hits.
// Within each group, recipes that use up food expiring in the next 3 days
// come first (soonest first) if you have at least half their ingredients,
// then the best pantry match.
function rankedRecipes() {
  return [...state.recipes]
    .map((recipe) => {
      const match = recipeMatch(recipe);
      return {
        recipe,
        ...match,
        expiring: expiringItemsUsed(match.hits, state.inventory),
        diet: checkRecipe(recipe, state.prefs),
      };
    })
    .sort(
      (a, b) =>
        Number(a.diet.hidden) - Number(b.diet.hidden) ||
        Number(a.diet.flagged) - Number(b.diet.flagged) ||
        compareExpiringUse(promotedExpiring(a), promotedExpiring(b)) ||
        b.percent - a.percent ||
        a.missing - b.missing ||
        compareRecipeTime(a.recipe.time, b.recipe.time),
    );
}
function compareRecipeTime(left, right) {
  if (left === null) return right === null ? 0 : 1;
  if (right === null) return -1;
  return left - right;
}
// Recipes that are safe for the user's allergies.
function allowedRecipes() {
  return rankedRecipes().filter((item) => !item.diet.hidden);
}
function dietFlagsHtml(diet) {
  return [
    ...diet.allergens.map(
      (id) =>
        `<span class="diet-flag diet-flag--allergen">⚠ Contains ${escapeHtml(allergenLabel(id).toLowerCase())}</span>`,
    ),
    ...diet.dietConflicts.map(
      (id) =>
        `<span class="diet-flag diet-flag--diet">Not ${escapeHtml(dietLabel(id).toLowerCase())}</span>`,
    ),
  ].join("");
}

function render() {
  renderMyRecipes();
  renderDashboard();
  renderProfile();
  renderInventory();
  renderRecipes();
  renderAIRecipeSuggestions();
  renderPreferences();
  renderShoppingList();
  renderMealPlan();
  renderFavorites();
}
function shoppingRemainingCount() {
  return state.shoppingList.filter((item) => !item.checked).length;
}
function plannedMealCount() {
  return plannedRecipeIds().length;
}
function renderDashboard() {
  $("#inventory-badge").textContent = `${state.inventory.length} Items`;
  $("#shopping-badge").textContent = `${shoppingRemainingCount()} to buy`;
  $("#mealplan-badge").textContent = `${plannedMealCount()} Planned`;
  // The dashboard cards keep the words; the sidebar pills show a bare number.
  // Every action that changes these counts already re-renders the dashboard,
  // so updating the pills' source elements here keeps both in sync at once.
  $("#nav-count").textContent = state.inventory.length;
  $("#shopping-nav-count").textContent = shoppingRemainingCount();
  $("#mealplan-nav-count").textContent = plannedMealCount();
  $("#favorites-badge").textContent = `${favoriteCount()} Saved`;
  renderExpiryCard();
  $("#recipe-badge").textContent =
    `${rankedRecipes().filter((item) => item.diet.fits && item.hits.length > 0).length} Available`;
  const count = preferenceCount();
  const prefsBadge = $("#prefs-badge");
  prefsBadge.textContent = `${count} Active`;
  prefsBadge.classList.toggle("hidden", count === 0);
  renderHeroCarousel();
}

function renderProfile() {
  const initials = (name) =>
    name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";

  $("#profile-name").value = state.profile.name;
  $("#profile-role").value = state.profile.role;

  $("#sidebar-profile-name").textContent = state.profile.name;
  $("#sidebar-profile-role").textContent = state.profile.role;
  $("#sidebar-avatar").textContent = initials(state.profile.name);

  $("#topbar-avatar").textContent = initials(state.profile.name);
  $("#topbar-avatar").setAttribute("aria-label", `${state.profile.name} profile`);
  $("#account-list").innerHTML = state.accounts
  .map(
    (a) =>
      `<li style="display:flex;align-items:center;justify-content:space-between;"><span>${a.name}${a.id === state.activeAccountId ? " (you)" : ""}</span>${a.id === state.activeAccountId ? "" : `<button type="button" class="button secondary" data-switch-account="${a.id}">Switch</button>`}</li>`,
  )
  .join("");
}

function renderHeroCarousel() {
  // Never suggest a recipe with the user's allergens; prefer ones that also
  // fit their diet.
  const ranked = allowedRecipes();
  const suggested =
    ranked.find((item) => item.hits.length > 0 && !item.diet.flagged) ||
    ranked.find((item) => item.hits.length > 0) ||
    ranked[0];
  const image =
    suggested?.recipe.image ||
    "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=1000&q=85";
  // The next planned meal, starting from today and wrapping round the week.
  const nextPlanned = upcomingDates(MEALPLAN_RANGE_DAYS)
    .flatMap((iso) =>
      mealPlanMeals.map((meal) => ({ iso, meal, recipe: plannedRecipe(iso, meal.key) })),
    )
    .find((entry) => entry.recipe);
  const planSlide = nextPlanned
    ? `
      <article class="featured-recipe">
        <div class="featured-photo" role="img" aria-label="${escapeHtml(nextPlanned.recipe.name)}" style="background-image:url('${escapeHtml(nextPlanned.recipe.image || image)}')"></div>
        <div class="featured-copy">
          <div class="featured-kickers"><span class="pantry-match">UP NEXT</span><span>${escapeHtml(relativeDayLabel(nextPlanned.iso))} · ${nextPlanned.meal.label}</span></div>
          <h2>${escapeHtml(nextPlanned.recipe.name)}</h2>
          <p class="featured-ingredients">${plannedMealCount()} meal${plannedMealCount() === 1 ? "" : "s"} planned in the next 7 days.</p>
          <button class="button cook-button" data-go="mealplan">See your meal plan ↗</button>
        </div>
      </article>
    `
    : `
      <article class="featured-recipe">
        <div class="featured-photo" role="img" aria-label="Meal planning" style="background-image:url('${escapeHtml(image)}')"></div>
        <div class="featured-copy">
          <div class="featured-kickers"><span class="pantry-match">YOUR PLANNED</span><span>Meal planning</span></div>
          <h2>No meals planned yet</h2>
          <p class="featured-ingredients">Plan breakfast, lunch and dinner for the week and keep your household on the same page.</p>
          <button class="button cook-button" data-go="mealplan">Plan your first meal ↗</button>
        </div>
      </article>
    `;
  const slides = [
    planSlide,
    state.recipesStatus === "loading"
      ? `<article class="featured-recipe"><div class="featured-empty" role="status">Loading recipe ideas…</div></article>`
      : state.recipesStatus === "error"
        ? `<article class="featured-recipe"><div class="featured-empty" role="alert"><span>Could not load recipe ideas: ${escapeHtml(state.recipesError)}</span><button type="button" class="text-button" data-retry-recipes>Try again</button></div></article>`
        : suggested
      ? `
        <article class="featured-recipe featured-recipe--suggested">
          <div class="featured-photo" role="img" aria-label="${escapeHtml(suggested.recipe.name)}" style="background-image:url('${escapeHtml(image)}')"></div>
          <div class="featured-copy">
            <div class="featured-kickers"><span class="pantry-match">${suggested.recipe.ingredients.length ? `${suggested.percent}% PANTRY MATCH` : "NO INGREDIENT LIST"}</span><span>A suggestion</span>${suggested.expiring.length ? `<span class="recipe-expiring">⏳ ${escapeHtml(expiringUseLabel(suggested.expiring))}</span>` : ""}${dietFlagsHtml(suggested.diet)}</div>
            <h2>${escapeHtml(suggested.recipe.name)}</h2>
            <p class="ingredient-caption">KEY INGREDIENTS FROM YOUR PANTRY:</p>
            <p class="featured-ingredients">${suggested.recipe.ingredients.length ? suggested.recipe.ingredients.map(escapeHtml).join(", ") : "No ingredients are listed for this recipe."}</p>
            <div class="featured-meta"><span>◷ &nbsp;${recipeTimeLabel(suggested.recipe, "mins")}</span><span>♧ &nbsp;${recipeMetricLabel(suggested.recipe.servings, "Servings", "portions")}</span><span>♨ &nbsp;${recipeMetricLabel(suggested.recipe.calories, "Calories", "kcal")}</span></div>
            <button class="button cook-button cook-button--compact" data-recipe="${escapeHtml(suggested.recipe.id)}">Let's Cook ↗</button>
          </div>
        </article>
      `
      : `<article class="featured-recipe"><div class="featured-empty">${
          state.recipes.length
            ? "No recipes fit your allergies yet. Check back as more recipes are added."
          : state.recipesStatus === "ready"
            ? "No recipes are available yet."
            : "Add ingredients to see a recipe suggestion."
        }</div></article>`,
    `
      <article class="featured-recipe future-slide">
        <div class="featured-photo" role="img" aria-label="Recipe ideas" style="background-image:url('${escapeHtml(image)}')"></div>
        <div class="featured-copy">
          <div class="featured-kickers"><span class="pantry-match">MORE TO COME</span><span>CookItUp inspiration</span></div>
          <h2>Your next idea is on its way.</h2>
          <p class="featured-ingredients">This space is ready for another kind of cooking inspiration.</p>
          <button class="button cook-button" data-go="recipes">Browse recipes ↗</button>
        </div>
      </article>
    `,
  ];
  const track = $("#featured-track");
  track.innerHTML = slides
    .map((slide) => `<div class="hero-slide">${slide}</div>`)
    .join("");
  $("#featured-dots").innerHTML = slides
    .map(
      (_, index) =>
        `<button type="button" class="carousel-dot${index === state.heroSlide ? " selected" : ""}" data-slide="${index}" aria-label="Show highlight ${index + 1}" aria-current="${index === state.heroSlide ? "true" : "false"}"><span class="carousel-dot-fill" aria-hidden="true"></span></button>`,
    )
    .join("");
  track.scrollLeft = track.clientWidth * state.heroSlide;
  syncHeroControls();
  resetHeroAutoplayProgress();
}
function selectHeroSlide(index, { resetProgress = true, userInitiated = false } = {}) {
  const track = $("#featured-track");
  if (!track) return;
  state.heroSlide = Math.max(0, Math.min(2, index));
  heroScrollTarget = state.heroSlide;
  track.scrollTo({
    left: track.clientWidth * state.heroSlide,
    behavior: "smooth",
  });
  syncHeroControls();
  if (userInitiated) {
    heroResumeAt = Date.now() + 20000;
    resetHeroAutoplayProgress();
  } else if (resetProgress) {
    resetHeroAutoplayProgress();
  }
}
// While a control-triggered smooth scroll is running, ignore the in-between
// scroll positions so the selection doesn't flicker back.
let heroScrollTarget = null;
const HERO_SLIDE_COUNT = 3;
const HERO_AUTOPLAY_SECONDS = 7;
let heroElapsedSeconds = 0;
let heroResumeAt = 0;
let heroAutoplayTimer = null;
function updateHeroProgress(reset = false) {
  const fills = [...document.querySelectorAll(".carousel-dot-fill")];
  if (!fills.length) return;
  const percent = (heroElapsedSeconds / HERO_AUTOPLAY_SECONDS) * 100;
  if (reset) {
    fills.forEach((fill) => {
      fill.style.transition = "none";
      fill.style.width = "0%";
    });
    fills[state.heroSlide]?.getBoundingClientRect();
    fills.forEach((fill) => { fill.style.transition = ""; });
  } else {
    fills.forEach((fill, index) => {
      fill.style.width = index === state.heroSlide ? `${percent}%` : "0%";
    });
  }
}
function resetHeroAutoplayProgress() {
  heroElapsedSeconds = 0;
  updateHeroProgress(true);
}
function startHeroAutoplay() {
  if (heroAutoplayTimer) clearInterval(heroAutoplayTimer);
  heroAutoplayTimer = setInterval(() => {
    if (
      Date.now() < heroResumeAt ||
      document.hidden ||
      state.page !== "dashboard" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) return;
    heroElapsedSeconds += 1;
    updateHeroProgress();
    if (heroElapsedSeconds >= HERO_AUTOPLAY_SECONDS) {
      selectHeroSlide((state.heroSlide + 1) % HERO_SLIDE_COUNT, { resetProgress: false });
      resetHeroAutoplayProgress();
    }
  }, 1000);
}
function updateHeroDots() {
  const track = $("#featured-track");
  if (track?.clientWidth) {
    const visible = Math.round(track.scrollLeft / track.clientWidth);
    if (heroScrollTarget !== null && visible !== heroScrollTarget) return;
    heroScrollTarget = null;
    const changed = visible !== state.heroSlide;
    state.heroSlide = visible;
    if (changed) {
      heroResumeAt = Date.now() + 20000;
      resetHeroAutoplayProgress();
    }
  }
  syncHeroControls();
}
function syncHeroControls() {
  const slideLabels = ["Your planned", "A suggestion", "More to come"];
  document.querySelectorAll(".carousel-dot").forEach((dot, index) => {
    const selected = index === state.heroSlide;
    dot.classList.toggle("selected", selected);
    dot.setAttribute("aria-current", selected ? "true" : "false");
    // Roving tabindex: Tab lands on the current dot; arrow keys move between.
    dot.tabIndex = selected ? 0 : -1;
  });
  // Off-screen slides are inert so Tab can't land on their hidden buttons.
  document.querySelectorAll(".hero-slide").forEach((slide, index) => {
    slide.inert = index !== state.heroSlide;
  });
  $("#featured-status").textContent =
    `${slideLabels[state.heroSlide]} · ${state.heroSlide + 1} of ${slideLabels.length}`;
}

// Compact version for the inventory cards: only "soon" and "expired" show a
// badge, so a fresh (the common case) item stays a single quiet line.
function expiryBadgeCompact(item) {
  if (!item.expiryDate) return "";
  const status = expiryStatus(daysUntil(item.expiryDate));
  if (status !== "soon" && status !== "expired") return "";
  return `<span class="expiry-badge expiry-badge--${status}">${expiryLabel(daysUntil(item.expiryDate))}</span>`;
}
// Splits "2 piece" into a bigger number and a smaller unit word.
function splitQty(quantity, unit) {
  const num = formatNumber(quantity);
  return unit ? `${num}<small>${escapeHtml(unit)}</small>` : num;
}

// Items in stock that have expired or expire within 3 days.
function expiryAlerts() {
  const counts = { expired: 0, soon: 0 };
  for (const item of state.inventory) {
    if (!item.expiryDate || Number(item.quantity) <= 0) continue;
    const status = expiryStatus(daysUntil(item.expiryDate));
    if (status in counts) counts[status] += 1;
  }
  return counts;
}
function renderExpiryCard() {
  const { expired, soon } = expiryAlerts();
  const total = expired + soon;
  const plural = (n) => `${n} item${n === 1 ? "" : "s"}`;
  $("#expiry-alert-badge").textContent = total
    ? `${total} Alert${total === 1 ? "" : "s"}`
    : "All fresh";
  const parts = [];
  if (expired) parts.push(`${plural(expired)} expired`);
  if (soon) parts.push(`${plural(soon)} expiring within 3 days`);
  $("#expiry-summary").textContent = total
    ? `${parts.join(", ")}. Use them first or clear them out.`
    : "Nothing is expiring soon. Add expiry dates to keep track.";
  // Borrow the same expired/soon/fresh colors used on inventory badges, so
  // this card's urgency is visible before you even read the text.
  $("#expiry-card").classList.toggle("is-expired", expired > 0);
  $("#expiry-card").classList.toggle("is-soon", expired === 0 && soon > 0);
}


function renderInventory() {
  // The grid is about to be rebuilt, so any row a swipe gesture still
  // references is going away — forget it rather than hold a detached node.
  openSwipeRow = null;
  swipeRow = null;
  syncInventoryControls();
  const grid = $("#inventory-grid");
  if (state.inventoryStatus === "loading") {
    grid.innerHTML = '<p class="inventory-state" role="status">Loading inventory…</p>';
    $("#inventory-footer").textContent = "";
    return;
  }
  if (state.inventoryStatus === "error") {
    grid.innerHTML = `<div class="inventory-state inventory-state--error" role="alert"><strong>Could not load inventory.</strong><p>${escapeHtml(inventoryStore.state.error)}</p><button type="button" class="button secondary" data-retry-inventory>Try again</button></div>`;
    $("#inventory-footer").textContent = "";
    return;
  }
  const search = normalized(state.search);
  const items = state.inventory
    .filter((item) =>
      normalized(`${item.name} ${inventoryCategory(item)}`).includes(search),
    )
    .sort((a, b) => {
      if (state.sort === "expiry") {
        return compareExpiry(a.expiryDate, b.expiryDate) || a.name.localeCompare(b.name);
      }
      if (state.sort === "calories") {
        if (a.calories === null || a.calories === undefined) return 1;
        if (b.calories === null || b.calories === undefined) return -1;
        return Number(a.calories) - Number(b.calories);
      }
      return state.sort === "name-desc"
        ? b.name.localeCompare(a.name)
        : a.name.localeCompare(b.name);
    });
  // Cards stay in a fixed fridge/freezer/pantry/other order — sorting only
  // reorders the ingredients inside each card, not the cards themselves.
  const groups = storageLocations.map((location) => ({
    location,
    items: items.filter((item) => storageLocation(item) === location.id),
  }));
  grid.innerHTML = state.inventory.length === 0 && !search
    ? '<div class="inventory-state"><strong>Your inventory is empty.</strong><p>Add an ingredient to get started.</p></div>'
    : groups
    .map(({ location, items: locationItems }) => {
      const rows = locationItems
        .map(
          (item) =>
            `<div class="storage-row" data-food-id="${escapeHtml(item.id)}">
              <div class="storage-row-swipe-actions" aria-hidden="true">
                <button type="button" class="storage-swipe-edit" data-edit="${escapeHtml(item.id)}">Edit</button>
                <button type="button" class="storage-swipe-delete" data-remove="${escapeHtml(item.id)}">Delete</button>
              </div>
              <div class="storage-row-content">
                <button type="button" class="storage-row-name" data-edit="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}">
                  <span class="storage-row-emoji">${emojiFor(item.name)}</span>
                  <span>${escapeHtml(item.name)}</span>
                  ${customAllergiesIn(item.name).length ? `<span class="avoid-tag" title="Matches one of your allergies" aria-label="Matches one of your allergies">⚠</span>` : ""}
                </button>
                <div class="storage-row-expiry">${expiryBadgeCompact(item)}</div>
                <div class="storage-row-end">
                  <div class="storage-row-qty">${splitQty(item.quantity, item.unit)}</div>
                  ${favoriteIngredientButton(item.name, "favorite-toggle favorite-toggle--row")}
                  <div class="storage-row-actions">
                    <button class="add-shopping-item" data-add-shopping="${escapeHtml(item.id)}" aria-label="Add ${escapeHtml(item.name)} to shopping list" title="Add to shopping list">+</button>
                    <button class="edit-item" data-edit="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}">✎</button>
                    <button class="delete-item" data-remove="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.name)}">×</button>
                  </div>
                </div>
              </div>
            </div>`,
        )
        .join("");
      const empty = locationItems.length
        ? ""
        : `<p class="storage-card-empty">${search ? "No matches" : "No items yet"}</p>`;
      return `<section class="storage-card storage-card--${location.id}">
        <div class="storage-card-bar"></div>
        <div class="storage-card-header">
          <div class="storage-card-title">
            <span class="storage-card-icon">${storageIcons[location.icon]}</span>
            <h2>${escapeHtml(location.label)}</h2>
          </div>
          <span class="storage-card-count">${locationItems.length} items</span>
        </div>
        <div class="storage-card-items">${rows}${empty}</div>
        <button type="button" class="storage-card-add" data-add-storage="${location.id}">+ Add ingredient</button>
      </section>`;
    })
    .join("");
  $("#inventory-footer").textContent =
    `Showing ${items.length} of ${state.inventory.length} ingredients`;
  $("#inventory-storage-note").textContent = getDataMode() === "api"
    ? "Inventory records are stored by the server. Food type, storage location, and expiry date are saved in this browser. JSON import is available in mock mode."
    : "Changes save in this browser, and you can import or export your pantry as JSON.";
}
function syncInventoryControls() {
  const locked = state.inventoryStatus !== "ready" || inventoryStore.state.pending;
  $("#open-add").disabled = locked;
  $("#ingredient-submit").disabled = locked;
  $("#ingredient-submit").textContent = inventoryStore.state.pending
    ? "Saving…"
    : editingItemId
      ? "Save changes"
      : "Add ingredient";
  document.querySelectorAll("[data-add-storage], [data-edit], [data-remove]").forEach((button) => {
    button.disabled = locked;
  });
  document.querySelectorAll("#ingredient-form input, #ingredient-form select, #close-dialog, #cancel-dialog").forEach((control) => {
    control.disabled = inventoryStore.state.pending;
  });
  $("#import-json").disabled = locked || getDataMode() === "api";
}
// Shared shopping-row markup for the Shopping List groups and the Favorites page.
function shoppingRowHtml(item) {
  return `
    <li class="shopping-row${item.checked ? " is-checked" : ""}">
      <label class="shopping-check"
        ><input type="checkbox" data-shopping-check="${escapeHtml(item.id)}" ${item.checked ? "checked" : ""} /><span aria-hidden="true"></span
      ></label>
      <div class="shopping-row-body">
        <strong>${escapeHtml(item.name)}</strong>
        ${item.note ? `<span class="shopping-row-meta">${escapeHtml(item.note)}</span>` : ""}
      </div>
      ${favoriteShoppingButton(item.name)}
    </li>`;
}
function renderShoppingList() {
  const remaining = shoppingRemainingCount();
  $("#shopping-remaining").textContent = remaining;
  const empty = '<li class="shopping-empty">Nothing here right now.</li>';
  // Seasonings get their own group regardless of where they came from — they're
  // bought rarely, so mixing them into "running low" or "added by you" buries them.
  const isSeasoning = (item) => inventoryCategory(item.name) === "Seasonings";
  const seasonings = state.shoppingList.filter(isSeasoning);
  const auto = state.shoppingList.filter((item) => item.source !== "manual" && !isSeasoning(item));
  const manual = state.shoppingList.filter((item) => item.source === "manual" && !isSeasoning(item));
  $("#shopping-list-auto").innerHTML = auto.length ? auto.map(shoppingRowHtml).join("") : empty;
  $("#shopping-list-seasonings").innerHTML = seasonings.length ? seasonings.map(shoppingRowHtml).join("") : empty;
  $("#shopping-list-manual").innerHTML = manual.length ? manual.map(shoppingRowHtml).join("") : empty;
  renderShoppingFavorites();
}
// The collapsible "Your favorites" section under the shopping list: favorite
// ingredients (one tap to put them on the list) and favorite list items.
function renderShoppingFavorites() {
  // An item favorited both ways is listed once, as an ingredient.
  const ingredientKeys = new Set(state.favorites.ingredients.map(normalized));
  const rows = [
    ...state.favorites.ingredients.map(favoriteIngredientRowHtml),
    ...state.favorites.shopping
      .filter((name) => !ingredientKeys.has(normalized(name)))
      .map(favoriteShoppingRowHtml),
  ];
  $("#shopping-favorites-count").textContent = rows.length;
  $("#shopping-favorite-list").innerHTML = rows.length
    ? rows.join("")
    : '<li class="shopping-empty">No favorites yet. Tap the ♡ next to an ingredient in your inventory, or an item on this list.</li>';
}
// The day whose meals are shown under the calendar strip.
let selectedMealDate = todayISO();
function renderMealPlan({ revealSelected = false } = {}) {
  const dates = upcomingDates(MEALPLAN_RANGE_DAYS);
  if (!dates.includes(selectedMealDate)) selectedMealDate = dates[0];
  const planned = plannedMealCount();
  $("#mealplan-summary").textContent = planned
    ? `${planned} meal${planned === 1 ? "" : "s"} planned in the next 7 days.`
    : "Nothing planned for the next 7 days yet.";

  // Calendar strip: one cell per day, with a dot per planned meal.
  const strip = $("#mealplan-strip");
  const scroll = strip.scrollLeft;
  strip.innerHTML = dates
    .map((iso) => {
      const date = dateFromISO(iso);
      const count = mealPlanMeals.filter(({ key }) => state.mealPlan[iso]?.[key]).length;
      const selected = iso === selectedMealDate;
      const startsMonth = date.getDate() === 1 && iso !== dates[0];
      const dots = mealPlanMeals
        .map(
          ({ key, label }) =>
            `<span class="mealplan-dot mealplan-dot--${key}${state.mealPlan[iso]?.[key] ? " is-planned" : ""}" title="${label}"></span>`,
        )
        .join("");
      return `<button type="button" class="mealplan-date${selected ? " is-selected" : ""}${isTodayISO(iso) ? " is-today" : ""}${startsMonth ? " starts-month" : ""}" data-meal-date="${iso}" aria-pressed="${selected}" aria-label="${escapeHtml(longDayLabel(iso))}${isTodayISO(iso) ? " (today)" : ""}: ${count ? `${count} of 3 meals planned` : "nothing planned"}">
        <span class="mealplan-date-weekday">${isTodayISO(iso) ? "Today" : date.toLocaleDateString("en-US", { weekday: "short" })}</span>
        <span class="mealplan-date-num">${date.getDate()}</span>
        <span class="mealplan-date-dots" aria-hidden="true">${dots}</span>
      </button>`;
    })
    .join("");
  strip.scrollLeft = scroll;
  if (revealSelected) {
    strip.querySelector(".mealplan-date.is-selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  updateMealPlanMonth();

  // The selected day: breakfast, lunch and dinner.
  const iso = selectedMealDate;
  const dayCount = mealPlanMeals.filter(({ key }) => state.mealPlan[iso]?.[key]).length;
  const slots = mealPlanMeals
    .map((meal) => {
      const recipe = plannedRecipe(iso, meal.key);
      const label = `<p class="mealplan-meal-label"><span aria-hidden="true">${meal.icon}</span> ${meal.label}</p>`;
      if (!recipe) {
        return `<div class="mealplan-meal">
          ${label}
          <button class="mealplan-slot mealplan-slot--empty" type="button" data-mealplan-add="${iso}:${meal.key}" aria-label="Add ${meal.label.toLowerCase()} for ${escapeHtml(longDayLabel(iso))}">
            ＋ Add ${meal.label.toLowerCase()}
          </button>
        </div>`;
      }
      return `<div class="mealplan-meal">
        ${label}
        <div class="mealplan-slot is-filled">
          <button type="button" class="mealplan-slot-open" data-recipe="${escapeHtml(recipe.id)}" aria-label="Open ${escapeHtml(recipe.name)}">
            <span class="mealplan-slot-photo" style="background-image:url('${escapeHtml(recipe.image || "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=300&q=80")}')"></span>
            <span class="mealplan-slot-text">
              <strong>${escapeHtml(recipe.name)}</strong>
              <small>${recipeTimeLabel(recipe)} · ${escapeHtml(recipe.category || "Meal")}</small>
            </span>
          </button>
          <button
            type="button"
            class="mealplan-slot-remove"
            data-mealplan-remove="${iso}:${meal.key}"
            aria-label="Remove ${escapeHtml(recipe.name)} from ${escapeHtml(longDayLabel(iso))} ${meal.label.toLowerCase()}"
          >×</button>
        </div>
      </div>`;
    })
    .join("");
  $("#mealplan-detail").innerHTML = `
    <div class="mealplan-detail-head">
      <h2>${escapeHtml(longDayLabel(iso))}${isTodayISO(iso) ? ' <em class="today-pill">Today</em>' : ""}</h2>
      <span class="mealplan-detail-count">${dayCount} of 3 meals planned</span>
    </div>
    <div class="mealplan-meals">${slots}</div>`;
}
// The month label follows whichever day is at the left edge of the strip.
function updateMealPlanMonth() {
  const strip = $("#mealplan-strip");
  const cells = [...strip.querySelectorAll("[data-meal-date]")];
  const first =
    cells.find((cell) => cell.offsetLeft + cell.offsetWidth / 2 >= strip.scrollLeft) || cells[0];
  if (!first) return;
  $("#mealplan-month").textContent = dateFromISO(first.dataset.mealDate).toLocaleDateString(
    "en-US",
    { month: "long", year: "numeric" },
  );
  $("#mealplan-prev").disabled = strip.scrollLeft <= 2;
  $("#mealplan-next").disabled =
    strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
}
// One favorite ingredient: whether it's in stock right now, plus a one-tap
// way to put it on the shopping list.
function favoriteIngredientRowHtml(name) {
  const key = normalized(name);
  const stocked = state.inventory.filter(
    (item) => normalized(item.name) === key && Number(item.quantity) > 0,
  );
  const onList = state.shoppingList.some((item) => normalized(item.name) === key);
  const status = stocked.length
    ? `In stock · ${stocked.map((item) => `${formatNumber(item.quantity)}${item.unit ? ` ${item.unit}` : ""}`).join(", ")}`
    : "Not in your kitchen right now";
  return `
    <li class="shopping-row favorite-ingredient-row${stocked.length ? "" : " is-out"}">
      <span class="favorite-ingredient-emoji" aria-hidden="true">${emojiFor(name)}</span>
      <div class="shopping-row-body">
        <strong>${escapeHtml(name)}</strong>
        <span class="shopping-row-meta">${escapeHtml(status)}</span>
      </div>
      <button type="button" class="button secondary favorite-ingredient-shop" data-add-shopping-name="${escapeHtml(name)}" ${onList ? "disabled" : ""}>${onList ? "✓ On list" : "＋ Shopping list"}</button>
      ${favoriteIngredientButton(name)}
    </li>`;
}
// Pulls together whatever recipes and shopping items have been starred, so
// they're all visible in one place instead of spread across their own pages.
function renderFavorites() {
  const recipeGrid = $("#favorite-recipe-grid");
  if (recipeGrid) {
    const entries = state.favorites.recipes
      .map(findRecipeById)
      .filter(Boolean)
      .map((recipe) => {
        const match = recipeMatch(recipe);
        return {
          recipe,
          ...match,
          expiring: expiringItemsUsed(match.hits, state.inventory),
          diet: checkRecipe(recipe, state.prefs),
        };
      });
    recipeGrid.innerHTML = entries.length
      ? entries.map(recipeCardHtml).join("")
      : '<div class="recipe-state"><strong>No favorite recipes yet.</strong><p>Tap the ♡ on any recipe to save it here.</p></div>';
  }
  const ingredientList = $("#favorite-ingredient-list");
  if (ingredientList) {
    ingredientList.innerHTML = state.favorites.ingredients.length
      ? state.favorites.ingredients.map(favoriteIngredientRowHtml).join("")
      : '<li class="shopping-empty">No favorite ingredients yet. Tap the ♡ next to anything in your inventory.</li>';
  }
  const shoppingList = $("#favorite-shopping-list");
  if (shoppingList) {
    shoppingList.innerHTML = state.favorites.shopping.length
      ? state.favorites.shopping.map(favoriteShoppingRowHtml).join("")
      : '<li class="shopping-empty">No favorite shopping items yet.</li>';
  }
}
function renderRecipes() {
  if (state.recipesStatus === "loading") {
    $("#match-caption").textContent = "Loading recipes…";
    $("#recipe-pref-notice").classList.add("hidden");
    $("#recipe-grid").innerHTML = '<div class="recipe-state" role="status">Loading recipes…</div>';
    $("#refresh-recipes").disabled = true;
    return;
  }
  $("#refresh-recipes").disabled = false;
  if (state.recipesStatus === "error") {
    $("#match-caption").textContent = "Recipes unavailable";
    $("#recipe-pref-notice").classList.add("hidden");
    $("#recipe-grid").innerHTML = `<div class="recipe-state recipe-state--error" role="alert"><strong>Could not load recipes.</strong><p>${escapeHtml(state.recipesError)}</p><button type="button" class="button secondary" data-retry-recipes>Try again</button></div>`;
    return;
  }
  const categorySelect = $("#recipe-category");
  const selectedCategory = categorySelect.value;
  const options = categoryOptions(state.recipes);
  categorySelect.innerHTML = options
    .map(({ value, label }) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`)
    .join("");
  categorySelect.value = options.some(({ value }) => value === selectedCategory)
    ? selectedCategory
    : "";
  if (state.recipes.length === 0) {
    $("#match-caption").textContent = "0 recipes available";
    $("#recipe-pref-notice").classList.add("hidden");
    $("#recipe-grid").innerHTML = '<div class="recipe-state"><strong>No recipes are available yet.</strong><p>Recipe ideas will appear here when recipes are available.</p></div>';
    return;
  }
  const query = normalized($("#recipe-search").value);
  const matching = filterRecipes(
    rankedRecipes(),
    query,
    categorySelect.value,
    ({ recipe }) => recipe,
  );
  // Only recipes that fit every preference show by default. "Show them"
  // brings the rest back, tagged with what doesn't fit.
  const outside = matching.filter((item) => !item.diet.fits);
  const recipes = state.showHiddenRecipes
    ? matching
    : matching.filter((item) => item.diet.fits);
  $("#match-caption").textContent =
    `${recipes.length} recipe${recipes.length === 1 ? "" : "s"} · ${recipes.some((item) => item.expiring.length) ? "food expiring soon first, then pantry match" : "sorted by pantry match"}${preferenceCount() ? " and your preferences" : ""}`;
  renderRecipeNotice(outside);
  $("#recipe-grid").innerHTML =
    recipes.map(recipeCardHtml).join("") ||
    (outside.length
      ? '<div class="panel"><strong>None of these recipes fit your preferences yet.</strong><p class="lede">Use “Show them” above to see them anyway.</p></div>'
      : '<div class="panel"><strong>No recipes match these filters.</strong><p class="lede">Try another category or search term.</p></div>');
}

function renderAIRecipeSuggestions() {
  const status = $("#ai-recipe-status");
  const results = $("#ai-recipe-results");
  const button = $("#generate-ai-recipes");
  if (!status || !results || !button) return;

  button.disabled = state.aiRecipeStatus === "loading" || state.inventoryStatus === "loading";
  button.textContent = state.aiRecipeStatus === "loading" ? "Gemini is thinking…" : "Get recipe ideas";
  if (state.aiRecipeStatus === "loading") {
    status.textContent = "Gemini is matching recipes to your pantry and preferences…";
  } else if (state.aiRecipeStatus === "error") {
    status.textContent = state.aiRecipeError;
  } else if (state.aiRecipeStatus === "ready" && state.aiRecipes.length === 0) {
    status.textContent = "Gemini could not find a suggestion that passed the preference checks. Try changing the context or restrictions.";
  } else if (state.aiRecipeStatus === "ready") {
    status.textContent = `${state.aiRecipes.length} idea${state.aiRecipes.length === 1 ? "" : "s"} ready. Check ingredients and labels before cooking.`;
  } else {
    status.textContent = "Choose a cooking goal, then ask Gemini for ideas.";
  }

  results.innerHTML = state.aiRecipes.map((recipe) => {
    const swaps = recipe.substitutions.length
      ? `<section class="ai-recipe-section"><h4>Easy swaps</h4><ul>${recipe.substitutions.map((swap) => `<li><strong>${escapeHtml(swap.ingredient)} → ${escapeHtml(swap.replacement)}</strong><span>${escapeHtml(swap.reason)}</span></li>`).join("")}</ul></section>`
      : "";
    const onHand = recipe.usesInventory.length
      ? `<section class="ai-recipe-section"><h4>From your pantry</h4><p>${recipe.usesInventory.map(escapeHtml).join(", ")}</p></section>`
      : "";
    const missing = recipe.missingIngredients.length
      ? `<section class="ai-recipe-section"><h4>You may need</h4><p>${recipe.missingIngredients.map(escapeHtml).join(", ")}</p></section>`
      : "";
    return `<article class="ai-recipe-card"><div class="ai-recipe-card__top"><span class="ai-recipe-pill">Gemini idea</span><span>${recipe.timeMinutes} min · ${escapeHtml(recipe.category)}</span></div><h3>${escapeHtml(recipe.title)}</h3><p>${escapeHtml(recipe.description)}</p>${onHand}${missing}<section class="ai-recipe-section"><h4>Ingredients</h4><ul>${recipe.ingredients.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>${swaps}<details class="ai-recipe-steps"><summary>Cooking steps</summary><ol>${recipe.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol></details></article>`;
  }).join("");
}

async function generateAIRecipes() {
  if (state.inventoryStatus !== "ready") {
    state.aiRecipeStatus = "error";
    state.aiRecipeError = "Wait for your pantry to finish loading, then try again.";
    renderAIRecipeSuggestions();
    return;
  }
  state.aiRecipeStatus = "loading";
  state.aiRecipeError = "";
  state.aiRecipes = [];
  renderAIRecipeSuggestions();
  try {
    const result = await suggestRecipes({
      inventory: state.inventory.map(({ name, quantity, unit, expiryDate }) => ({ name, quantity, unit, expiryDate })),
      preferences: state.prefs,
      priority: $("#ai-recipe-priority").value,
      context: $("#ai-recipe-context").value,
    });
    state.aiRecipes = result.recipes;
    state.aiRecipeStatus = "ready";
  } catch (error) {
    state.aiRecipeStatus = "error";
    state.aiRecipeError = error?.message || "Could not get recipe ideas from Gemini.";
  }
  renderAIRecipeSuggestions();
}

function renderAISubstitutions() {
  const status = $("#ai-substitution-status");
  const results = $("#ai-substitution-results");
  const button = $("#get-ai-substitutions");
  if (!status || !results || !button) return;
  button.disabled = state.aiSubstitutionStatus === "loading";
  button.textContent = state.aiSubstitutionStatus === "loading" ? "Finding swaps…" : "Suggest ingredient swaps";
  if (state.aiSubstitutionStatus === "loading") {
    status.textContent = "Gemini is looking for practical alternatives…";
  } else if (state.aiSubstitutionStatus === "error") {
    status.textContent = state.aiSubstitutionError;
  } else if (state.aiSubstitutionStatus === "ready" && state.aiSubstitutions.length === 0) {
    status.textContent = "No safe swaps were found for this recipe and your current preferences.";
  } else if (state.aiSubstitutionStatus === "ready") {
    status.textContent = "Review each swap and check package labels for allergens.";
  } else {
    status.textContent = "Ask Gemini for alternatives using your pantry and preferences.";
  }
  results.innerHTML = state.aiSubstitutions.map((swap) =>
    `<li><strong>${escapeHtml(swap.ingredient)} → ${escapeHtml(swap.replacement)}</strong><span>${escapeHtml(swap.reason)}</span></li>`,
  ).join("");
}

async function generateAISubstitutions() {
  const recipe = state.recipes.find((item) => item.id === openRecipeId);
  if (!recipe) return;
  state.aiSubstitutionStatus = "loading";
  state.aiSubstitutionError = "";
  state.aiSubstitutions = [];
  renderAISubstitutions();
  try {
    const result = await getRecipeSubstitutions({
      recipe: { name: recipe.name, ingredients: recipe.ingredients },
      inventory: state.inventory.map(({ name, quantity, unit, expiryDate }) => ({ name, quantity, unit, expiryDate })),
      preferences: state.prefs,
    });
    state.aiSubstitutions = result.substitutions;
    state.aiSubstitutionStatus = "ready";
  } catch (error) {
    state.aiSubstitutionStatus = "error";
    state.aiSubstitutionError = error?.message || "Could not get ingredient swaps from Gemini.";
  }
  renderAISubstitutions();
}
// TikTok's embedded player refuses pages that aren't on https (Live Server
// on 127.0.0.1 or localhost included).
function tiktokCanEmbed() {
  return window.location.protocol === "https:";
}

// The video's own TikTok page, for the small window.
function tiktokWatchUrl(recipe) {
  return /^https:\/\/www\.tiktok\.com\/@[\w.]{1,40}\/video\/\d{8,25}$/.test(recipe.sourceUrl ?? "")
    ? recipe.sourceUrl
    : `https://www.tiktok.com/@/video/${recipe.video.id}`;
}

// Opens a TikTok video in a small window on the right of the screen, so the
// recipe stays readable next to it.
document.addEventListener("click", (event) => {
  const opener = event.target.closest("[data-open-tiktok]");
  if (!opener) return;
  const url = opener.dataset.openTiktok;
  if (!/^https:\/\/www\.tiktok\.com\//.test(url)) return;
  event.preventDefault();
  const width = 420;
  const height = Math.min(820, window.screen.availHeight - 40);
  const left = Math.max(0, window.screenX + window.outerWidth - width - 16);
  const top = Math.max(0, window.screenY + 40);
  window.open(url, "_blank", `popup,noopener,noreferrer,width=${width},height=${height},left=${left},top=${top}`);
});

// The left side of the recipe popup: the photo with time, servings and
// calories, or for a recipe saved from TikTok, the video in TikTok's own
// player (the same details then sit under it so they don't cover the
// player's controls).
function recipeVisualHtml(recipe, servingCount, calorieCount) {
  const time = recipe.time === null || recipe.time === undefined ? "Time not listed" : `${recipe.time} minutes`;
  const calories = calorieCount === null || calorieCount === undefined
    ? "Calories not listed"
    : `${formatNumber(calorieCount)} kcal per serving`;
  const servings = `<span id="photo-servings">♧ &nbsp;${recipe.mine && !recipe.servings ? "Servings not listed" : `${servingCount} servings`}</span>`;
  if (recipe.video?.provider === "tiktok" && /^\d{8,25}$/.test(recipe.video.id)) {
    const by = recipe.author ? ` from ${recipe.author}` : "";
    const watchUrl = tiktokWatchUrl(recipe);
    const meta = `<div class="recipe-video-meta"><span>◷ &nbsp;${time}</span>${servings}<span>♨ &nbsp;${calories}</span><a href="${escapeHtml(watchUrl)}" data-open-tiktok="${escapeHtml(watchUrl)}" target="_blank" rel="noopener noreferrer">Open in a small window ↗</a></div>`;
    // TikTok's player only plays on a published https site. On a page
    // served from this computer (Live Server) it shows "Watch on TikTok",
    // so there the video opens in a small window beside the recipe instead.
    if (!tiktokCanEmbed()) {
      return `<div class="recipe-visual recipe-visual--video">
        <button type="button" class="recipe-video-poster" data-open-tiktok="${escapeHtml(watchUrl)}"${recipe.image ? ` style="background-image:url('${escapeHtml(recipe.image)}')"` : ""} aria-label="${escapeHtml(`Play the TikTok video${by} in a small window`)}">
          <span class="recipe-video-play" aria-hidden="true">▶</span>
          <span class="recipe-video-label">Play the video</span>
        </button>
        <p class="recipe-video-note">TikTok only plays videos inside other sites once they're published on https, so for now it opens in a small window you can keep beside the recipe.</p>
        ${meta}
      </div>`;
    }
    return `<div class="recipe-visual recipe-visual--video">
        <iframe class="recipe-video" src="https://www.tiktok.com/player/v1/${recipe.video.id}?rel=0&music_info=0&description=0&closed_caption=1" title="${escapeHtml(`TikTok video${by}: ${recipe.name}`)}" allow="fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
        ${meta}
      </div>`;
  }
  return `<div class="recipe-visual">
        <div class="detail-photo" style="background-image:url('${escapeHtml(recipe.image || "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=1100&q=85")}')" role="img" aria-label="${escapeHtml(recipe.name)}"></div>
        <span class="recipe-time-badge">◷ &nbsp;${time}</span>
        <div class="recipe-photo-meta">${servings}<span>♨ &nbsp;${calories}</span></div>
      </div>`;
}

// Shared recipe-card markup for the Recipes grid and the Favorites page.
function recipeCardHtml({ recipe, hits, missing, diet, expiring = [] }) {
  return `<article class="recipe-card${diet.hidden ? " recipe-card--allergen" : ""}" data-recipe="${escapeHtml(recipe.id)}" role="button" tabindex="0" aria-label="${escapeHtml(recipe.name)}${diet.hidden || diet.flagged ? ` (${[...diet.allergens.map((id) => `contains ${allergenLabel(id).toLowerCase()}`), ...diet.dietConflicts.map((id) => `not ${dietLabel(id).toLowerCase()}`)].join(", ")})` : ""}, ${recipe.ingredients.length === 0 ? "no ingredients listed" : missing ? `${missing} to get` : "ready to make"}"><div class="recipe-cover" style="background-image:url('${escapeHtml(recipe.image || "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=700&q=80")}')"><span class="recipe-badge">${recipe.ingredients.length === 0 ? "No ingredients listed" : missing ? `${missing} to get` : "Ready to make"}</span>${favoriteRecipeButton(recipe.id)}${recipe.mine ? `<button type="button" class="recipe-edit" data-edit-my-recipe="${escapeHtml(recipe.id)}" aria-label="Edit ${escapeHtml(recipe.name)}">✎ Edit</button>` : ""}</div><div class="recipe-body">${recipe.mine ? `<span class="recipe-mine">${recipe.source === "web" ? `From ${escapeHtml(recipe.author || sourceSite(recipe.sourceUrl))}` : "Your recipe"}</span>` : ""}<h3 title="${escapeHtml(recipe.name)}">${escapeHtml(recipe.name)}</h3>${expiring.length ? `<p class="recipe-expiring">⏳ ${escapeHtml(expiringUseLabel(expiring))}</p>` : ""}<p>${escapeHtml(recipe.description || "No description available.")}</p>${diet.hidden || diet.flagged ? `<div class="diet-flags">${dietFlagsHtml(diet)}</div>` : ""}<div class="recipe-tags"><span>${recipeTimeLabel(recipe)} · ${escapeHtml(recipe.category)}</span><span class="tag-score">${recipe.ingredients.length ? `${hits.length}/${recipe.ingredients.length} ingredients` : "No ingredients listed"}</span></div></div></article>`;
}
// The strip above the recipe grid: what's filtered, and the show/hide option.
function renderRecipeNotice(outside) {
  const notice = $("#recipe-pref-notice");
  if (!preferenceCount()) {
    notice.classList.add("hidden");
    return;
  }
  const count = outside.length;
  const allergenCount = outside.filter((item) => item.diet.hidden).length;
  const dietCount = count - allergenCount;
  // e.g. "2 don't fit your diet, 1 has your allergens"
  const reasons = [
    dietCount
      ? `${dietCount} ${dietCount === 1 ? "doesn't" : "don't"} fit your diet`
      : "",
    allergenCount
      ? `${allergenCount} ${allergenCount === 1 ? "has" : "have"} ${blockedReason()}`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
  let message;
  let action = "";
  if (count && !state.showHiddenRecipes) {
    message = `<strong>${count} recipe${count === 1 ? " is" : "s are"} hidden</strong> (${reasons}).`;
    action = `<button class="text-button" data-action="toggle-hidden-recipes">Show them</button>`;
  } else if (count) {
    message = `<strong>Showing ${count} recipe${count === 1 ? "" : "s"} outside your preferences</strong>, tagged with what doesn't fit.`;
    action = `<button class="text-button" data-action="toggle-hidden-recipes">Hide them</button>`;
  } else {
    message = `<strong>Matched to your preferences:</strong> ${escapeHtml(preferenceSummary())}.`;
  }
  notice.innerHTML = `<span class="pref-notice-icon" aria-hidden="true">⛨</span><p>${message}</p>${action}<button class="text-button" data-go="preferences">Edit</button>`;
  notice.classList.remove("hidden");
}
// --- Preferences page --------------------------------------------------------
// The checkboxes are built once; render only syncs their state, so keyboard
// focus isn't lost when a preference changes.
function buildPreferenceOptions() {
  const option = (kind, item, extra = "") =>
    `<label class="chip chip--${kind}"><input type="checkbox" data-pref-kind="${kind}" value="${item.id}" /><span class="chip-face"><span class="chip-check" aria-hidden="true"></span><span class="chip-text"><strong>${escapeHtml(item.label)}</strong>${extra}</span></span></label>`;
  $("#allergy-options").innerHTML = ALLERGENS.map((item) =>
    option("allergies", item),
  ).join("");
  $("#diet-options").innerHTML = DIETS.map((item) =>
    option("diets", item, `<small>${escapeHtml(item.hint)}</small>`),
  ).join("");
}
function renderCustomAllergies() {
  $("#custom-allergy-list").innerHTML = (state.prefs.customAllergies ?? [])
    .map(
      (term) =>
        `<li class="custom-allergy"><span>${escapeHtml(term)}</span><button type="button" class="custom-allergy-remove" data-remove-allergy="${escapeHtml(term)}" aria-label="Remove ${escapeHtml(term)}">×</button></li>`,
    )
    .join("");
}
function renderPreferences() {
  document.querySelectorAll("[data-pref-kind]").forEach((input) => {
    input.checked = state.prefs[input.dataset.prefKind].includes(input.value);
  });
  renderCustomAllergies();
  const all = rankedRecipes();
  const hidden = all.filter((item) => item.diet.hidden).length;
  const flagged = all.filter((item) => item.diet.flagged).length;
  const fits = all.length - hidden - flagged;
  const count = preferenceCount();
  $("#pref-summary-title").textContent = count
    ? preferenceSummary()
    : "No preferences set yet";
  $("#pref-summary").textContent = count
    ? `${fits} of ${all.length} recipes fit you${flagged ? `; ${flagged} ${flagged === 1 ? "doesn't" : "don't"} fit your diet` : ""}${hidden ? `; ${hidden} ${hidden === 1 ? "has" : "have"} ${blockedReason()}` : ""}.`
    : `All ${all.length} recipes are shown. Pick anything that applies to you above.`;
  $("#clear-preferences").disabled = count === 0;
  $("#diet-setting-summary").textContent = count
    ? preferenceSummary()
    : "Get ideas that fit your way of eating.";
}
function formatNumber(value) {
  return Number(value || 0).toLocaleString(undefined, {
    maximumFractionDigits: 1,
  });
}
function optionalNumber(raw) {
  if (raw === "" || raw === null || raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );
}
function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}
const primaryNavigation = $("#primary-navigation");
// moveFocus: when the user navigates, put focus on the new page's heading so
// keyboard and screen-reader users start at the top of the content.
function setPage(page, { moveFocus = false } = {}) {
  state.page = page;
  document
    .querySelectorAll(".page")
    .forEach((section) =>
      section.classList.toggle("hidden", section.id !== `${page}-page`),
    );
  const navPage =
    page === "preferences"
      ? "settings"
      : page === "shopping" || page === "mealplan" || page === "favorites"
        ? "dashboard"
        : page;
  primaryNavigation.querySelectorAll(".nav-link[data-page]").forEach((link) => {
    const isCurrent = link.dataset.page === navPage;
    link.classList.toggle("active", isCurrent);
    if (isCurrent) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  history.replaceState(null, "", `#${page}`);
  // Tell the liquid sidebar which page is showing so its bubble follows the router.
  window.dispatchEvent(new CustomEvent("cookitup:page", { detail: { page } }));
  render();
  if (moveFocus) focusPageHeading();
}
function focusPageHeading() {
  const heading = $(`#${state.page}-page h1`);
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
  scrollTo({ top: 0 });
}
function openAddDialog(storageId) {
  if (state.inventoryStatus !== "ready" || inventoryStore.state.pending) return;
  editingItemId = null;
  $("#ingredient-form").reset();
  resetBarcode();
  $("#serving-unit").value = "oz";
  $('[name="calories"]').classList.remove("is-estimated");
  $('[name="servingSize"]').classList.remove("is-estimated");
  if (storageId) $("#food-storage").value = storageId;
  $("#ingredient-submit").textContent = "Add ingredient";
  $("#form-error").textContent = "";
  $("#ingredient-dialog").showModal();
  $("#food-name").focus();
  $("#dialog-title").textContent = "New ingredient";
}

// Ask "Are you sure?" before deleting an ingredient. Only removes it if the
// user clicks Delete; Cancel or Escape leaves it alone.
function confirmRemove(button) {
  const id = button.dataset.remove;
  const item = state.inventory.find((entry) => entry.id === id);
  const dialog = $("#confirm-delete-dialog");
  $("#confirm-delete-message").textContent = item
    ? `${item.name} will be removed from your pantry.`
    : "This ingredient will be removed from your pantry.";
  dialog.returnValue = "";
  dialog.addEventListener(
    "close",
    async () => {
      if (dialog.returnValue !== "confirm") {
        button.focus();
        return;
      }
      // Remember the row position so focus can move to the next row's button
      // instead of being lost when this row disappears.
      const buttons = [...document.querySelectorAll("[data-remove]")];
      const index = buttons.indexOf(button);
      const request = inventoryStore.remove(id);
      syncInventoryControls();
      try {
        await request;
        state.inventory = inventoryStore.state.items;
        render();
        const remaining = document.querySelectorAll("[data-remove]");
        (remaining[Math.min(index, remaining.length - 1)] || $("#inventory-search")).focus();
        showToast("Ingredient removed from your pantry.");
      } catch (error) {
        render();
        showToast(`Could not remove ingredient: ${error.message}`);
        button.focus();
      }
    },
    { once: true },
  );
  dialog.showModal();
}

$("#profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const name = String(form.get("name")).trim();
  const role = String(form.get("role")).trim();
  if (!name || !role) {
    $("#profile-form-error").textContent = "Enter both a name and a role.";
    return;
  }
  $("#profile-form-error").textContent = "";
  state.profile = { name, role };
  const account = state.accounts.find((a) => a.id === state.activeAccountId);
  if (account) {
    account.name = name;
    account.role = role;
  }
  saveAccounts();
  render();
  showToast("Profile updated.");
});

$("#add-account-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const name = String(form.get("name")).trim();
  if (!name) return;
  const account = { id: `account-${Date.now()}`, name, role: "Household Member" };
  state.accounts.push(account);
  saveAccounts();
  switchAccount(account.id);
  event.currentTarget.reset();
  showToast(`${name} added to your household.`);
});

function openEditDialog(id) {
  if (inventoryStore.state.pending) return;
  const item = state.inventory.find((item) => item.id === id);
  if (!item) return;

  editingItemId = id;

  $("#food-name").value = item.name;
  $("#food-category").value = inventoryCategory(item);
  $("#food-storage").value = storageLocation(item);
  $('[name="quantity"]').value = item.quantity;
  $('[name="servingSize"]').value = item.servingSize ?? "";
  // Items saved before units were added are in grams.
  $("#serving-unit").value = SERVING_UNITS[item.servingUnit] ? item.servingUnit : "g";
  $('[name="servingSize"]').classList.remove("is-estimated");
  $('[name="calories"]').value = item.calories ?? "";
  $('[name="calories"]').classList.remove("is-estimated");
  $('[name="expiryDate"]').value = item.expiryDate ?? "";
  resetBarcode();
  $("#barcode-input").value = item.barcode ?? "";
  $("#ingredient-submit").textContent = "Save changes";
  $("#form-error").textContent = "";
  $("#ingredient-dialog").showModal();
  $("#food-name").focus();
  $("#dialog-title").textContent = "Edit ingredient";
}

// The recipe open in the dialog and how many servings it's being shown for.
// Only recipes with ingredient amounts (the imported ones) can be rescaled.
let servingsView = null;
let currentRecipe = null;

// Keeps the screen on automatically while a recipe is open.
const screenWakeLock = createScreenWakeLock();
const MAX_SERVINGS = 24;

function canScale(recipe) {
  return Boolean(recipe.servings && recipe.amounts && Object.keys(recipe.amounts).length);
}

// Re-draws everything that depends on the chosen number of servings, without
// rebuilding the dialog (so keyboard focus stays on the +/− button).
function updateServings() {
  if (!servingsView) return;
  const { recipe, count } = servingsView;
  document.querySelectorAll("#recipe-detail [data-amount-for]").forEach((span) => {
    const amount = recipe.amounts[span.dataset.amountFor];
    span.textContent = amount
      ? formatAmount(scaleQuantity(amount.quantity, recipe.servings, count), amount.unit)
      : "";
  });
  $("#servings-value").textContent = count;
  $("#photo-servings").textContent = `♧ \u00a0${count} ${count === 1 ? "serving" : "servings"}`;
  if (recipe.calories)
    $("#servings-total").textContent = `${formatNumber(Math.round(recipe.calories * count))} kcal total`;
  $('[data-servings-step="-1"]').disabled = count <= 1;
  $('[data-servings-step="1"]').disabled = count >= MAX_SERVINGS;
}

let openRecipeId = null;
function openRecipe(id) {
  // The loaded collection includes all fields used by this detail view, so a
  // second request to /api/recipes/:id is unnecessary for the current UI.
  const recipe = state.recipes.find((item) => item.id === id);
  if (!recipe) return;
  openRecipeId = recipe.id;
  state.aiSubstitutionStatus = "idle";
  state.aiSubstitutionError = "";
  state.aiSubstitutions = [];
  currentRecipe = recipe;
  const scalable = canScale(recipe);
  servingsView = scalable ? { recipe, count: Number(recipe.servings) } : null;
  const { hits, missing } = recipeMatch(recipe);
  const pantry = availableNames();
  const ingredientsOnHand = recipe.ingredients.filter((item) =>
    pantry.has(normalized(item)),
  );
  const ingredientsToGet = recipe.ingredients.filter(
    (item) => !pantry.has(normalized(item)),
  );
  const diet = checkRecipe(recipe, state.prefs);
  const dietWarning =
    diet.hidden || diet.flagged
      ? `<div class="diet-flags diet-flags--detail">${dietFlagsHtml(diet)}</div>`
      : "";
  const ingredientLine = (ingredient) => {
    const mark = ingredientMark(availableNames().has(normalized(ingredient)));
    const note = diet.ingredientNotes.get(ingredient);
    const flags = note
      ? [
          ...note.allergens.map(
            (id) =>
              `<span class="ingredient-flag ingredient-flag--allergen">⚠ ${escapeHtml(allergenLabel(id).toLowerCase())}</span>`,
          ),
          ...note.diets.map(
            (id) =>
              `<span class="ingredient-flag ingredient-flag--diet">not ${escapeHtml(dietLabel(id).toLowerCase())}</span>`,
          ),
        ].join("")
      : "";
    // With servings, the amount is filled in by updateServings() so it can
    // change with them; without, it's shown as written.
    const written = recipe.amounts?.[ingredient];
    const amount = scalable
      ? `<span class="ingredient-amount" data-amount-for="${escapeHtml(ingredient)}"></span> `
      : written
        ? `<span class="ingredient-amount">${escapeHtml(String(formatAmount(written.quantity, written.unit)))}</span> `
        : "";
    return `${mark}${amount}${escapeHtml(ingredient)}${flags}`;
  };
  const ingredientList = (ingredients, className = "") =>
    `<ul class="detail-ingredients ${className}">${ingredients
      .map((ingredient) => `<li>${ingredientLine(ingredient)}</li>`)
      .join("")}</ul>`;
  const missingIngredientsSection = ingredientsToGet.length
    ? `<section class="recipe-section recipe-section--missing">
        <h3>Missing ingredients</h3>
        ${ingredientList(ingredientsToGet, "ingredient-list--missing")}
      </section>`
    : "";
  const ingredientStatus = recipe.ingredients.length
    ? `You have ${hits.length} of ${recipe.ingredients.length} ingredients${missing ? ` · ${missing} still to get` : " · ready to cook"}.`
    : "No ingredient list is available for this recipe.";
  const ingredientContent = recipe.ingredients.length === 0
    ? '<p class="ingredient-empty">No ingredients are listed for this recipe.</p>'
    : ingredientsOnHand.length
      ? ingredientList(ingredientsOnHand, "ingredient-list--available")
      : '<p class="ingredient-empty">None of these ingredients are in your inventory yet.</p>';
  const stepsContent = recipe.steps.length
    ? `<ol class="detail-steps">${recipe.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>`
    : recipe.video
      ? '<p class="ingredient-empty">The steps are in the video. Play it alongside the ingredients.</p>'
      : '<p class="ingredient-empty">No cooking steps are listed for this recipe.</p>';
  const servingCount = Number(recipe.servings || 2);
  const calorieCount = recipe.mine ? recipe.calories : Number(recipe.calories || 400);
  const servingsControl = scalable
    ? `<div class="servings-control" role="group" aria-labelledby="servings-label">
          <span class="servings-label" id="servings-label">Servings</span>
          <button type="button" class="servings-step" data-servings-step="-1" aria-label="Fewer servings">−</button>
          <output class="servings-value" id="servings-value" aria-live="polite">${servingCount}</output>
          <button type="button" class="servings-step" data-servings-step="1" aria-label="More servings">+</button>
          <span class="servings-total" id="servings-total"></span>
        </div>`
    : "";
  const recipeActions = `<div class="recipe-actions">
      <button type="button" class="button secondary recipe-action" data-action="print-recipe"><span aria-hidden="true">🖨</span> Print recipe</button>
    </div>`;
  $("#recipe-detail").innerHTML =
    `<button class="icon-button close-detail" aria-label="Close recipe">×</button>
      ${recipeVisualHtml(recipe, servingCount, calorieCount)}
      <div class="recipe-content">
        <header class="recipe-summary">
          <div class="recipe-summary-top">
            <p class="eyebrow">${escapeHtml(recipe.category)}</p>
            ${favoriteRecipeButton(recipe.id, "recipe-favorite-detail")}
          </div>
          <h2>${escapeHtml(recipe.name)}</h2>
          <p>${escapeHtml(recipe.description || "No description available.")}</p>
          <p class="match-caption">${ingredientStatus}</p>
          ${dietWarning}
          <div class="recipe-detail-actions">
            <button type="button" class="button secondary" data-action="add-to-mealplan">
              + Add to meal plan
            </button>
            ${recipe.mine ? `<button type="button" class="button secondary" data-edit-my-recipe="${escapeHtml(recipe.id)}">✎ Edit recipe</button>` : ""}
          </div>
          ${recipe.sourceUrl ? `<p class="recipe-source">From <a href="${escapeHtml(recipe.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(recipe.author ? `${recipe.author}${recipe.video ? " on TikTok" : ` · ${sourceSite(recipe.sourceUrl)}`}` : sourceSite(recipe.sourceUrl))}</a></p>` : ""}
          ${servingsControl}
          ${recipeActions}
        </header>
        <section class="recipe-section">
          <h3>Ingredients</h3>
          ${ingredientContent}
        </section>
        <section class="recipe-section ai-substitution-panel">
          <h3>Need an ingredient swap?</h3>
          <p>Ask Gemini for alternatives that fit your pantry and preferences.</p>
          <button class="button secondary" id="get-ai-substitutions" type="button">Suggest ingredient swaps</button>
          <p class="ai-ideas-status" id="ai-substitution-status" role="status" aria-live="polite">Ask Gemini for alternatives using your pantry and preferences.</p>
          <ul class="ai-substitution-results" id="ai-substitution-results"></ul>
        </section>
        ${missingIngredientsSection}
        <section class="recipe-section recipe-section--steps">
          <h3>Steps</h3>
          ${stepsContent}
        </section>
      </div>`;
  updateServings();
  renderAISubstitutions();
  $("#recipe-dialog").showModal();
  screenWakeLock.enable();
}

document.addEventListener("click", (event) => {
  if (event.target.closest("#generate-ai-recipes")) {
    void generateAIRecipes();
    return;
  }
  if (event.target.closest("#get-ai-substitutions")) {
    void generateAISubstitutions();
    return;
  }
  if (event.target.closest("[data-retry-recipes]")) {
    void loadRecipes({ renderDuringLoad: true });
    return;
  }
  if (event.target.closest("[data-retry-inventory]")) {
    void loadData();
    return;
  }
  // Handled by the My recipes listener; don't also open the card.
  if (event.target.closest("[data-edit-my-recipe]")) return;
  const favoriteRecipeBtn = event.target.closest("[data-favorite-recipe]");
  if (favoriteRecipeBtn) {
    toggleFavoriteRecipe(favoriteRecipeBtn.dataset.favoriteRecipe);
    return;
  }
  const favoriteIngredientBtn = event.target.closest("[data-favorite-ingredient]");
  if (favoriteIngredientBtn) {
    toggleFavoriteIngredient(favoriteIngredientBtn.dataset.favoriteIngredient);
    return;
  }
  const addShoppingByName = event.target.closest("[data-add-shopping-name]");
  if (addShoppingByName) {
    const name = addShoppingByName.dataset.addShoppingName;
    // Already on the list but checked off: put it back instead of adding twice.
    const existing = state.shoppingList.find((item) => normalized(item.name) === normalized(name));
    let added = false;
    if (existing?.checked) {
      existing.checked = false;
      saveShoppingList();
      added = true;
    } else if (!existing) {
      added = addShoppingByName.dataset.addShoppingSource === "manual"
        ? addToShoppingList(name, "", "manual")
        : addToShoppingList(name, "From your favorites", "pantry");
    }
    renderShoppingList();
    renderFavorites();
    renderDashboard();
    showToast(added ? `${name} added to your shopping list.` : `${name} is already on your shopping list.`);
    return;
  }
  const favoriteShoppingBtn = event.target.closest("[data-favorite-shopping]");
  if (favoriteShoppingBtn) {
    toggleFavoriteShopping(favoriteShoppingBtn.dataset.favoriteShopping);
    return;
  }
  const nav = event.target.closest("[data-page]");
  if (nav) {
    event.preventDefault();
    setPage(nav.dataset.page, { moveFocus: true });
  }
  const go = event.target.closest("[data-go]");
  if (go) setPage(go.dataset.go, { moveFocus: true });
  if (event.target.closest('[data-action="generate-shopping"]')) {
    addMissingFromMealPlan();
  }
  if (event.target.closest('[data-action="add-to-mealplan"]')) {
    openMealPlanPicker();
  }
  const pickDay = event.target.closest("[data-mealplan-day]");
  if (pickDay) {
    mealPickDay = pickDay.dataset.mealplanDay;
    renderMealPlanPicker();
    $(`[data-mealplan-pick-meal="${mealPickMeal}"]`)?.focus();
  }
  const pickMeal = event.target.closest("[data-mealplan-pick-meal]");
  if (pickMeal && mealPickDay) {
    mealPickMeal = pickMeal.dataset.mealplanPickMeal;
    assignMealPlanSlot(mealPickDay, mealPickMeal, openRecipeId, { quiet: true });
    mealPickDone = true;
    renderMealPlanPicker();
  }
  if (event.target.closest("[data-mealplan-pick-back]")) {
    const day = mealPickDay;
    mealPickDay = null;
    renderMealPlanPicker();
    $(`[data-mealplan-day="${day}"]`)?.focus();
  }
  if (event.target.closest("[data-mealplan-pick-view]")) {
    $("#mealplan-pick-dialog").close();
    $("#recipe-dialog").close();
    setPage("mealplan", { moveFocus: true });
  }
  if (event.target.closest('[data-action="plan-next-meal"]')) {
    // The first open meal on the selected day, else the first one from today.
    const dates = [selectedMealDate, ...upcomingDates(MEALPLAN_RANGE_DAYS)];
    const next = dates
      .flatMap((iso) => mealPlanMeals.map((meal) => ({ iso, meal: meal.key })))
      .find(({ iso, meal }) => !state.mealPlan[iso]?.[meal]);
    if (next) openRecipePicker(next.iso, next.meal);
    else showToast("Every meal in the next four weeks is planned.");
  }
  const mealPlanAdd = event.target.closest("[data-mealplan-add]");
  if (mealPlanAdd) {
    const [iso, mealKey] = mealPlanAdd.dataset.mealplanAdd.split(":");
    openRecipePicker(iso, mealKey);
  }
  const pickRecipe = event.target.closest("[data-pick-recipe]");
  if (pickRecipe && recipePickTarget) {
    recipePreviewId = pickRecipe.dataset.pickRecipe;
    renderRecipePicker();
    $("#recipe-pick-preview").scrollTop = 0;
    $("[data-recipe-pick-confirm]")?.focus();
  }
  const pickMealTab = event.target.closest("[data-recipe-pick-meal]");
  if (pickMealTab && recipePickTarget) {
    recipePickTarget.meal = pickMealTab.dataset.recipePickMeal;
    renderRecipePicker();
    $(`[data-recipe-pick-meal="${recipePickTarget.meal}"]`)?.focus();
  }
  if (event.target.closest("[data-recipe-pick-back]") && recipePickTarget) {
    const previewed = recipePreviewId;
    recipePreviewId = null;
    renderRecipePicker();
    $(`[data-pick-recipe="${CSS.escape(previewed || "")}"]`)?.focus();
  }
  if (event.target.closest("[data-recipe-pick-confirm]") && recipePickTarget && recipePreviewId) {
    const { day, meal } = recipePickTarget;
    const recipeId = recipePreviewId;
    $("#recipe-pick-dialog").close();
    assignMealPlanSlot(day, meal, recipeId);
  }
  const mealPlanRemove = event.target.closest("[data-mealplan-remove]");
  if (mealPlanRemove) {
    const [iso, mealKey] = mealPlanRemove.dataset.mealplanRemove.split(":");
    removeMealPlanSlot(iso, mealKey);
  }
  const mealDate = event.target.closest("[data-meal-date]");
  if (mealDate) {
    selectedMealDate = mealDate.dataset.mealDate;
    renderMealPlan();
  }
  const addShopping = event.target.closest("[data-add-shopping]");
  if (addShopping) {
    const item = state.inventory.find(
      (entry) => entry.id === addShopping.dataset.addShopping,
    );
    if (item) {
      const added = addToShoppingList(item.name, "", "pantry");
      renderShoppingList();
      renderDashboard();
      showToast(
        added
          ? `${item.name} added to your shopping list.`
          : `${item.name} is already on your shopping list.`,
      );
    }
  }
  const shoppingCheck = event.target.closest("[data-shopping-check]");
  if (shoppingCheck) {
    const item = state.shoppingList.find(
      (entry) => entry.id === shoppingCheck.dataset.shoppingCheck,
    );
    if (item) {
      item.checked = shoppingCheck.checked;
      saveShoppingList();
      renderShoppingList();
      renderDashboard();
    }
  }
  const slide = event.target.closest("[data-slide]");
  if (slide) selectHeroSlide(Number(slide.dataset.slide), { userInitiated: true });
  if (event.target.closest('[data-action="add-ingredient"]')) {
    setPage("inventory");
    openAddDialog();
  }
  const addToStorage = event.target.closest("[data-add-storage]");
  if (addToStorage) openAddDialog(addToStorage.dataset.addStorage);
  const recipeCard = event.target.closest("[data-recipe]");
  if (recipeCard) openRecipe(recipeCard.dataset.recipe);
  const edit = event.target.closest("[data-edit]");
  if (edit) {
    openEditDialog(edit.dataset.edit);
  }
  const switchBtn = event.target.closest("[data-switch-account]");
  if (switchBtn) switchAccount(switchBtn.dataset.switchAccount);
  const remove = event.target.closest("[data-remove]");
  if (remove) confirmRemove(remove);
  if (event.target.closest(".close-detail")) $("#recipe-dialog").close();
  if (event.target.closest('[data-action="toggle-hidden-recipes"]')) {
    state.showHiddenRecipes = !state.showHiddenRecipes;
    renderRecipes();
    // The notice is re-drawn, so put focus back on the (relabelled) button.
    $('[data-action="toggle-hidden-recipes"]')?.focus();
    
  }
});
$("#featured-track").addEventListener("scroll", updateHeroDots, {
  passive: true,
});
$("#featured-previous").addEventListener("click", () => {
  selectHeroSlide((state.heroSlide - 1 + HERO_SLIDE_COUNT) % HERO_SLIDE_COUNT, { userInitiated: true });
});
$("#featured-next").addEventListener("click", () => {
  selectHeroSlide((state.heroSlide + 1) % HERO_SLIDE_COUNT, { userInitiated: true });
});
startHeroAutoplay();
// Cards that act as links or buttons (role="link"/"button" with tabindex)
// aren't native controls, so give them the same keys: Enter for both, and
// Space for buttons. They then run through the click handler above.
// Checkboxes only toggle on Space by default. Our dark-mode switch and the
// diet/allergy options look like buttons, so let Enter toggle them as well.
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Enter" &&
    event.target.matches('.switch input[type="checkbox"], .chip input[type="checkbox"]')
  ) {
    event.preventDefault();
    event.target.click(); // toggles it and fires the usual change event
  }
});
document.addEventListener("keydown", (event) => {
  const control = event.target.closest('[tabindex="0"][role="button"], [tabindex="0"][role="link"]');
  if (!control || control !== event.target) return;
  const isButton = control.getAttribute("role") === "button";
  if (event.key === "Enter" || (isButton && event.key === " ")) {
    event.preventDefault();
    control.click();
  }
});
// Arrow keys move between the carousel dots.
$("#featured-dots").addEventListener("keydown", (event) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!step || !event.target.matches(".carousel-dot")) return;
  event.preventDefault();
  selectHeroSlide(state.heroSlide + step, { userInitiated: true });
  document.querySelectorAll(".carousel-dot")[state.heroSlide]?.focus();
});
$("#inventory-search").addEventListener("input", (event) => {
  state.search = event.target.value;
  renderInventory();
});
$("#inventory-sort").addEventListener("change", (event) => {
  state.sort = event.target.value;
  renderInventory();
});

// --- Mobile swipe-to-reveal -------------------------------------------
// Narrow screens hide a row's edit/delete icons (app.css, 760px) and reveal
// them on a left swipe instead, like Gmail/Mail. A mouse never fires touch
// events, so this never engages on desktop even though the listeners are
// always attached.
const SWIPE_REVEAL = 112; // matches the two 56px buttons in .storage-row-swipe-actions
let swipeRow = null;
let swipeContent = null;
let swipeStartX = 0;
let swipeStartY = 0;
let swipeStartOffset = 0;
let swipeOffset = 0;
let swipeDeciding = true;
let swipeIsHorizontal = false;
let openSwipeRow = null;

function setSwipeOffset(content, offset, { animate = false } = {}) {
  content.style.transition = animate ? "transform 0.18s ease" : "";
  content.style.transform = offset ? `translateX(${offset}px)` : "";
}
function closeOpenSwipeRow() {
  if (!openSwipeRow) return;
  setSwipeOffset(openSwipeRow.querySelector(".storage-row-content"), 0, {
    animate: true,
  });
  openSwipeRow = null;
}

const inventoryGrid = $("#inventory-grid");
inventoryGrid.addEventListener(
  "touchstart",
  (event) => {
    if (!window.matchMedia("(max-width: 760px)").matches) return;
    const row = event.target.closest(".storage-row");
    if (!row) return;
    swipeRow = row;
    swipeContent = row.querySelector(".storage-row-content");
    swipeStartX = event.touches[0].clientX;
    swipeStartY = event.touches[0].clientY;
    swipeStartOffset = row === openSwipeRow ? -SWIPE_REVEAL : 0;
    swipeOffset = swipeStartOffset;
    swipeDeciding = true;
    swipeIsHorizontal = false;
  },
  { passive: true },
);
inventoryGrid.addEventListener(
  "touchmove",
  (event) => {
    if (!swipeRow) return;
    const touch = event.touches[0];
    const dx = touch.clientX - swipeStartX;
    const dy = touch.clientY - swipeStartY;
    if (swipeDeciding) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      swipeIsHorizontal = Math.abs(dx) > Math.abs(dy);
      swipeDeciding = false;
      if (!swipeIsHorizontal) {
        swipeRow = null;
        return;
      }
      if (openSwipeRow && openSwipeRow !== swipeRow) closeOpenSwipeRow();
    }
    event.preventDefault();
    swipeOffset = Math.max(-SWIPE_REVEAL, Math.min(0, swipeStartOffset + dx));
    setSwipeOffset(swipeContent, swipeOffset);
  },
  { passive: false },
);
inventoryGrid.addEventListener("touchend", () => {
  if (!swipeRow || !swipeIsHorizontal) {
    swipeRow = null;
    return;
  }
  const open = swipeOffset < -SWIPE_REVEAL / 2;
  setSwipeOffset(swipeContent, open ? -SWIPE_REVEAL : 0, { animate: true });
  openSwipeRow = open ? swipeRow : null;
  swipeRow = null;
});
// Tapping away from an open swipe row closes it first, the same way Mail
// and Gmail swallow the first tap outside an open row.
document.addEventListener(
  "click",
  (event) => {
    if (openSwipeRow && !openSwipeRow.contains(event.target)) {
      closeOpenSwipeRow();
      event.stopPropagation();
      event.preventDefault();
    }
  },
  true,
);

$("#recipe-search").addEventListener("input", renderRecipes);
$("#recipe-category").addEventListener("change", renderRecipes);
$("#global-search").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  const query = normalized(event.currentTarget.value);
  if (!query) return;
  const allergic = customAllergiesIn(query);
  if (allergic.length)
    showToast(`${allergic.join(", ")} is on your allergy list — recipes with it stay hidden.`);
  if (
    state.recipes.some((recipe) =>
      normalized(`${recipe.name} ${recipe.ingredients.join(" ")}`).includes(
        query,
      ),
    )
  ) {
    $("#recipe-search").value = event.currentTarget.value;
    setPage("recipes");
  } else {
    $("#inventory-search").value = event.currentTarget.value;
    state.search = event.currentTarget.value;
    setPage("inventory");
  }
});
$("#refresh-recipes").addEventListener("click", () => {
  if (state.recipesStatus === "error") {
    void loadRecipes({ renderDuringLoad: true });
    return;
  }
  if (state.recipesStatus === "loading") return;
  renderRecipes();
  showToast("Ideas refreshed from your pantry.");
});
$("#open-add").addEventListener("click", () => openAddDialog());
$("#open-shopping-add").addEventListener("click", () => {
  $("#shopping-add-form").reset();
  $("#shopping-add-dialog").showModal();
  $("#shopping-add-name").focus();
});
$("#shopping-add-dialog").addEventListener("close", () => {
  const dialog = $("#shopping-add-dialog");
  if (dialog.returnValue !== "confirm") return;
  const name = $("#shopping-add-name").value.trim();
  if (!name) return;
  const added = addToShoppingList(name, "", "manual");
  renderShoppingList();
  showToast(added ? `${name} added to your shopping list.` : `${name} is already on your shopping list.`);
});
$("#clear-checked-shopping").addEventListener("click", () => {
  const before = state.shoppingList.length;
  state.shoppingList = state.shoppingList.filter((item) => !item.checked);
  saveShoppingList();
  renderShoppingList();
  renderDashboard();
  if (state.shoppingList.length !== before) showToast("Cleared checked items.");
});
$("#close-dialog").addEventListener("click", () =>
  $("#ingredient-dialog").close(),
);
$("#cancel-dialog").addEventListener("click", () =>
  $("#ingredient-dialog").close(),
);
$("#ingredient-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const name = String(form.get("name")).trim();
  if (!name) {
    $("#form-error").textContent = "Enter an ingredient name.";
    return;
  }
  const expiryDate = String(form.get("expiryDate") || "").trim() || null;
  if (expiryDate && !isISODate(expiryDate)) {
    $("#form-error").textContent = "Enter a valid expiry date.";
    return;
  }

  if (inventoryStore.state.pending || state.inventoryStatus !== "ready") return;
  const idBeingEdited = editingItemId;
  const matchingItem = !idBeingEdited && state.inventory.find(
    (item) => normalized(item.name) === normalized(name),
  );
  const values = {
    name,
    category: $("#food-category").value,
    storage: form.get("storage"),
    quantity: Number(form.get("quantity")),
    calories: optionalNumber(form.get("calories")),
    servingSize: optionalNumber(form.get("servingSize")),
    servingUnit: form.get("servingUnit"),
    barcode:
      normalizeBarcode(form.get("barcode")) ??
      (idBeingEdited
        ? state.inventory.find((item) => item.id === idBeingEdited)?.barcode ?? null
        : null),
    unit: idBeingEdited
      ? state.inventory.find((item) => item.id === idBeingEdited)?.unit ?? "qty"
      : "qty",
    expiryDate,
  };
  const request = idBeingEdited
    ? inventoryStore.update(idBeingEdited, values)
    : inventoryStore.add(values);
  syncInventoryControls();
  try {
    await request;
    state.inventory = inventoryStore.state.items;
    editingItemId = null;
    $("#ingredient-dialog").close();
    event.currentTarget.reset();
    render();
    if (idBeingEdited) {
      showToast(`${name} updated.`);
      return;
    }
    $("#inventory-search").value = "";
    state.search = "";
    setPage("inventory");
    const addedItem = matchingItem || state.inventory.find((item) => item.name === name);
    const addedRow = [...document.querySelectorAll("[data-food-id]")].find(
      (row) => row.dataset.foodId === String(addedItem?.id),
    );
    addedRow?.scrollIntoView({ block: "center", behavior: "smooth" });
    addedRow?.classList.add("just-added");
    if (addedRow) setTimeout(() => addedRow.classList.remove("just-added"), 2200);
    showToast(matchingItem ? `${name} quantity updated.` : `${name} added to your pantry.`);
  } catch (error) {
    $("#form-error").textContent = error.message || "Could not save this ingredient.";
  } finally {
    syncInventoryControls();
  }
});
$("#export-json").addEventListener("click", () => {
  const blob = new Blob([`${JSON.stringify(state.inventory, null, 2)}\n`], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "pantry-inventory.json";
  link.click();
  URL.revokeObjectURL(link.href);
});
$("#import-json").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (
      !Array.isArray(imported) ||
      imported.some(
        (item) =>
          !item.name ||
          !Number.isFinite(Number(item.quantity)) ||
          !Number.isFinite(Number(item.calories)) ||
          !Number.isFinite(Number(item.servingSize)),
      )
    )
      throw new Error(
        "Expected a JSON array with name, quantity, calories and servingSize fields.",
      );
    const items = imported.map((item, index) => ({
      id: String(item.id || `import-${Date.now()}-${index}`),
      name: String(item.name).trim(),
      category: inventoryCategory(item),
      storage: storageLocation(item),
      quantity: Number(item.quantity),
      calories: Number(item.calories),
      servingSize: Number(item.servingSize),
      servingUnit: SERVING_UNITS[item.servingUnit] ? item.servingUnit : "g",
      unit: String(item.unit || "qty"),
      expiryDate: isISODate(item.expiryDate) ? item.expiryDate : null,
    }));
    inventoryStore.replace(items);
    state.inventory = inventoryStore.state.items;
    $("#inventory-search").value = "";
    state.search = "";
    setPage("inventory");
    showToast(`${state.inventory.length} ingredients imported.`);
  } catch (error) {
    showToast(`Import failed: ${error.message}`);
  }
  event.target.value = "";
});
$("#food-suggestions").innerHTML = [
  "Avocado",
  "Baby spinach",
  "Eggs",
  "Feta cheese",
  "Greek yogurt",
  "Lemon",
  "Pasta",
  "Tomatoes",
  "Onion",
  "Rice",
  "Chicken",
  "Garlic",
  "Bread",
]
  .map((name) => `<option value="${name}"></option>`)
  .join("");
$("#food-name").addEventListener("input", (event) => {
  $("#food-category").value = inventoryCategory(event.target.value);
  $("#food-storage").value = storageLocation(event.target.value);
  // A guess from the name; the expiry estimate may correct it.
  $("#food-storage").dataset.autofill = "true";
  // Prefill a calorie/serving-size guess for a recognized name, but only
  // into fields the user hasn't already touched themselves.
  const guess = guessNutrition(event.target.value);
  if (guess && !nutritionSource) {
    const caloriesField = $('[name="calories"]');
    const servingField = $('[name="servingSize"]');
    if (!caloriesField.value) {
      caloriesField.value = guess.calories;
      caloriesField.classList.add("is-estimated");
      caloriesField.dataset.autofill = "true";
    }
    if (!servingField.value) {
      const serving = toUsUnit(guess.servingSize, "g");
      servingField.value = serving.amount;
      $("#serving-unit").value = serving.unit;
      servingField.classList.add("is-estimated");
    }
  }
  updateExpiryEstimate();
});
// Once the user types into an auto-filled field themselves, it's their
// number now, not a guess — drop the "estimated" styling.
["calories", "servingSize"].forEach((field) => {
  $(`[name="${field}"]`).addEventListener("input", (event) => {
    event.target.classList.remove("is-estimated");
    delete event.target.dataset.autofill;
  });
});
// --- Barcode lookup in the add-ingredient form ------------------------------
// Type the number (or use a USB scanner, which types it and presses Enter) or
// scan with the camera; the product is looked up in Open Food Facts and the
// name, food type, storage and calories are filled in.
let barcodeLookupController = null;
let barcodeScanController = null;
// Nutrition from the last barcode lookup: calories per 100 g/ml and the
// package's own serving. Changing the serving size or unit then works out
// the calories again (unless the user typed their own calories).
let nutritionSource = null;
// Serving-size units: the full list when typing an ingredient in; after a
// scan only two (oz/g for solids, the label's measure/ml for liquids) and
// switching between them converts the amount instead of changing the serving.
const ALL_SERVING_UNITS = $("#serving-unit").innerHTML;
let scanUnits = null;
let shownServingUnit = $("#serving-unit").value;

// Without `selected`, keeps the current unit if it's still in the list.
function setServingUnits(units, selected) {
  const select = $("#serving-unit");
  const current = select.value;
  scanUnits = units;
  if (units)
    select.innerHTML = units
      .map((unit) => `<option value="${unit}">${SERVING_UNITS[unit].label}</option>`)
      .join("");
  else select.innerHTML = ALL_SERVING_UNITS;
  const wanted = selected ?? current;
  if ([...select.options].some((option) => option.value === wanted)) select.value = wanted;
  shownServingUnit = select.value;
}
// The product category from the last lookup (e.g. "Soda"), used to match
// the food for the expiry estimate.
let lookupCategoryText = "";

// `sources`: links credited after the message, e.g. [["Open Food Facts", url]].
function setBarcodeStatus(message, { tone = "", sources = [] } = {}) {
  const status = $("#barcode-status");
  status.className = `barcode-status${tone ? ` barcode-status--${tone}` : ""}`;
  status.textContent = message;
  if (sources.length) {
    status.append(" Info from ");
    sources.forEach(([label, href], index) => {
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.target = "_blank";
      anchor.rel = "noopener";
      anchor.textContent = label;
      if (index) status.append(" and ");
      status.append(anchor);
    });
    status.append(".");
  }
}

function stopBarcodeScan() {
  barcodeScanController?.abort();
  barcodeScanController = null;
  $("#barcode-camera").hidden = true;
}

function resetBarcode() {
  barcodeLookupController?.abort();
  barcodeLookupController = null;
  stopBarcodeScan();
  setBarcodeStatus("");
  $("#barcode-lookup").disabled = false;
  nutritionSource = null;
  lookupCategoryText = "";
  setServingUnits(null);
  delete $('[name="calories"]').dataset.autofill;
  delete $('[name="expiryDate"]').dataset.autofill;
  delete $("#food-storage").dataset.autofill;
  $('[name="expiryDate"]').classList.remove("is-estimated");
  $("#expiry-hint").textContent = "";
}

// Fills the form from a looked-up product and returns the message to show.
function fillFromProduct({
  name,
  brand,
  category,
  categoryText,
  calories,
  serving,
  servingLabel,
  per100,
}) {
  lookupCategoryText = categoryText || "";
  name = nameWithBrand(name, brand);
  $("#food-name").value = name;
  // Guess the type from the name only when the databases gave no categories
  // at all; "Doritos Nacho Cheese" isn't dairy.
  $("#food-category").value =
    category === "Other" && !categoryText ? inventoryCategory(name) : category;
  $("#food-storage").value = storageLocation({ name, category: $("#food-category").value });
  $("#food-storage").dataset.autofill = "true";
  const caloriesField = $('[name="calories"]');
  const servingField = $('[name="servingSize"]');
  caloriesField.value = calories ?? "";
  const { units, serving: shown } = scanUnitOptions(serving, per100?.unit ?? "g");
  setServingUnits(units, shown?.unit ?? units[0]);
  servingField.value = shown?.amount ?? "";
  // These come from the package label, so they aren't guesses.
  caloriesField.classList.remove("is-estimated");
  servingField.classList.remove("is-estimated");
  caloriesField.dataset.autofill = "true";
  // Calories per 100 g/ml for recalculating; worked out from the serving
  // when the database only gave calories per serving.
  const per100Exact =
    per100?.exact ??
    (calories !== null && serving?.baseAmount ? (calories * 100) / serving.baseAmount : null);
  nutritionSource = per100Exact === null ? null : { per100: per100Exact, serving };
  const found = `Found ${name}.`;
  if (calories !== null) {
    const label = servingLabel || `${serving.amount} ${serving.unit}`;
    return { message: `${found} Calories are for one serving: ${label}.`, tone: "success" };
  }
  if (per100)
    return {
      message: `${found} The database doesn't list a serving size, only ${per100.calories} calories per 100 ${per100.unit}. Enter the serving size from the package and the calories will be worked out.`,
      tone: "note",
    };
  return {
    message: `${found} The database has no calorie info for it. Check the package label.`,
    tone: "note",
  };
}

async function lookUpBarcode(rawValue) {
  const input = $("#barcode-input");
  const barcode = normalizeBarcode(rawValue ?? input.value);
  if (!barcode) {
    setBarcodeStatus(
      "That doesn't look like a grocery barcode. Check the numbers under the bars (8, 12 or 13 digits).",
      { tone: "error" },
    );
    input.focus();
    return;
  }
  input.value = barcode;
  barcodeLookupController?.abort();
  const controller = new AbortController();
  barcodeLookupController = controller;
  $("#barcode-lookup").disabled = true;
  setBarcodeStatus("Looking up…");
  try {
    const result = await lookupBarcode(barcode, { signal: controller.signal });
    if (result.status === "found") {
      const { message, tone } = fillFromProduct(result.ingredient);
      const sources = [];
      if (result.ingredient.sources.includes("off"))
        sources.push(["Open Food Facts", productPageUrl(barcode)]);
      if (result.ingredient.sources.includes("usda"))
        sources.push(["USDA FoodData Central", "https://fdc.nal.usda.gov/"]);
      setBarcodeStatus(message, { tone, sources });
      updateExpiryEstimate();
      $("#food-name").focus();
    } else {
      nutritionSource = null;
      setServingUnits(null); // typing it in: all units again
      setBarcodeStatus(
        "We couldn't find that product. You can type in the details yourself.",
        { tone: "error" },
      );
      $("#food-name").focus();
    }
  } catch (error) {
    if (error.name === "AbortError") return;
    setBarcodeStatus(
      "Couldn't reach the food database. Check your internet connection and try again.",
      { tone: "error" },
    );
  } finally {
    if (barcodeLookupController === controller) {
      barcodeLookupController = null;
      $("#barcode-lookup").disabled = false;
    }
  }
}

// --- Expiry estimate -----------------------------------------------------------
// Fills the expiry date from the USDA FoodKeeper storage times
// (data/shelf-life.json) based on the food's name and where it's stored.
// Only fills an empty date or one it filled itself; a date the user typed
// (or the one already saved on an item) is never replaced.
let shelfLifePromise = null;
function loadShelfLife() {
  shelfLifePromise ??= fetch("./data/shelf-life.json")
    .then((response) => response.json())
    .then((data) => data.foods)
    .catch(() => {
      shelfLifePromise = null; // try again next time
      return [];
    });
  return shelfLifePromise;
}

function foodLabel(food) {
  return food.subtitle ? `${food.name} (${food.subtitle})` : food.name;
}

async function updateExpiryEstimate() {
  const name = $("#food-name").value.trim();
  const field = $('[name="expiryDate"]');
  const hint = $("#expiry-hint");
  const ours = !field.value || field.dataset.autofill === "true";
  const clearOurs = () => {
    if (field.dataset.autofill === "true") field.value = "";
    delete field.dataset.autofill;
    field.classList.remove("is-estimated");
  };
  if (!name) {
    clearOurs();
    hint.textContent = "";
    return;
  }
  const foods = await loadShelfLife();
  if ($("#food-name").value.trim() !== name) return; // typed on meanwhile
  const storageField = $("#food-storage");
  const storageGuessed = storageField.dataset.autofill === "true";
  const result = estimateExpiry(foods, {
    name,
    hint: lookupCategoryText,
    category: $("#food-category").value,
    // A storage the form guessed counts as "Other", so the estimate can pick
    // where the food really keeps best. One the user chose is kept.
    storage: storageGuessed ? "other" : storageField.value,
  });
  // Fresh fruit and veg the name guess didn't recognise ("Mango") -> Produce.
  if (result?.food?.category === "Produce" && $("#food-category").value === "Other")
    $("#food-category").value = "Produce";
  if (!result) {
    if (ours) clearOurs();
    hint.textContent = "";
    return;
  }
  const label = result.food ? foodLabel(result.food) : "this product";
  const where = PLACE_LABELS[result.place];
  if (result.status === "estimated") {
    if (ours) {
      field.value = result.expiryDate;
      field.dataset.autofill = "true";
      field.classList.add("is-estimated");
      // Storage was "Other" or a guess: switch it to where the estimate assumes.
      if (storageGuessed || storageField.value === "other") storageField.value = result.place;
    }
    hint.textContent = `${ours ? "Estimated: " : ""}${label} keeps ${describeDays(result.days)} ${where} (USDA FoodKeeper). If the package has a date, use that instead.`;
    return;
  }
  if (ours) clearOurs();
  if (result.status === "package")
    hint.textContent = `For ${label}, use the date on the package (USDA FoodKeeper).`;
  else if (result.status === "indefinite")
    hint.textContent = `${label} keeps indefinitely ${where} (USDA FoodKeeper).`;
  else if (result.status === "wrong-place") {
    const better = result.better
      .map((b) => `${describeDays(b.days)} ${PLACE_LABELS[b.place]}`)
      .join(" or ");
    hint.textContent = `USDA FoodKeeper doesn't recommend keeping ${label} ${where}.${better ? ` It keeps ${better}.` : ""}`;
  } else
    hint.textContent = !result.food
      ? "Use the date on the package."
      : result.food.category === "Produce"
        ? `USDA FoodKeeper has no storage time for ${label}.`
        : `No storage time for ${label}. Use the date on the package.`;
}

$("#food-storage").addEventListener("change", (event) => {
  delete event.target.dataset.autofill; // the user's choice now
  updateExpiryEstimate();
});
$("#food-category").addEventListener("change", updateExpiryEstimate);
$('[name="expiryDate"]').addEventListener("input", (event) => {
  delete event.target.dataset.autofill;
  event.target.classList.remove("is-estimated");
});

// Serving size or unit changed after a lookup -> work out calories for the
// new serving, unless the user has typed their own calories.
function recalculateCalories() {
  const caloriesField = $('[name="calories"]');
  if (!nutritionSource) return;
  if (caloriesField.value && caloriesField.dataset.autofill !== "true") return;
  const calories = caloriesFor(
    $('[name="servingSize"]').value,
    $("#serving-unit").value,
    nutritionSource.per100,
    nutritionSource.serving,
  );
  caloriesField.value = calories ?? "";
  caloriesField.classList.toggle("is-estimated", calories !== null);
  caloriesField.dataset.autofill = "true";
}
$('[name="servingSize"]').addEventListener("input", recalculateCalories);
$("#serving-unit").addEventListener("change", (event) => {
  const servingField = $('[name="servingSize"]');
  if (scanUnits && servingField.value) {
    // After a scan: same serving, different unit (1 tbsp -> 15 ml).
    const converted = convertAmount(
      servingField.value,
      shownServingUnit,
      event.target.value,
      nutritionSource?.serving,
    );
    if (converted !== null) servingField.value = converted;
  } else recalculateCalories();
  shownServingUnit = event.target.value;
});

$("#barcode-lookup").addEventListener("click", () => lookUpBarcode());
// Enter in the barcode box looks it up instead of submitting the form.
$("#barcode-input").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  lookUpBarcode();
});

$("#barcode-scan").hidden = !cameraAvailable;
$("#barcode-scan").addEventListener("click", async () => {
  stopBarcodeScan();
  const controller = new AbortController();
  barcodeScanController = controller;
  $("#barcode-camera").hidden = false;
  setBarcodeStatus("Starting the camera…");
  try {
    const video = $("#barcode-video");
    const scanning = scanBarcode(video, { signal: controller.signal });
    video.addEventListener("playing", () => setBarcodeStatus(""), { once: true });
    const code = await scanning;
    stopBarcodeScan();
    $("#barcode-scan").focus();
    await lookUpBarcode(code);
  } catch (error) {
    if (error.name === "AbortError") {
      // Stopped by the user or by closing the form. If a new scan replaced
      // this one, leave its status alone.
      if (!barcodeScanController) setBarcodeStatus("");
      return;
    }
    if (barcodeScanController === controller) stopBarcodeScan();
    if (error.name === "NotAllowedError") {
      setBarcodeStatus(
        "Camera access was blocked. Allow the camera in your browser, or type the barcode instead.",
        { tone: "error" },
      );
    } else if (error.name === "NotFoundError") {
      setBarcodeStatus("No camera found. Type the barcode instead.", { tone: "error" });
    } else {
      setBarcodeStatus("The scanner couldn't start. Type the barcode instead.", {
        tone: "error",
      });
    }
  }
});
$("#barcode-cancel").addEventListener("click", () => {
  stopBarcodeScan();
  $("#barcode-scan").focus();
});
// Closing the form (Cancel, ×, Escape or saving) turns the camera off.
$("#ingredient-dialog").addEventListener("close", resetBarcode);

// The native number-input spinner is too small to tap reliably, so the
// quantity field gets its own +/- buttons instead.
document.querySelectorAll(".qty-step").forEach((button) => {
  button.addEventListener("click", () => {
    const input = button.parentElement.querySelector('[name="quantity"]');
    const min = Number(input.min) || 0.1;
    const next = Math.max(min, Number(input.value || 0) + Number(button.dataset.step));
    input.value = Math.round(next * 10) / 10;
  });
});
// --- Dark mode -------------------------------------------------------------
// The inline script in index.html sets data-theme on load; this keeps the
// settings switch in sync and saves the user's choice.
const themeKey = "cookitup-theme";
const darkModeToggle = $("#dark-mode-toggle");
const sidebarThemeToggle = $("#sidebar-theme-toggle");

function applyTheme(theme, { animate = false } = {}) {
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-transition");
    setTimeout(() => root.classList.remove("theme-transition"), 300);
  }
  root.dataset.theme = theme;
  darkModeToggle.checked = theme === "dark";
  sidebarThemeToggle.classList.toggle("is-dark", theme === "dark");
  const nextThemeLabel = theme === "dark" ? "Turn on light mode" : "Turn on dark mode";
  sidebarThemeToggle.setAttribute("aria-label", nextThemeLabel);
  sidebarThemeToggle.title = nextThemeLabel;
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  $('meta[name="theme-color"]').setAttribute("content", bg);
}

function savedTheme() {
  try {
    return localStorage.getItem(themeKey);
  } catch {
    return null;
  }
}

applyTheme(savedTheme() === "light" ? "light" : "dark");

darkModeToggle.addEventListener("change", () => {
  setTheme(darkModeToggle.checked ? "dark" : "light");
});

function setTheme(theme) {
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    // Storage can be blocked (private mode); the theme still applies for now.
  }
  applyTheme(theme, { animate: true });
}

sidebarThemeToggle.addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

buildPreferenceOptions();
$(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  focusPageHeading();
});
$("#preferences-page").addEventListener("change", (event) => {
  const input = event.target.closest("[data-pref-kind]");
  if (!input) return;
  const list = state.prefs[input.dataset.prefKind];
  state.prefs[input.dataset.prefKind] = input.checked
    ? [...list, input.value]
    : list.filter((id) => id !== input.value);
  savePreferences();
  render();
});
// "Something else?" allergies.
function setCustomAllergyHint(message, tone = "") {
  const hint = $("#custom-allergy-hint");
  hint.textContent = message.charAt(0).toUpperCase() + message.slice(1);
  hint.className = `custom-allergy-hint${tone ? ` custom-allergy-hint--${tone}` : ""}`;
}
$("#custom-allergy-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("#custom-allergy-input");
  const term = cleanCustomAllergy(input.value);
  if (!/[a-z0-9]/.test(term)) {
    setCustomAllergyHint("Type the food you're allergic to, e.g. kiwi.", "error");
    input.focus();
    return;
  }
  const builtIn = builtInAllergenFor(term);
  if (builtIn) {
    // One of the checkboxes above already covers it, and catches more.
    if (!state.prefs.allergies.includes(builtIn))
      state.prefs.allergies = [...state.prefs.allergies, builtIn];
    setCustomAllergyHint(
      `${allergenLabel(builtIn)} is in the list above, so it's been turned on. It also catches related ingredients.`,
      "success",
    );
  } else {
    const list = state.prefs.customAllergies ?? [];
    if (list.includes(term)) {
      setCustomAllergyHint(`${term} is already in your list.`, "error");
      input.select();
      return;
    }
    if (list.length >= CUSTOM_ALLERGY_LIMIT) {
      setCustomAllergyHint(`You can add up to ${CUSTOM_ALLERGY_LIMIT}. Remove one first.`, "error");
      return;
    }
    state.prefs.customAllergies = [...list, term];
    setCustomAllergyHint(`Recipes with ${term} are now hidden.`, "success");
  }
  input.value = "";
  savePreferences();
  render();
  input.focus();
});
$("#custom-allergy-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-allergy]");
  if (!button) return;
  const term = button.dataset.removeAllergy;
  state.prefs.customAllergies = (state.prefs.customAllergies ?? []).filter((item) => item !== term);
  savePreferences();
  render();
  setCustomAllergyHint(`${term} removed.`);
  $("#custom-allergy-input").focus();
});

$("#recipe-pick-search").addEventListener("input", renderRecipePickList);
$("#mealplan-strip").addEventListener("scroll", updateMealPlanMonth, { passive: true });
$("#mealplan-prev").addEventListener("click", () => {
  const strip = $("#mealplan-strip");
  strip.scrollBy({ left: -strip.clientWidth, behavior: "smooth" });
});
$("#mealplan-next").addEventListener("click", () => {
  const strip = $("#mealplan-strip");
  strip.scrollBy({ left: strip.clientWidth, behavior: "smooth" });
});
$("#mealplan-today").addEventListener("click", () => {
  selectedMealDate = todayISO();
  renderMealPlan();
  $("#mealplan-strip").scrollTo({ left: 0, behavior: "smooth" });
});
$("#recipe-pick-cal").addEventListener("click", (event) => {
  if (!recipePickTarget) return;
  if (event.target.closest("[data-recipe-pick-cal-toggle]")) {
    recipePickCalOpen = !recipePickCalOpen;
    if (recipePickCalOpen) recipePickMonth = recipePickTarget.day.slice(0, 7);
    renderRecipePickCalendar();
    $("[data-recipe-pick-cal-toggle]")?.focus();
    return;
  }
  const dayButton = event.target.closest("[data-recipe-pick-day]");
  if (dayButton && !dayButton.disabled) {
    // Picking a day closes the calendar again.
    recipePickTarget.day = dayButton.dataset.recipePickDay;
    recipePickCalOpen = false;
    renderRecipePicker();
    $("[data-recipe-pick-cal-toggle]")?.focus();
    return;
  }
  const monthButton = event.target.closest("[data-recipe-pick-month]");
  if (monthButton && !monthButton.disabled) {
    const [year, month] = recipePickMonth.split("-").map(Number);
    const next = new Date(year, month - 1 + Number(monthButton.dataset.recipePickMonth), 1);
    recipePickMonth = localISO(next).slice(0, 7);
    renderRecipePickCalendar();
    $(`[data-recipe-pick-month="${monthButton.dataset.recipePickMonth}"]`)?.focus();
  }
});
$("#recipe-pick-dialog").addEventListener("close", () => {
  recipePickTarget = null;
  recipePreviewId = null;
});
$("#clear-preferences").addEventListener("click", () => {
  state.prefs = emptyPreferences();
  setCustomAllergyHint("Recipes with these words in an ingredient are hidden too.");
  savePreferences();
  render();
  $("[data-pref-kind]").focus(); // the button is now disabled
  showToast("Preferences cleared.");
});

// Servings +/− in the recipe dialog. Each click redraws the amounts.
$("#recipe-dialog").addEventListener("click", (event) => {
  const step = event.target.closest("[data-servings-step]");
  if (!step || !servingsView) return;
  const next = servingsView.count + Number(step.dataset.servingsStep);
  servingsView.count = Math.min(MAX_SERVINGS, Math.max(1, next));
  updateServings();
  // At 1 (or the max) the button just pressed gets disabled; move focus to the
  // other one so keyboard users aren't dropped back to the top of the page.
  if (step.disabled)
    $(`[data-servings-step="${-Number(step.dataset.servingsStep)}"]`).focus();
});
$("#recipe-dialog").addEventListener("close", () => {
  servingsView = null;
  currentRecipe = null;
  screenWakeLock.disable();
});

// Print button in the recipe dialog.
$("#recipe-dialog").addEventListener("click", (event) => {
  if (event.target.closest('[data-action="print-recipe"]')) window.print();
});

// --- Printing a recipe ------------------------------------------------------
// The open recipe is copied into #print-area just before printing (from the
// Print button or Ctrl/Cmd+P), and the print stylesheet shows only that copy.
// Copying keeps the amounts for the servings currently picked.
function preparePrint() {
  const area = $("#print-area");
  if (!currentRecipe || !$("#recipe-dialog").open) {
    document.body.classList.remove("printing-recipe");
    area.replaceChildren();
    return;
  }
  const content = $("#recipe-detail .recipe-content").cloneNode(true);
  content
    .querySelectorAll(".servings-control, .recipe-actions, .recipe-detail-actions, button")
    .forEach((element) => element.remove());
  // The Gemini swap panel: print only swaps that were already suggested.
  const swaps = content.querySelector(".ai-substitution-panel");
  if (swaps && !swaps.querySelector(".ai-substitution-results li")) swaps.remove();
  else swaps?.querySelectorAll(":scope > p").forEach((element) => element.remove());
  const servings = servingsView?.count ?? Number(currentRecipe.servings || 0);
  const meta = document.createElement("p");
  meta.className = "print-meta";
  meta.textContent = [
    currentRecipe.time && `${currentRecipe.time} minutes`,
    servings && `${servings} ${servings === 1 ? "serving" : "servings"}`,
    currentRecipe.calories &&
      `${formatNumber(Math.round(currentRecipe.calories))} kcal per serving`,
  ]
    .filter(Boolean)
    .join("  ·  ");
  content.querySelector(".recipe-summary h2")?.after(meta);
  area.replaceChildren(content);
  document.body.classList.add("printing-recipe");
}
window.addEventListener("beforeprint", preparePrint);
window.addEventListener("afterprint", () => {
  document.body.classList.remove("printing-recipe");
  $("#print-area").replaceChildren();
});

// --- My recipes --------------------------------------------------------------
// Recipes people add themselves (homemade or imported from a web page),
// saved per household profile in this browser. Save to file / Load file
// keep a copy on the computer or move them to another device.
function loadMyRecipes() {
  try {
    return loadProfileRecipes(localStorage, state.activeAccountId);
  } catch {
    return [];
  }
}
// Returns false if the browser refused (usually storage is full of photos).
function saveMyRecipes() {
  try {
    saveProfileRecipes(localStorage, state.activeAccountId, state.myRecipes);
    return true;
  } catch {
    showToast("Couldn't save: browser storage is full. Remove a photo or save your recipes to a file.");
    return false;
  }
}
// The recipe list is the profile's own recipes, then the built-in ones.
function refreshRecipeList() {
  state.recipes = [...(state.myRecipes || []), ...(state.baseRecipes || [])];
}
function sourceSite(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "the web";
  }
}

function renderMyRecipes() {
  const list = $("#my-recipes-list");
  if (!list) return;
  const mine = state.myRecipes || [];
  $("#my-recipes-caption").textContent = mine.length
    ? `${mine.length} saved in ${state.profile.name}'s profile. They also show in Recipe ideas below.`
    : `Save your own recipes or ones from the web. They're kept in ${state.profile.name}'s profile.`;
  $("#save-recipe-file").disabled = mine.length === 0;
  list.innerHTML = mine
    .map((recipe) => {
      const match = recipeMatch(recipe);
      return recipeCardHtml({
        recipe,
        ...match,
        expiring: expiringItemsUsed(match.hits, state.inventory),
        diet: checkRecipe(recipe, state.prefs),
      });
    })
    .join("");
}

// The form, for a new recipe, an imported draft or editing a saved one.
let editingRecipeId = null;
let recipeFormDraft = { source: "homemade", sourceUrl: null, author: null, video: null, image: "" };

function setRecipePhoto(image) {
  image = isSafeImage(image) ? image : "";
  recipeFormDraft.image = image;
  const preview = $("#recipe-photo-preview");
  preview.style.backgroundImage = image ? `url('${image}')` : "";
  preview.classList.toggle("has-photo", Boolean(image));
  $("#recipe-photo-remove").hidden = !image;
}

function openRecipeForm(recipe = null, { draft = null } = {}) {
  const form = $("#recipe-form");
  form.reset();
  $("#recipe-form-error").textContent = "";
  const source = recipe ?? draft;
  editingRecipeId = recipe?.id ?? null;
  recipeFormDraft = {
    source: source?.source === "web" ? "web" : "homemade",
    sourceUrl: source?.sourceUrl ?? null,
    author: source?.author || null,
    video: cleanVideo(source?.video),
    image: "",
  };
  $("#recipe-form-title").textContent = recipe ? "Edit recipe" : draft ? "Check the imported recipe" : "New recipe";
  $("#recipe-form-source").textContent = recipeFormDraft.video
    ? `From ${recipeFormDraft.author || "TikTok"}. Check the details, then save. Steps can stay empty: the video plays next to the recipe.`
    : recipeFormDraft.sourceUrl
    ? `From ${sourceSite(recipeFormDraft.sourceUrl)}. Check the details, then save.`
    : "Ingredients like “2 cups flour” are matched to your pantry and scale with servings.";
  $("#recipe-form-delete").hidden = !recipe;
  $("#recipe-category-suggestions").innerHTML = [...new Set(state.recipes.map((r) => r.category))]
    .map((category) => `<option value="${escapeHtml(category)}"></option>`)
    .join("");
  if (source) {
    form.elements.name.value = source.name ?? "";
    form.elements.time.value = source.time ?? "";
    form.elements.servings.value = source.servings ?? "";
    form.elements.calories.value = source.calories ?? "";
    form.elements.category.value = source.category === "My recipes" ? "" : (source.category ?? "");
    form.elements.description.value = source.description ?? "";
    form.elements.ingredients.value = (
      recipe ? ingredientLines(recipe, formatAmount) : (source.ingredientLines ?? source.ingredients ?? [])
    ).join("\n");
    form.elements.steps.value = (source.steps ?? []).join("\n");
  }
  setRecipePhoto(source?.image ?? "");
  $("#recipe-form-dialog").showModal();
  form.elements.name.focus();
}

// Shrinks a photo so it fits in browser storage (max 900px, JPEG).
async function photoToDataUrl(file) {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't a photo.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.82;
    let data = canvas.toDataURL("image/jpeg", quality);
    while (data.length > 250_000 && quality > 0.45) {
      quality -= 0.1;
      data = canvas.toDataURL("image/jpeg", quality);
    }
    return data;
  } catch {
    throw new Error("Couldn't read that photo. Try a JPEG or PNG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

$("#recipe-photo-input").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    setRecipePhoto(await photoToDataUrl(file));
    $("#recipe-form-error").textContent = "";
  } catch (error) {
    $("#recipe-form-error").textContent = error.message;
  }
});
$("#recipe-photo-remove").addEventListener("click", () => setRecipePhoto(""));

$("#recipe-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = Object.fromEntries(new FormData(form));
  let recipe;
  try {
    recipe = buildRecipe(
      { ...fields, image: recipeFormDraft.image },
      {
        id: editingRecipeId,
        source: recipeFormDraft.source,
        sourceUrl: recipeFormDraft.sourceUrl,
        author: recipeFormDraft.author,
        video: recipeFormDraft.video,
      },
    );
  } catch (error) {
    $("#recipe-form-error").textContent = error.message;
    return;
  }
  if (editingRecipeId) {
    storeRecipe(recipe, { replaceId: editingRecipeId });
    return;
  }
  // The same link, or nearly the same recipe from the same creator, doesn't
  // get a second card: ask which version to keep.
  const duplicate = findDuplicateRecipe(recipe, state.myRecipes);
  if (duplicate) {
    askWhichToKeep(duplicate, recipe);
    return;
  }
  if (state.myRecipes.length >= MY_RECIPE_LIMITS.recipes) {
    $("#recipe-form-error").textContent = `A profile can hold up to ${MY_RECIPE_LIMITS.recipes} recipes. Save some to a file and remove them first.`;
    return;
  }
  storeRecipe(recipe);
});

// Saves a recipe, either as a new card or in place of an existing one (which
// keeps its id, so favorites and the meal plan still point at it).
function storeRecipe(recipe, { replaceId = null } = {}) {
  const previous = state.myRecipes;
  if (replaceId) {
    recipe = { ...recipe, id: replaceId };
    state.myRecipes = state.myRecipes.map((item) => (item.id === replaceId ? recipe : item));
  } else {
    state.myRecipes = [recipe, ...state.myRecipes];
  }
  if (!saveMyRecipes()) {
    state.myRecipes = previous;
    $("#recipe-form-error").textContent = "Browser storage is full. Try a smaller photo or none.";
    return false;
  }
  refreshRecipeList();
  $("#recipe-form-dialog").close();
  render();
  showToast(replaceId ? `${recipe.name} updated.` : `${recipe.name} saved to My recipes.`);
  return true;
}

function duplicateSummary(recipe) {
  const from = recipe.author || (recipe.sourceUrl ? sourceSite(recipe.sourceUrl) : "You");
  return `${recipe.ingredients.length} ingredients · ${recipe.steps.length} step${recipe.steps.length === 1 ? "" : "s"} · ${from}`;
}

function askWhichToKeep({ recipe: saved, reason }, incoming) {
  const dialog = $("#duplicate-recipe-dialog");
  $("#duplicate-recipe-title").textContent =
    reason === "same-link" ? "You've already saved this recipe" : "This looks like one you've saved";
  $("#duplicate-recipe-message").textContent =
    reason === "same-link"
      ? `“${saved.name}” came from the same link. Which version do you want to keep?`
      : `“${saved.name}” is very close and from the same ${saved.author || saved.sourceUrl ? "creator" : "kitchen (yours)"}. Which version do you want to keep?`;
  // The same link is the same recipe; a close match might not be.
  $("#duplicate-keep-both").hidden = reason === "same-link";
  $("#duplicate-saved-name").textContent = saved.name;
  $("#duplicate-saved-meta").textContent = duplicateSummary(saved);
  $("#duplicate-new-name").textContent = incoming.name;
  $("#duplicate-new-meta").textContent = duplicateSummary(incoming);
  dialog.returnValue = "";
  dialog.addEventListener(
    "close",
    () => {
      if (dialog.returnValue === "keep-new") {
        storeRecipe(incoming, { replaceId: saved.id });
      } else if (dialog.returnValue === "keep-both") {
        if (state.myRecipes.length >= MY_RECIPE_LIMITS.recipes) {
          $("#recipe-form-error").textContent = `A profile can hold up to ${MY_RECIPE_LIMITS.recipes} recipes. Save some to a file and remove them first.`;
        } else {
          storeRecipe(incoming);
        }
      } else if (dialog.returnValue === "keep-saved") {
        $("#recipe-form-dialog").close();
        showToast(`Kept your saved ${saved.name}.`);
      }
      // "Go back" leaves the form open to change things.
    },
    { once: true },
  );
  dialog.showModal();
}

document.querySelectorAll("[data-close-recipe-form]").forEach((button) =>
  button.addEventListener("click", () => $("#recipe-form-dialog").close()),
);

// Deleting: asks first, then also clears it from favorites and the meal plan.
$("#recipe-form-delete").addEventListener("click", () => {
  const recipe = state.myRecipes.find((item) => item.id === editingRecipeId);
  if (!recipe) return;
  const dialog = $("#confirm-delete-dialog");
  const eyebrow = dialog.querySelector(".eyebrow");
  const oldEyebrow = eyebrow.textContent;
  eyebrow.textContent = "MY RECIPES";
  $("#confirm-delete-message").textContent = `${recipe.name} will be deleted from this profile. This can't be undone unless you saved it to a file.`;
  dialog.returnValue = "";
  dialog.addEventListener(
    "close",
    () => {
      eyebrow.textContent = oldEyebrow;
      if (dialog.returnValue !== "confirm") return;
      state.myRecipes = state.myRecipes.filter((item) => item.id !== recipe.id);
      saveMyRecipes();
      state.favorites.recipes = state.favorites.recipes.filter((id) => id !== recipe.id);
      saveFavorites();
      // Take it out of every planned meal (the plan is { date: { meal: id } }).
      for (const [iso, meals] of Object.entries(state.mealPlan)) {
        mealPlanMeals.forEach(({ key }) => {
          if (meals?.[key] === recipe.id) meals[key] = null;
        });
        if (mealPlanMeals.every(({ key }) => !meals?.[key])) delete state.mealPlan[iso];
      }
      saveMealPlan();
      refreshRecipeList();
      $("#recipe-form-dialog").close();
      render();
      showToast(`${recipe.name} deleted.`);
    },
    { once: true },
  );
  dialog.showModal();
});

document.addEventListener("click", (event) => {
  const edit = event.target.closest("[data-edit-my-recipe]");
  if (!edit) return;
  const recipe = state.myRecipes.find((item) => item.id === edit.dataset.editMyRecipe);
  if (!recipe) return;
  if ($("#recipe-dialog").open) $("#recipe-dialog").close();
  openRecipeForm(recipe);
});
$("#new-recipe").addEventListener("click", () => openRecipeForm());

// Import from a link: the server reads the page, then the form opens with
// what it found so it can be checked before saving.
let importController = null;
// For a TikTok link whose caption the server couldn't get, the caption box
// appears; importing again with it empty saves just the video.
let captionAskedFor = null;
function showCaptionField(show) {
  $("#import-caption-field").hidden = !show;
}
$("#import-recipe-link").addEventListener("click", () => {
  $("#import-link-form").reset();
  captionAskedFor = null;
  showCaptionField(false);
  setImportStatus("");
  $("#import-link-dialog").showModal();
  $("#import-link-form").elements.url.focus();
});
function setImportStatus(message, tone = "") {
  const status = $("#import-link-status");
  status.className = `barcode-status${tone ? ` barcode-status--${tone}` : ""}`;
  status.textContent = message;
}
document.querySelectorAll("[data-close-import]").forEach((button) =>
  button.addEventListener("click", () => $("#import-link-dialog").close()),
);
$("#import-link-dialog").addEventListener("close", () => {
  importController?.abort();
  importController = null;
  $("#import-link-submit").disabled = false;
});
$("#import-link-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const raw = event.currentTarget.elements.url.value.trim();
  const caption = event.currentTarget.elements.caption.value.trim();
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) throw new Error();
  } catch {
    setImportStatus("Paste the full address of a recipe page, starting with https://", "error");
    return;
  }
  importController?.abort();
  const controller = new AbortController();
  importController = controller;
  $("#import-link-submit").disabled = true;
  setImportStatus(caption ? "Reading the caption…" : `Reading ${sourceSite(url.href)}…`);
  try {
    const { recipe, needsCaption } = await importRecipeFromUrl(url.href, caption);
    if (controller.signal.aborted) return;
    if (needsCaption && captionAskedFor !== url.href) {
      captionAskedFor = url.href;
      showCaptionField(true);
      setImportStatus(
        "TikTok didn't share this video's caption. Paste it below and press Import again, or press Import with it empty to fill in the recipe yourself while the video plays.",
        "note",
      );
      $("#import-link-form").elements.caption.focus();
      return;
    }
    // A cover picture from TikTok is shrunk to fit in browser storage.
    if (recipe.image?.startsWith("data:")) {
      try {
        recipe.image = await photoToDataUrl(await (await fetch(recipe.image)).blob());
      } catch {
        recipe.image = "";
      }
    }
    if (controller.signal.aborted) return;
    $("#import-link-dialog").close();
    openRecipeForm(null, { draft: { ...recipe, source: "web", sourceUrl: recipe.sourceUrl || url.href } });
  } catch (error) {
    if (controller.signal.aborted) return;
    setImportStatus(
      error.code === "NETWORK_ERROR"
        ? "Importing needs the CookItUp server. Start it (cd Server, then npm run dev) and try again."
        : error.message || "Couldn't import that page.",
      "error",
    );
  } finally {
    if (importController === controller) {
      importController = null;
      $("#import-link-submit").disabled = false;
    }
  }
});

// Save to file / Load file.
$("#save-recipe-file").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(recipeFile(state.myRecipes, state.profile.name), null, 2)], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `cookitup-recipes-${state.profile.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "profile"}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast(`${state.myRecipes.length} recipe${state.myRecipes.length === 1 ? "" : "s"} saved to a file.`);
});
$("#load-recipe-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    const { recipes, skipped } = readRecipeFile(await file.text());
    const previous = state.myRecipes;
    const result = mergeRecipes(state.myRecipes, recipes);
    state.myRecipes = result.recipes;
    if (!saveMyRecipes()) {
      state.myRecipes = previous;
      return;
    }
    refreshRecipeList();
    render();
    const parts = [`${result.added} recipe${result.added === 1 ? "" : "s"} added`];
    if (recipes.length - result.added) parts.push(`${recipes.length - result.added} already saved`);
    if (skipped) parts.push(`${skipped} couldn't be read`);
    showToast(`${parts.join(", ")}.`);
  } catch (error) {
    showToast(error.message);
  }
});

const initialPage = location.hash.slice(1);
loadData().then(() => {
  if (
    [
      "dashboard",
      "inventory",
      "recipes",
      "settings",
      "preferences",
      "shopping",
      "mealplan",
      "favorites",
    ].includes(initialPage)
  )
    setPage(initialPage);
});


