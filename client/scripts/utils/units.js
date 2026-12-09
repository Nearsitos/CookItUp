// Serving-size units. Everything is converted to grams (g) or millilitres
// (ml) for calorie math, then shown in US units where that's friendlier.
// For drinks and other watery foods 1 ml ≈ 1 g, which is close enough for
// a calorie estimate; when the package says how many grams its own household
// measure weighs ("2 tbsp (37 g)"), that is used instead.

export const SERVING_UNITS = {
  oz: { label: "oz", base: "g", factor: 28.3495 },
  "fl oz": { label: "fl oz", base: "ml", factor: 29.5735 },
  cup: { label: "cup", base: "ml", factor: 240 }, // US nutrition-label cup
  tbsp: { label: "tbsp", base: "ml", factor: 15 },
  tsp: { label: "tsp", base: "ml", factor: 5 },
  g: { label: "g", base: "g", factor: 1 },
  ml: { label: "ml", base: "ml", factor: 1 },
};

const UNIT_WORDS = [
  [/^(fl\.?\s*oz|fluid ounces?|fz|foz)\b/i, "fl oz"],
  [/^(cups?|c)\b/i, "cup"],
  [/^(tbsps?|tablespoons?|tbs|tbl)\b/i, "tbsp"],
  [/^(tsps?|teaspoons?)\b/i, "tsp"],
  [/^(oz|onz|ounces?)\b/i, "oz"], // ONZ: USDA's code for ounces
];

// Rounds to a sensible number for a form field: 12.004 -> 12, 0.53 -> 0.5,
// 1.333 -> 1.33 for small amounts.
export function roundAmount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (n >= 10) return Math.round(n);
  const oneDecimal = Number(n.toFixed(1));
  return oneDecimal >= 1 ? oneDecimal : Number(n.toFixed(2));
}

// "1 1/2" or "1.5" or "½" -> 1.5
function parseNumber(text) {
  const cleaned = text.replace("½", " 1/2").replace("¼", " 1/4").replace("¾", " 3/4").trim();
  return cleaned.split(/\s+/).reduce((sum, part) => {
    const [top, bottom] = part.split("/").map(Number);
    return sum + (bottom ? top / bottom : top);
  }, 0);
}

// The package's own serving, e.g. ("2 tbsp (37 g)", 37, "g") ->
//   { amount: 2, unit: "tbsp", grams: 37 (base amount), baseUnit: "g" }
// Uses the household measure when the label starts with one, otherwise
// converts the metric amount to oz / fl oz. Returns null without a size.
export function servingFromLabel(text, quantity, quantityUnit = "g") {
  const baseAmount = Number(quantity);
  if (!(baseAmount > 0)) return null;
  const baseUnit = String(quantityUnit).toLowerCase() === "ml" ? "ml" : "g";
  const match = /^\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾])\s*(.*)$/.exec(String(text || ""));
  if (match) {
    const amount = parseNumber(match[1].replace(",", "."));
    const word = UNIT_WORDS.find(([pattern]) => pattern.test(match[2]));
    if (word && amount > 0)
      return { amount: roundAmount(amount), unit: word[1], baseAmount, baseUnit };
  }
  return { ...toUsUnit(baseAmount, baseUnit), baseAmount, baseUnit };
}

// 355 ml -> 12 fl oz, 30 g -> 1.1 oz.
export function toUsUnit(amount, baseUnit) {
  const unit = baseUnit === "ml" ? "fl oz" : "oz";
  return { amount: roundAmount(amount / SERVING_UNITS[unit].factor), unit };
}

// Converts an amount in any unit to grams/ml. If `labelServing` is the
// package's serving in the same unit, its own weight is used (more accurate
// than a standard conversion, e.g. a tbsp of Nutella weighs 18.5 g, not 15).
export function toBaseAmount(amount, unit, labelServing = null) {
  const n = Number(amount);
  if (!(n > 0) || !SERVING_UNITS[unit]) return null;
  if (labelServing && labelServing.unit === unit && labelServing.amount > 0)
    return (n * labelServing.baseAmount) / labelServing.amount;
  return n * SERVING_UNITS[unit].factor;
}

// Rounds calories the way US nutrition labels do (FDA rules): under 5 -> 0,
// up to 50 -> nearest 5, above 50 -> nearest 10. So a worked-out 169
// matches the "170" printed on the can.
export function labelCalories(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (n < 5) return 0;
  if (n <= 50) return Math.round(n / 5) * 5;
  return Math.round(n / 10) * 10;
}

// Calories for `amount` `unit`, given calories per 100 g/ml.
export function caloriesFor(amount, unit, per100, labelServing = null) {
  const base = toBaseAmount(amount, unit, labelServing);
  return base === null || !Number.isFinite(Number(per100)) ? null : labelCalories((per100 * base) / 100);
}

// Unit choices after a barcode scan: just two, so the label's serving can be
// flipped between US and metric without picking a unit that makes no sense
// for the product.
//   solids:  oz <-> g        ("2 tbsp (37 g)" is shown as 1.3 oz)
//   liquids: the label's measure <-> ml   ("1 tbsp (15 ml)": tbsp <-> ml)
// `serving` is the label serving from servingFromLabel (or null);
// `fallbackBase` ("g" or "ml") is used when there's no serving size.
// Returns { units: [us, metric], serving: { amount, unit } | null }.
const LIQUID_MEASURES = ["fl oz", "cup", "tbsp", "tsp"];
export function scanUnitOptions(serving, fallbackBase = "g") {
  const base = serving?.baseUnit ?? fallbackBase;
  if (base === "ml") {
    const us = serving && LIQUID_MEASURES.includes(serving.unit) ? serving.unit : "fl oz";
    const shown = serving ? (serving.unit === us ? serving : toUsUnit(serving.baseAmount, "ml")) : null;
    return { units: [us, "ml"], serving: shown && { amount: shown.amount, unit: shown.unit } };
  }
  const shown = serving ? (serving.unit === "oz" ? serving : toUsUnit(serving.baseAmount, "g")) : null;
  return { units: ["oz", "g"], serving: shown && { amount: shown.amount, unit: "oz" } };
}

// Same serving in another unit: (1, "tbsp", "ml") -> 15. Uses the label's own
// weight for its household measure when given (see toBaseAmount).
export function convertAmount(amount, from, to, labelServing = null) {
  const base = toBaseAmount(amount, from, labelServing);
  if (base === null || !SERVING_UNITS[to]) return null;
  const perUnit =
    labelServing && labelServing.unit === to && labelServing.amount > 0
      ? labelServing.baseAmount / labelServing.amount
      : SERVING_UNITS[to].factor;
  return roundAmount(base / perUnit);
}
