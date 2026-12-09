import { servingFromLabel, labelCalories } from "./units.js";

// Barcode helpers: cleaning up what the user typed or scanned, and turning an
// Open Food Facts product into the fields of the add-ingredient form.

// Grocery barcodes are EAN-8, UPC-A (12), EAN-13 or GTIN-14 digits.
const BARCODE_LENGTHS = [8, 12, 13, 14];

// "0 12345-67890 5" -> "012345678905". Returns null if it can't be a grocery
// barcode (wrong length, letters, or a bad check digit). 8-digit codes can be
// EAN-8 or UPC-E (the short code on small US packages like soda cans).
export function normalizeBarcode(input) {
  const digits = String(input ?? "").replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits)) return null;
  if (!BARCODE_LENGTHS.includes(digits.length)) return null;
  if (hasValidCheckDigit(digits)) return digits;
  return digits.length === 8 && expandUpcE(digits) ? digits : null;
}

// UPC-E -> UPC-A: "04963406" (Coca-Cola can) -> "049000006346".
// Returns null if it isn't a valid UPC-E code.
export function expandUpcE(code) {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [system, d1, d2, d3, d4, d5, d6, check] = code;
  let body;
  if ("012".includes(d6)) body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === "3") body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === "4") body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  const upcA = `${system}${body}${check}`;
  return hasValidCheckDigit(upcA) ? upcA : null;
}

// The forms the same product can be stored under in different databases:
// as scanned, expanded from UPC-E, and as 12/13/14 digits with leading zeros.
export function barcodeVariants(code) {
  const full = (code.length === 8 && expandUpcE(code)) || code;
  const core = full.replace(/^0+/, "");
  const padded = [12, 13, 14].filter((n) => n >= core.length).map((n) => core.padStart(n, "0"));
  return [...new Set([code, full, ...padded])];
}

// The last digit of a GTIN is a checksum of the others (weights 3,1,3,1...
// from the right), which catches most typos.
export function hasValidCheckDigit(digits) {
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    const digit = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

// Open Food Facts category tags -> CookItUp food types. Checked in order, so
// the more specific groups come first.
const CATEGORY_RULES = [
  ["Greens", ["en:leaf-vegetables", "en:salads", "en:spinachs", "en:lettuces", "en:kale"]],
  ["Meats & Protein", ["en:meats", "en:poultry", "en:chickens", "en:beef", "en:pork", "en:fishes", "en:seafood", "en:eggs", "en:tofu", "en:legumes"]],
  ["Dairy", ["en:dairies", "en:cheeses", "en:milks", "en:yogurts", "en:butters", "en:creams"]],
  ["Seasonings", ["en:condiments", "en:spices", "en:herbs", "en:sauces", "en:salts", "en:vinegars", "en:vegetable-oils", "en:olive-oils"]],
  ["Grains", ["en:cereals-and-potatoes", "en:cereals-and-their-products", "en:breads", "en:pastas", "en:rices", "en:breakfast-cereals", "en:flours"]],
  ["Produce", ["en:fruits", "en:vegetables", "en:fresh-vegetables", "en:fresh-fruits", "en:potatoes"]],
];

export function categoryFromTags(tags = []) {
  const set = new Set(tags);
  const rule = CATEGORY_RULES.find(([, matches]) => matches.some((tag) => set.has(tag)));
  return rule ? rule[0] : "Other";
}

const round = (value) => Math.round(Number(value));
const isNumber = (value) => value !== "" && value !== null && value !== undefined && Number.isFinite(Number(value));

// Nutrition for the form:
//   calories  - for one serving, from the label (or worked out from per-100
//               values when the serving size is known); null if unknown
//   serving   - the label's serving in US units, e.g. { amount: 2, unit:
//               "tbsp", baseAmount: 37, baseUnit: "g" } (see units.js)
//   per100    - calories per 100 g/ml, kept so the form can recalculate when
//               the user changes the serving size
// Products without a serving size (common for drinks) only get per100, so
// per-100 values are never shown as if they were a serving.
// Falls back to kJ (÷ 4.184) when kcal is missing.
export function nutritionFromProduct(product = {}) {
  const n = product.nutriments || {};
  const kcal = (key) =>
    isNumber(n[`energy-kcal_${key}`])
      ? Number(n[`energy-kcal_${key}`])
      : isNumber(n[`energy-kj_${key}`])
        ? Number(n[`energy-kj_${key}`]) / 4.184
        : null;
  const serving = servingFromLabel(
    product.serving_size,
    product.serving_quantity,
    product.serving_quantity_unit,
  );
  const perServing = kcal("serving");
  const per100Exact = kcal("100g");
  const per100Unit = String(product.nutrition_data_per || "").includes("ml")
    ? "ml"
    : (serving?.baseUnit ?? "g");
  let calories = null;
  if (serving && perServing !== null) calories = round(perServing);
  else if (serving && per100Exact !== null)
    calories = labelCalories((per100Exact * serving.baseAmount) / 100);
  return {
    calories,
    serving,
    servingLabel: String(product.serving_size || "").trim() || null,
    per100:
      per100Exact === null
        ? null
        : { calories: round(per100Exact), exact: per100Exact, unit: per100Unit },
  };
}

// "Doritos, Nacho Cheese, Nacho Cheese" -> "Doritos, Nacho Cheese"
// (product names copied from US labels often repeat a part).
export function cleanName(text) {
  const seen = new Set();
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !seen.has(part.toLowerCase()) && seen.add(part.toLowerCase()))
    .join(", ");
}

// The most specific Open Food Facts categories as words, e.g.
// ["en:soups", "en:canned-soups"] -> "soups, canned soups". Used to match the
// product for the expiry estimate.
export function categoryTextFromTags(tags = []) {
  return tags
    .filter((tag) => tag.startsWith("en:"))
    .slice(-4)
    .map((tag) => tag.slice(3).replace(/-/g, " "))
    .join(", ");
}

// Open Food Facts product -> { name, brand, category, categoryText, calories,
// serving, servingLabel, per100 }. Returns null when it has no usable name.
export function productToIngredient(product = {}) {
  const name = cleanName(
    product.product_name_en || product.product_name || product.generic_name_en || product.generic_name || "",
  );
  if (!name) return null;
  const brand = String(product.brands || "").split(",")[0].trim() || null;
  return {
    name,
    brand,
    category: categoryFromTags(product.categories_tags),
    categoryText: categoryTextFromTags(product.categories_tags),
    ...nutritionFromProduct(product),
  };
}

// USDA FoodData Central "Branded" food (from a /foods/search result) ->
// the same shape as productToIngredient. USDA gets this from manufacturers'
// labels, so US products usually have a proper serving size here even when
// Open Food Facts doesn't. Nutrients are per 100 g/ml.
export function usdaToIngredient(food = {}) {
  const name = titleCase(cleanName(food.description));
  if (!name) return null;
  const unit = /^(mlt|ml)$/i.test(String(food.servingSizeUnit)) ? "ml" : "g";
  const energy = (food.foodNutrients || []).find(
    (n) => String(n.nutrientNumber) === "208" || (n.nutrientName === "Energy" && /kcal/i.test(n.unitName)),
  );
  const per100Exact = energy && isNumber(energy.value) ? Number(energy.value) : null;
  const serving = servingFromLabel(food.householdServingFullText, food.servingSize, unit);
  return {
    name,
    brand: titleCase(food.brandName || food.brandOwner || "") || null,
    category: categoryFromText(food.foodCategory || food.brandedFoodCategory),
    categoryText: food.foodCategory || food.brandedFoodCategory || "",
    calories:
      serving && per100Exact !== null
        ? labelCalories((per100Exact * serving.baseAmount) / 100)
        : null,
    serving,
    servingLabel: food.householdServingFullText
      ? `${food.householdServingFullText} (${round(food.servingSize)} ${unit})`
      : null,
    per100: per100Exact === null ? null : { calories: round(per100Exact), exact: per100Exact, unit },
  };
}

// "BAJA BLAST SODA" -> "Baja Blast Soda"
function titleCase(text) {
  return String(text)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s(/-])([a-z])/g, (_, before, letter) => before + letter.toUpperCase());
}

// USDA's free-text category ("Cheese", "Soda", "Frozen Vegetables") -> type.
export function categoryFromText(text = "") {
  const t = String(text).toLowerCase();
  if (/salad|lettuce|greens|spinach/.test(t)) return "Greens";
  if (/meat|poultry|chicken|beef|pork|sausage|bacon|fish|seafood|egg|tofu/.test(t)) return "Meats & Protein";
  if (/cheese|milk|yogurt|dairy|butter|cream/.test(t)) return "Dairy";
  if (/bread|pasta|rice|cereal|grain|tortilla|cracker|bakery|flour/.test(t)) return "Grains";
  if (/spice|season|sauce|condiment|dressing|oil|vinegar|ketchup|mustard/.test(t)) return "Seasonings";
  if (/vegetable|fruit|produce/.test(t)) return "Produce";
  return "Other";
}

// Combines both databases: Open Food Facts usually has the nicer name, the
// USDA usually has the US label serving. Either may be null.
export function mergeIngredients(off, usda) {
  if (!off && !usda) return null;
  if (!off) return { ...usda, sources: ["usda"] };
  if (!usda) return { ...off, sources: ["off"] };
  const nutrition = usda.calories !== null ? usda : off.calories !== null ? off : usda.per100 ? usda : off;
  return {
    name: off.name,
    brand: off.brand || usda.brand,
    category: off.category !== "Other" ? off.category : usda.category,
    categoryText: [usda.categoryText, off.categoryText].filter(Boolean).join(", "),
    calories: nutrition.calories,
    serving: nutrition.serving,
    servingLabel: nutrition.servingLabel,
    per100: nutrition.per100,
    sources: ["off", "usda"],
  };
}

// Words that only describe what kind of thing a product is. A name made of
// nothing else ("Baked Snack Crackers") says less than the brand does.
const GENERIC_WORDS = new Set(
  (
    "baked snack snacks cracker crackers chip chips crisp crisps cereal cereals cookie cookies " +
    "biscuit biscuits bar bars original classic regular plain flavored flavoured product products " +
    "food foods drink drinks beverage beverages soda sodas soft spread spreads crispy crunchy " +
    "whole grain grains wheat sandwich sandwiches mini minis bite bites size family pack party " +
    "and with the of in a"
  ).split(" "),
);

// Name to show in the pantry:
//   - brand alone when the product name is only generic words:
//     ("Baked Snack Crackers", "Cheez-It") -> "Cheez-It"
//   - brand in front when the name leaves it out:
//     ("Caramel Rice Cakes", "QUAKER") -> "Quaker Caramel Rice Cakes"
//   - the name as is when it already has the brand.
// All-caps or all-lowercase brands get title case ("QUAKER" -> "Quaker").
export function nameWithBrand(name, brand) {
  const cleanBrand = String(brand ?? "").trim();
  if (!cleanBrand) return name;
  const squash = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (squash(name).includes(squash(cleanBrand))) return name;
  const shown =
    cleanBrand === cleanBrand.toUpperCase() || cleanBrand === cleanBrand.toLowerCase()
      ? cleanBrand.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, before, letter) => before + letter.toUpperCase())
      : cleanBrand;
  const nameWords = String(name).toLowerCase().match(/[a-z]+/g) ?? [];
  if (nameWords.every((word) => GENERIC_WORDS.has(word))) return shown;
  return `${shown} ${name}`;
}
