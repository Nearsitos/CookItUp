// client/scripts/dietary.js
// Dietary preferences: the diet and allergy options a user can pick, and the
// logic that checks a recipe against them. Loaded before app.js.
//
// How it works: every ingredient gets a set of "tags" (dairy, gluten, meat…).
// Allergies map straight onto tags; each diet lists the tags it rules out.
// Known starter ingredients are listed explicitly; anything else (ingredients
// users type in) falls back to keyword matching on the name.

export const DIETS = [
  {
    id: "vegetarian",
    label: "Vegetarian",
    hint: "No meat or fish",
    excludes: ["meat", "fish", "shellfish"],
  },
  {
    id: "vegan",
    label: "Vegan",
    hint: "No animal products",
    excludes: ["meat", "fish", "shellfish", "dairy", "eggs", "honey"],
  },
  {
    id: "pescatarian",
    label: "Pescatarian",
    hint: "Fish, but no meat",
    excludes: ["meat"],
  },
  {
    id: "gluten-free",
    label: "Gluten-free",
    hint: "No wheat, barley or rye",
    excludes: ["gluten"],
  },
  {
    id: "dairy-free",
    label: "Dairy-free",
    hint: "No milk, cheese or yogurt",
    excludes: ["dairy"],
  },
];

export const ALLERGENS = [
  { id: "peanuts", label: "Peanuts" },
  { id: "tree-nuts", label: "Tree nuts" },
  { id: "dairy", label: "Dairy" },
  { id: "eggs", label: "Eggs" },
  { id: "gluten", label: "Gluten / wheat" },
  { id: "soy", label: "Soy" },
  { id: "fish", label: "Fish" },
  { id: "shellfish", label: "Shellfish" },
  { id: "sesame", label: "Sesame" },
];

// Explicit tags for the ingredients CookItUp ships with.
const INGREDIENT_TAGS = {
  avocado: [],
  "baby spinach": [],
  bread: ["gluten"],
  chicken: ["meat"],
  eggs: ["eggs"],
  "feta cheese": ["dairy"],
  garlic: [],
  "greek yogurt": ["dairy"],
  lemon: [],
  onion: [],
  pasta: ["gluten"],
  rice: [],
  tomatoes: [],
};

// Fallback for anything not listed above. Word boundaries keep "eggplant"
// from counting as eggs.
const TAG_KEYWORDS = {
  dairy: /\b(milk|cheese|feta|parmesan|mozzarella|cheddar|yogh?urt|butter|cream|ghee)\b/,
  eggs: /\beggs?\b|mayonnaise|\bmayo\b/,
  gluten: /\bsoy sauce\b|\b(wheat|flour|bread|pasta|spaghetti|noodles?|couscous|barley|rye|tortillas?|crackers?|breadcrumbs?|seitan)\b/,
  meat: /\b(chicken|beef|pork|bacon|ham|turkey|lamb|sausages?|steak|salami|chorizo|prosciutto|duck|veal)\b/,
  fish: /\b(fish|salmon|tuna|cod|tilapia|trout|sardines?|anchov(y|ies)|halibut|mackerel)\b/,
  shellfish: /\b(shrimp|prawns?|crab|lobster|clams?|mussels?|oysters?|scallops?)\b/,
  peanuts: /\bpeanuts?\b/,
  "tree-nuts": /\b(almonds?|cashews?|walnuts?|pecans?|pistachios?|hazelnuts?|macadamias?)\b/,
  soy: /\b(soy|soya|tofu|tempeh|edamame|miso)\b/,
  sesame: /\b(sesame|tahini)\b/,
  honey: /\bhoney\b/,
};

// Plant-based look-alikes that would otherwise trip the dairy keywords.
const NOT_DAIRY = /\b(almond|oat|soy|coconut|rice|cashew) (milk|yogh?urt|cream)\b|\b(peanut|almond|cashew|cocoa|apple) butter\b/;

function ingredientTags(name) {
  const key = String(name || "").trim().toLowerCase();
  if (key in INGREDIENT_TAGS) return new Set(INGREDIENT_TAGS[key]);
  const tags = new Set();
  for (const [tag, pattern] of Object.entries(TAG_KEYWORDS)) {
    if (pattern.test(key)) tags.add(tag);
  }
  if (NOT_DAIRY.test(key)) tags.delete("dairy");
  return tags;
}

export function emptyPreferences() {
  return { diets: [], allergies: [], customAllergies: [] };
}

// --- Custom allergies ("Something else?") ---------------------------------
// Free-text allergies the list above doesn't cover, e.g. "kiwi" or "mustard".
// Matched as whole words, plurals included: "egg" doesn't flag eggplant,
// "strawberry" flags strawberries. Keep in step with the server copy in
// Server/services/geminiRecipeService.js.
export const CUSTOM_ALLERGY_LIMIT = 20;
export const CUSTOM_ALLERGY_MAX_LENGTH = 40;

function plainWords(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// "Strawberries" -> "strawberry", "peaches" -> "peach", "eggs" -> "egg"
function singularWord(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ches|shes|xes|oes)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

// The term a user typed, cleaned up for storing ("  Kiwis " -> "kiwis").
export function cleanCustomAllergy(term) {
  return String(term ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, CUSTOM_ALLERGY_MAX_LENGTH);
}

export function customAllergyPattern(term) {
  const words = plainWords(term).split(" ").filter(Boolean);
  if (!words.length) return null;
  const last = singularWord(words.at(-1));
  const lastPattern = last.endsWith("y") && last.length > 2
    ? `${last.slice(0, -1)}(?:y|ies)`
    : `${last}(?:s|es)?`;
  return new RegExp(`\\b${[...words.slice(0, -1), lastPattern].join(" ")}\\b`);
}

export function matchesCustomAllergy(term, ingredient) {
  return customAllergyPattern(term)?.test(plainWords(ingredient)) ?? false;
}

// Typed allergies that mean one of the options above get that option
// instead, since it catches more ("milk" -> Dairy also covers cheese and
// butter). Only general words: "shrimp" or "almonds" stay custom, so they
// don't hide every shellfish or tree-nut recipe.
const BUILT_IN_WORDS = {
  peanuts: ["peanut", "groundnut"],
  "tree-nuts": ["tree nut", "nut"],
  dairy: ["dairy", "milk", "lactose"],
  eggs: ["egg"],
  gluten: ["gluten", "wheat", "gluten wheat"],
  soy: ["soy", "soya", "soybean"],
  fish: ["fish"],
  shellfish: ["shellfish"],
  sesame: ["sesame"],
};
export function builtInAllergenFor(term) {
  const key = plainWords(term).split(" ").filter(Boolean).map(singularWord).join(" ");
  return Object.keys(BUILT_IN_WORDS).find((id) => BUILT_IN_WORDS[id].includes(key)) ?? null;
}

// Checks one recipe against the user's preferences.
// Returns which allergens it contains, which diets it breaks, and, per
// ingredient, what the problem is (for the notes in the recipe dialog).
export function checkRecipe(recipe, prefs) {
  const allergens = new Set();
  const dietConflicts = new Set();
  const ingredientNotes = new Map(); // ingredient -> { allergens, diets }

  for (const ingredient of recipe.ingredients) {
    const tags = ingredientTags(ingredient);
    const note = {
      // Custom allergies are listed by the words the user typed.
      allergens: [
        ...prefs.allergies.filter((allergy) => tags.has(allergy)),
        ...(prefs.customAllergies ?? []).filter((term) => matchesCustomAllergy(term, ingredient)),
      ],
      diets: prefs.diets.filter((dietId) =>
        DIETS.find((item) => item.id === dietId)?.excludes.some((tag) =>
          tags.has(tag),
        ),
      ),
    };
    note.allergens.forEach((id) => allergens.add(id));
    note.diets.forEach((id) => dietConflicts.add(id));
    if (note.allergens.length || note.diets.length)
      ingredientNotes.set(ingredient, note);
  }

  return {
    allergens: [...allergens],
    dietConflicts: [...dietConflicts],
    ingredientNotes,
    // Contains an allergen (red tags).
    hidden: allergens.size > 0,
    // Allergen-safe, but breaks a chosen diet (amber tags).
    flagged: allergens.size === 0 && dietConflicts.size > 0,
    // Fits every preference; only these show by default on Recipe ideas.
    fits: allergens.size === 0 && dietConflicts.size === 0,
  };
}

export function allergenLabel(id) {
  return ALLERGENS.find((item) => item.id === id)?.label.split(" /")[0] || id;
}
export function dietLabel(id) {
  return DIETS.find((item) => item.id === id)?.label || id;
}
