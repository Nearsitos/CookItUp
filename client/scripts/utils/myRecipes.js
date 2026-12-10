// "My recipes": recipes a person adds themselves, typed in (homemade) or
// imported from a website. They use the same shape as the built-in recipes
// (see data/recipes.json) so everything else works on them: pantry match,
// allergy flags, servings, expiry-first ordering, favorites and printing.
//
//   { id, name, image, time, servings, calories, category, description,
//     ingredients: ["Flour", ...],            // names, matched to the pantry
//     amounts: { Flour: { quantity, unit } }, // for scaling servings
//     steps: [...], mine: true, source: "homemade" | "web", sourceUrl? }

export const LIMITS = {
  name: 120,
  category: 40,
  description: 500,
  line: 200, // one ingredient
  step: 600,
  ingredients: 60,
  steps: 40,
  recipes: 200, // per profile
  author: 80,
};

const UNICODE_FRACTIONS = { "¼": 0.25, "½": 0.5, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };

// Unit words -> how they're stored. Counts like "clove" stay part of the
// amount ("2 cloves garlic" -> 2 clove, garlic).
const UNITS = [
  [/^(cups?|c)$/, "cup"],
  [/^(tablespoons?|tbsps?|tbs|tbl|T)$/, "tbsp"],
  [/^(teaspoons?|tsps?|t)$/, "tsp"],
  [/^(fl\.?\s*oz|fluid\s+ounces?)$/, "fl oz"],
  [/^(ounces?|oz)$/, "oz"],
  [/^(pounds?|lbs?|ibs)$/, "lb"], // "Ibs" is a common typo
  [/^(grams?|g|gr)$/, "g"],
  [/^(kilograms?|kgs?)$/, "kg"],
  [/^(millilit(?:er|re)s?|ml)$/, "ml"],
  [/^(lit(?:er|re)s?|l)$/, "l"],
  [/^(cloves?)$/, "clove"],
  [/^(cans?)$/, "can"],
  [/^(slices?)$/, "slice"],
  [/^(pinch(?:es)?)$/, "pinch"],
  [/^(dash(?:es)?)$/, "dash"],
  [/^(sticks?)$/, "stick"],
  [/^(packages?|pkgs?)$/, "package"],
  [/^(bunch(?:es)?)$/, "bunch"],
  [/^(handfuls?)$/, "handful"],
  [/^(heads?)$/, "head"],
  [/^(jars?)$/, "jar"],
  [/^(box(?:es)?)$/, "box"],
  [/^(bags?)$/, "bag"],
  [/^(sprigs?)$/, "sprig"],
];

function parseNumber(text) {
  let total = 0;
  for (const part of text.trim().split(/\s+/)) {
    if (UNICODE_FRACTIONS[part] !== undefined) total += UNICODE_FRACTIONS[part];
    else if (/^\d+\/\d+$/.test(part)) {
      const [top, bottom] = part.split("/").map(Number);
      total += bottom ? top / bottom : 0;
    } else {
      const unicode = part.match(/^(\d+)([¼½¾⅓⅔⅛])$/);
      total += unicode ? Number(unicode[1]) + UNICODE_FRACTIONS[unicode[2]] : Number(part.replace(",", "."));
    }
  }
  return Number.isFinite(total) && total > 0 ? total : null;
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const AMOUNT = new RegExp(
  "^((?:\\d+\\s+)?\\d+\\/\\d+|\\d+\\s+[¼½¾⅓⅔⅛]|\\d+[¼½¾⅓⅔⅛]|\\d+(?:[.,]\\d+)?|[¼½¾⅓⅔⅛])" + // 1 1/2, 1 ½, 1½, 1.5, ½
    "(?:\\s*(?:-|–|to)\\s*(?:\\d+\\/\\d+|\\d+(?:[.,]\\d+)?))?\\s*", // a range: 2-3, 2 to 3, 1/3-1/4
);

// An amount at the start of some text: "1 ½ tbsp of paste" ->
// { quantity: 1.5, unit: "tbsp", rest: "paste" }, or null.
function readAmount(text) {
  const amount = text.match(AMOUNT);
  if (!amount) return null;
  const quantity = parseNumber(amount[1]);
  if (quantity === null) return null;
  let rest = text.slice(amount[0].length);
  let unit = null;
  const unitWord = rest.match(/^(fl\.?\s*oz|fluid\s+ounces?|[A-Za-z]+\.?)(?:\s+|$)/);
  if (unitWord) {
    const word = unitWord[1].replace(/\.$/, "");
    const found = UNITS.find(([pattern]) => pattern.test(word) || pattern.test(word.toLowerCase()));
    if (found) {
      unit = found[1];
      rest = rest.slice(unitWord[0].length).replace(/^of\s+/i, "");
    }
  }
  // "1/2 a red onion" -> "red onion"
  return { quantity, unit, rest: rest.trim().replace(/^(?:a|an)\s+(?=\S)/i, "") };
}

// An amount written after the name: "Garlic (5 cloves)", "Garlic - 5 cloves",
// "Garlic: 5 cloves" or "Heavy cream 2 cups". Returns { name, quantity,
// unit } or null.
function trailingAmount(text) {
  const shapes = [
    /^(.+?)\s*\(([^()]+)\)(?:\s*,.*)?$/, // Garlic (5 cloves), Mozzarella (8 oz), shredded
    /^(.+?)\s+[-–:]\s*(.+)$/, // Garlic - 5 cloves
    /^(.+?):\s*(.+)$/, // Garlic: 5 cloves
    /^(.+?)\s+((?:\d+\s+)?(?:\d+\/\d+|\d+(?:[.,]\d+)?|[¼½¾⅓⅔⅛])\s*[A-Za-z]+\.?)$/, // Heavy cream 2 cups
  ];
  for (const shape of shapes) {
    const match = text.match(shape);
    if (!match) continue;
    // A note after a comma inside the brackets isn't part of the amount:
    // "(2 cans, drained)".
    const found = readAmount(match[2].split(",")[0].trim());
    // Only a plain amount counts: "(2)", "(5 cloves)", "(2 cups grated)";
    // not "(I used the brand one)". Without brackets a unit is needed, so
    // "Chicken 65" stays a name.
    if (!found) continue;
    const bracketed = shape === shapes[0];
    const extra = found.rest.split(/\s+/).filter(Boolean);
    if (!found.unit && (!bracketed || extra.length)) continue;
    if (extra.length > 2) continue;
    return { name: match[1].trim(), quantity: found.quantity, unit: found.unit };
  }
  return null;
}

// "2 1/2 cups flour, sifted" -> { name: "Flour", quantity: 2.5, unit: "cup", text }
// "Garlic (5 cloves)" -> { name: "Garlic", quantity: 5, unit: "clove", text }
// "Salt and pepper to taste" -> { name: "Salt and pepper to taste", quantity: null, ... }
// The name is what's matched against the pantry, so notes after a comma or in
// brackets are left out of it.
export function parseIngredientLine(line) {
  const text = String(line ?? "").replace(/\s+/g, " ").trim().slice(0, LIMITS.line);
  const clean = text.replace(/^[-•*~]\s*/, "").replace(/\bhand\s+fulls?\b/gi, "handful");
  const leading = readAmount(clean);
  if (leading) {
    const name = capitalize(leading.rest.split(/,|\(|;/)[0].trim()) || capitalize(text);
    return { name, quantity: leading.quantity, unit: leading.unit, text };
  }
  const trailing = trailingAmount(clean.replace(/[.;,]$/, ""));
  if (trailing) {
    const name = capitalize(trailing.name.split(/,|\(|;/)[0].trim()) || capitalize(text);
    return { name, quantity: trailing.quantity, unit: trailing.unit, text };
  }
  const name = capitalize(clean.split(/,|\(|;/)[0].trim()) || capitalize(text);
  return { name, quantity: null, unit: null, text };
}

// An uploaded photo, or an https address that can't break out of CSS
// url('…'): no quotes, backslashes or spaces (brackets are fine inside the
// quotes, and many image addresses have them).
export function isSafeImage(image) {
  return (
    typeof image === "string" &&
    (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) ||
      /^https:\/\/[^\s'"<>\\]{1,1990}$/.test(image))
  );
}

// Turns form fields into a saved recipe. Throws an Error listing what's
// missing so the form can say so.
// A video to play with the recipe: only TikTok, by its numeric id.
export function cleanVideo(video) {
  return video?.provider === "tiktok" && /^\d{8,25}$/.test(String(video.id))
    ? { provider: "tiktok", id: String(video.id) }
    : null;
}

export function buildRecipe(
  fields,
  { id, source = "homemade", sourceUrl = null, author = null, video = null, now = Date.now() } = {},
) {
  const clip = cleanVideo(video);
  const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const lines = (value, max = LIMITS.line) =>
    (Array.isArray(value) ? value : String(value ?? "").split(/\r?\n/))
      .map((line) => text(line, max))
      .filter(Boolean);
  const number = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null;
  };

  const name = text(fields.name, LIMITS.name);
  const parsed = lines(fields.ingredients).slice(0, LIMITS.ingredients).map(parseIngredientLine);
  const steps = lines(fields.steps, LIMITS.step)
    .slice(0, LIMITS.steps)
    .map((step) => step.replace(/^(step\s*)?\d+[.):]\s*/i, ""))
    .filter(Boolean);
  const problems = [];
  if (!name) problems.push("a name");
  if (!parsed.length) problems.push("at least one ingredient");
  // A recipe with its video can leave the steps to the video.
  if (!steps.length && !clip) problems.push("at least one step");
  if (problems.length) throw new Error(`Add ${problems.join(", ")}.`);

  // Two lines with the same name (e.g. "Salt" twice) are kept once.
  const ingredients = [];
  const amounts = {};
  for (const item of parsed) {
    if (ingredients.includes(item.name)) continue;
    ingredients.push(item.name);
    if (item.quantity !== null) amounts[item.name] = { quantity: item.quantity, unit: item.unit };
  }
  const image = isSafeImage(fields.image) ? fields.image : "";
  const byline = text(author ?? fields.author, LIMITS.author);
  return {
    id: id || `my-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    image,
    time: number(fields.time),
    servings: number(fields.servings),
    calories: number(fields.calories),
    category: text(fields.category, LIMITS.category) || "My recipes",
    description: text(fields.description, LIMITS.description),
    ingredients,
    ...(Object.keys(amounts).length && { amounts }),
    steps,
    mine: true,
    source: source === "web" ? "web" : "homemade",
    ...(sourceUrl && { sourceUrl: String(sourceUrl).slice(0, 2000) }),
    ...(byline && { author: byline }),
    ...(clip && { video: clip }),
  };
}

// The ingredient lines for editing a saved recipe ("2 cup Flour").
export function ingredientLines(recipe, formatAmount) {
  return (recipe.ingredients || []).map((name) => {
    const amount = recipe.amounts?.[name];
    const shown = amount ? formatAmount(amount.quantity, amount.unit) : "";
    return shown ? `${shown} ${name}` : name;
  });
}

// --- Saving per profile ------------------------------------------------------
// Stored as { [profileId]: [recipe, ...] } under one browser storage key.
export const STORAGE_KEY = "cookitup-my-recipes";

// Re-checks a stored or loaded recipe; returns null if it isn't usable.
export function cleanStoredRecipe(recipe) {
  if (!recipe || typeof recipe !== "object") return null;
  try {
    return buildRecipe(
      {
        ...recipe,
        ingredients: ingredientLines(recipe, (quantity, unit) =>
          unit ? `${quantity} ${unit}` : String(quantity),
        ),
      },
      {
        id: typeof recipe.id === "string" && /^my-[\w-]{1,60}$/.test(recipe.id) ? recipe.id : undefined,
        source: recipe.source,
        sourceUrl: typeof recipe.sourceUrl === "string" && /^https?:\/\//.test(recipe.sourceUrl) ? recipe.sourceUrl : null,
        author: typeof recipe.author === "string" ? recipe.author : null,
        video: recipe.video,
      },
    );
  } catch {
    return null;
  }
}

export function readAllProfiles(storage) {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY));
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

export function loadProfileRecipes(storage, profileId) {
  const list = readAllProfiles(storage)[profileId];
  return Array.isArray(list) ? list.map(cleanStoredRecipe).filter(Boolean).slice(0, LIMITS.recipes) : [];
}

// Throws if the browser refuses (usually storage is full of photos).
export function saveProfileRecipes(storage, profileId, recipes) {
  const all = readAllProfiles(storage);
  all[profileId] = recipes;
  storage.setItem(STORAGE_KEY, JSON.stringify(all));
}

// --- Recipe files ------------------------------------------------------------
export function recipeFile(recipes, profileName = "") {
  return {
    app: "CookItUp",
    kind: "recipes",
    version: 1,
    profile: profileName,
    exportedAt: new Date().toISOString(),
    recipes,
  };
}

// Reads a recipe file (or a plain array of recipes). Returns
// { recipes, skipped } and throws if it isn't a recipe file at all.
export function readRecipeFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a CookItUp recipe file.");
  }
  const list = Array.isArray(data) ? data : data?.recipes;
  if (!Array.isArray(list)) throw new Error("That file isn't a CookItUp recipe file.");
  const recipes = list.map(cleanStoredRecipe);
  return { recipes: recipes.filter(Boolean), skipped: recipes.filter((r) => !r).length };
}

// --- Spotting the same recipe twice --------------------------------------------

// "https://www.site.com/recipes/x/?utm=1#top" -> "site.com/recipes/x"
export function sourceKey(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return "";
  }
}

// Who a recipe is from: its author if the page said, else the website,
// else "you" for homemade recipes.
export function creatorKey(recipe) {
  if (recipe.author) return `author:${recipe.author.toLowerCase().replace(/^@/, "").trim()}`;
  if (recipe.sourceUrl) return `site:${sourceKey(recipe.sourceUrl).split("/")[0]}`;
  return "homemade";
}

const NAME_FILLER = new Set(["the", "a", "an", "and", "with", "of", "my", "best", "easy", "recipe", "homemade", "style"]);
function wordSet(text) {
  return new Set(
    String(text)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .map((word) => word.replace(/s$/, ""))
      .filter((word) => word.length > 1 && !NAME_FILLER.has(word)),
  );
}
function similarity(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

// How alike two recipes are, from 0 to 1, by name and ingredients.
export function recipeSimilarity(a, b) {
  const names = similarity(wordSet(a.name), wordSet(b.name));
  const ingredients = similarity(
    new Set(a.ingredients.map((name) => name.toLowerCase())),
    new Set(b.ingredients.map((name) => name.toLowerCase())),
  );
  return { names, ingredients, score: (names + ingredients) / 2 };
}

// Finds a saved recipe that a new one would duplicate: the same link, or a
// very close recipe from the same creator. Close recipes from different
// creators (two people's shawarma) are not duplicates.
export function findDuplicateRecipe(candidate, saved, { ignoreId = null } = {}) {
  const link = candidate.sourceUrl ? sourceKey(candidate.sourceUrl) : "";
  const creator = creatorKey(candidate);
  let best = null;
  for (const recipe of saved) {
    if (recipe.id === ignoreId) continue;
    if (link && recipe.sourceUrl && sourceKey(recipe.sourceUrl) === link) {
      return { recipe, reason: "same-link" };
    }
    if (creatorKey(recipe) !== creator) continue;
    const { names, ingredients, score } = recipeSimilarity(candidate, recipe);
    // Mostly the same ingredients, or a close name and a good share of them.
    const close =
      ingredients >= 0.9 ||
      (ingredients >= 0.8 && names >= 0.25) ||
      (score >= 0.7 && ingredients >= 0.5 && names >= 0.4);
    if (close && (!best || score > best.score)) best = { recipe, reason: "similar", score };
  }
  return best && { recipe: best.recipe, reason: best.reason };
}

// Adds loaded recipes to a profile's list. A recipe that duplicates one
// already saved (or earlier in the file) is skipped; an id already in use
// gets a new one.
export function mergeRecipes(existing, incoming) {
  const ids = new Set(existing.map((r) => r.id));
  const kept = [...existing];
  const added = [];
  for (const recipe of incoming) {
    if (findDuplicateRecipe(recipe, kept)) continue;
    let { id } = recipe;
    while (ids.has(id)) id = `my-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    ids.add(id);
    const copy = { ...recipe, id };
    added.push(copy);
    kept.push(copy);
  }
  return { recipes: [...existing, ...added].slice(0, LIMITS.recipes), added: added.length };
}
