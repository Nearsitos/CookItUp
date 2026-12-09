// Estimates when food expires from the USDA FoodKeeper table
// (client/data/shelf-life.json, built by tools/build-shelf-life.js).
// FoodKeeper times are for unopened food from the day it's bought; the
// estimate uses the shorter end of the range to be on the safe side.

// "Tomatoes" -> "tomato", "Berries" -> "berry", "Eggs" -> "egg"
function singular(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ches|shes|xes|oes)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function words(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // jalapeño -> jalapeno
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(singular);
}

// Is the phrase's word sequence somewhere in the text's words?
function containsPhrase(textWords, phraseWords) {
  if (!phraseWords.length || phraseWords.length > textWords.length) return false;
  for (let i = 0; i + phraseWords.length <= textWords.length; i += 1)
    if (phraseWords.every((word, j) => textWords[i + j] === word)) return true;
  return false;
}

// CookItUp food types -> FoodKeeper categories, used to break ties
// ("lemon" is both a citrus fruit and a chiffon-pie flavour).
const CATEGORY_HINTS = {
  Produce: ["Produce"],
  Greens: ["Produce"],
  Dairy: ["Dairy Products & Eggs"],
  "Meats & Protein": ["Meat", "Poultry", "Seafood", "Vegetarian Proteins", "Dairy Products & Eggs"],
  Grains: ["Grains, Beans & Pasta", "Baked Goods"],
  Seasonings: ["Condiments, Sauces & Canned Goods", "Shelf Stable Foods"],
};

// Special forms of a food that should only match when the name says so:
// plain "Ham" shouldn't get canned ham's 6–9 months.
const SPECIAL_FORMS = ["cook", "canned", "can", "cooked", "homemade", "dried", "frozen", "leftover", "opened", "jar", "jarred", "smoked", "pickled", "stuffed", "baked", "mix", "mixes", "pie"];

// Extra words for foods FoodKeeper only covers under a broader entry, e.g.
// it has no "feta" but feta keeps like its soft cheeses (brie, goat), and
// frozen peas are under "Vegetables" (food purchased frozen).
const ALIASES = {
  feta: ["brie"],
  ricotta: ["brie"],
  "goat cheese": ["brie"],
  butternut: ["winter"],
  "acorn squash": ["winter"],
  "green bean": ["beans and peas"],
  "snap pea": ["beans and peas"],
  "snow pea": ["beans and peas"],
  jalapeno: ["hot peppers"],
  serrano: ["hot peppers"],
  habanero: ["hot peppers"],
  "bagged salad": ["bagged greens"],
  "salad mix": ["bagged greens"],
  "spring mix": ["bagged greens"],
};
// Only for food bought frozen: FoodKeeper lists frozen produce under
// "Vegetables" and "Fruits", not by name.
const FROZEN_ALIASES = {
  ...Object.fromEntries(
    ["pea", "corn", "green bean", "broccoli", "cauliflower", "spinach", "carrot", "mixed vegetable", "edamame", "okra", "brussels sprout"].map((w) => [w, ["vegetable"]]),
  ),
  ...Object.fromEntries(
    ["berry", "strawberry", "blueberry", "raspberry", "mango", "peach", "cherry", "pineapple"].map((w) => [w, ["fruit"]]),
  ),
};

function withAliases(textWords) {
  const table = textWords.includes("frozen") ? { ...ALIASES, ...FROZEN_ALIASES } : ALIASES;
  const extra = Object.entries(table)
    .filter(([alias]) => containsPhrase(textWords, words(alias)))
    .flatMap(([, add]) => add.flatMap(words));
  return [...textWords, ...extra];
}

// A packaged product's categories (from Open Food Facts or USDA, e.g.
// "canned soups" or "Chips, Pretzels & Snacks") -> the FoodKeeper sections
// it can belong to. Keeps "Doritos Nacho Cheese" away from nacho cheese dip
// and "Campbell's Chicken Noodle Soup" away from raw chicken.
const SECTION_RULES = [
  [/canned|jarred/, ["Shelf Stable Foods", "Condiments, Sauces & Canned Goods"]],
  [/frozen/, ["Food Purchased Frozen"]],
  [/beverage|drink|soda|cola|juice|water|coffee|tea\b/, ["Beverages"]],
  [/chees|dair|milk|yogurt|butter\b|cream|egg/, ["Dairy Products & Eggs"]],
  [/snack|chip|crisp|pretzel|cracker|cookie|cereal|spread|nut butter|peanut butter|candy|chocolate|sweet/, ["Shelf Stable Foods", "Baked Goods"]],
  [/condiment|sauce|dressing|ketchup|mustard|mayo|oil|vinegar|spice|season/, ["Condiments, Sauces & Canned Goods", "Shelf Stable Foods"]],
  [/bread|bakery|baked|tortilla|bagel/, ["Baked Goods", "Grains, Beans & Pasta"]],
  [/pasta|rice|grain|bean|flour/, ["Grains, Beans & Pasta", "Shelf Stable Foods"]],
  [/poultry|chicken|turkey/, ["Poultry"]],
  [/meat|beef|pork|sausage|bacon|ham\b/, ["Meat", "Deli & Prepared Foods"]],
  [/fish|seafood|shrimp|salmon|tuna/, ["Seafood"]],
  [/fruit|vegetable|produce|salad/, ["Produce"]],
  [/deli|prepared|meal|soup/, ["Deli & Prepared Foods"]],
];

// Only the first matching rule counts, so "canned soups" -> canned sections.
export function sectionsFor(categoryText) {
  const text = String(categoryText ?? "").toLowerCase();
  const rule = SECTION_RULES.find(([pattern]) => pattern.test(text));
  return rule ? rule[1] : [];
}

// Best FoodKeeper entry for a food name. `hint` adds extra words (e.g. a
// product category like "Soda"); `category` is the CookItUp food type.
// Returns null when nothing matches.
// `sections`, when given, limits the search to those FoodKeeper sections.
export function findShelfLifeFood(foods, name, hint = "", category = "", sections = []) {
  const nameWords = words(name);
  const textWords = withAliases([...nameWords, ...words(hint)]);
  if (!textWords.length) return null;
  const preferred = CATEGORY_HINTS[category] ?? [];
  const special = new Set(SPECIAL_FORMS.map(singular));
  let best = null;
  let bestScore = 0;
  foods.forEach((food) => {
    if (sections.length && !sections.includes(food.category)) return;
    const foodName = words(food.name);
    let score = 0;
    if (foodName.join(" ") === nameWords.join(" ")) score = 1000;
    else if (containsPhrase(textWords, foodName)) score = 100 + foodName.join(" ").length * 2;
    // Keywords are weaker evidence: the longest match counts, plus a little
    // for each extra matching keyword.
    const matched = food.keywords.map(words).filter((kw) => containsPhrase(textWords, kw));
    // With product categories, the name itself must match too: "snacks"
    // alone shouldn't make any snack a gummy fruit snack.
    if (
      sections.length &&
      !containsPhrase(nameWords, foodName) &&
      !food.keywords.some((kw) => containsPhrase(withAliases(nameWords), words(kw)))
    )
      return;
    const keyword = matched.reduce((longest, kw) => Math.max(longest, kw.join(" ").length), 0);
    if (keyword) score += 10 + keyword + 5 * (matched.length - 1);
    // A keyword that is exactly the typed name is as good as the entry's
    // own name ("Sweet potatoes" -> "Yams/sweet potatoes", not "Potatoes").
    if (matched.some((kw) => kw.length > 1 && kw.join(" ") === nameWords.join(" ")))
      score = Math.max(score, 500);
    if (!score) return;
    if (preferred.includes(food.category)) score += 25;
    // A plain typed food ("Mango") is more likely fresh produce than a
    // drink or packaged product that mentions it (mango nectar).
    if (!hint && food.category === "Produce") score += 5;
    const onlyFrozen = matched.length === 1 && matched[0].join(" ") === "frozen" && score === 16;
    if (textWords.includes("frozen") && food.category === "Food Purchased Frozen" && !onlyFrozen)
      score += 40;
    const formWords = [...foodName, ...words(food.subtitle)].filter((w) => special.has(w));
    // A special form the name doesn't mention only wins if nothing else fits.
    if (formWords.some((w) => !textWords.includes(w))) score = Math.min(score, 30) - 15;
    if (score > bestScore) {
      best = food;
      bestScore = score;
    }
  });
  return best;
}

const PLACES = ["pantry", "fridge", "freezer"];
export const PLACE_LABELS = { pantry: "at room temperature", fridge: "in the fridge", freezer: "in the freezer" };

function addDays(date, days) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${result.getFullYear()}-${pad(result.getMonth() + 1)}-${pad(result.getDate())}`;
}

// storage: "pantry" | "fridge" | "freezer" | "other" (other = pick the
// place FoodKeeper has times for). Returns one of:
//   { status: "estimated", food, place, days: [min, max], expiryDate }
//   { status: "package", food, place }        use the date on the package
//   { status: "indefinite", food, place }     doesn't really expire
//   { status: "wrong-place", food, place, better: [{ place, days }] }
//   { status: "unknown", food }               food found, no times
//   null                                      no matching food
export function estimateExpiry(
  foods,
  { name, hint = "", category = "", storage = "other", today = new Date() },
) {
  // For scanned products, only look in the sections their categories allow;
  // no match there means "use the package date", not a guess from the name.
  const sections = sectionsFor(hint);
  const food = findShelfLifeFood(foods, name, hint, category, sections);
  if (!food) return hint ? { status: "unknown", food: null } : null;
  const known = PLACES.filter((place) => food[place]);
  if (!known.length) return { status: "unknown", food };
  let place = storage;
  if (!PLACES.includes(place)) {
    // Storage "Other": suggest where it keeps longest, pantry or fridge
    // (grapes: 1 day out, a week in the fridge). The freezer only for food
    // bought frozen.
    const frozen = words(`${name} ${hint}`).includes("frozen");
    if (frozen && food.freezer) place = "freezer";
    else {
      const timed = ["pantry", "fridge"].filter((p) => Array.isArray(food[p]));
      place =
        timed.sort((a, b) => food[b][0] - food[a][0] || food[b][1] - food[a][1])[0] ??
        ["pantry", "fridge"].find((p) => food[p]);
    }
    if (!place) return { status: "unknown", food };
  }
  const value = food[place];
  if (!value) {
    // Only suggest the freezer when there's nowhere else to keep it.
    const timed = known.filter((p) => Array.isArray(food[p]));
    const unfrozen = timed.filter((p) => p !== "freezer");
    const better = (unfrozen.length ? unfrozen : timed).map((p) => ({ place: p, days: food[p] }));
    return { status: "wrong-place", food, place, better };
  }
  if (value === "package") return { status: "package", food, place };
  if (value === "indefinite") return { status: "indefinite", food, place };
  return { status: "estimated", food, place, days: value, expiryDate: addDays(today, value[0]) };
}

// [21, 35] -> "3–5 weeks", [1, 2] -> "1–2 days", [360, 360] -> "12 months"
export function describeDays([min, max]) {
  const [size, label] = [
    [365, "year"],
    [30, "month"],
    [7, "week"],
    [1, "day"],
  ].find(([n]) => min % n === 0 && max % n === 0);
  const a = min / size;
  const b = max / size;
  return `${a === b ? a : `${a}–${b}`} ${label}${b === 1 ? "" : "s"}`;
}
