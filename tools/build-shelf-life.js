// tools/build-shelf-life.js
// Builds client/data/shelf-life.json from the USDA FoodKeeper data (public
// domain, CC0) so the app can estimate expiry dates.
//
// Get the data from either:
//   - the official file: https://www.fsis.usda.gov/shared/data/EN/foodkeeper.json
//   - the CSV mirror:    https://raw.githubusercontent.com/jelera/food-shelflife-db/master/lib/seeds/ingredients.csv
//     (checked identical to the official file, 661 foods, Dec 2026)
// Run with: node tools/build-shelf-life.js path/to/foodkeeper.json|ingredients.csv

import { readFile, writeFile } from "node:fs/promises";

const OUTPUT = "client/data/shelf-life.json";
const CATEGORIES = [
  "Baby Food", "Baked Goods", "Baked Goods", "Baked Goods", "Beverages",
  "Condiments, Sauces & Canned Goods", "Dairy Products & Eggs", "Food Purchased Frozen",
  "Grains, Beans & Pasta", "Meat", "Meat", "Meat", "Meat", "Poultry", "Poultry", "Poultry",
  "Poultry", "Produce", "Produce", "Seafood", "Seafood", "Seafood", "Shelf Stable Foods",
  "Vegetarian Proteins", "Deli & Prepared Foods",
];
const DAYS = { day: 1, days: 1, week: 7, weeks: 7, month: 30, months: 30, year: 365, years: 365 };

// Minimal CSV parser (quoted fields, commas and newlines inside quotes).
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...data] = rows.filter((r) => r.some(Boolean));
  return data.map((r) => Object.fromEntries(header.map((key, i) => [key, r[i] ?? ""])));
}

async function readProducts(file) {
  const text = await readFile(file, "utf8");
  if (file.endsWith(".csv")) return parseCsv(text);
  const sheet = JSON.parse(text).sheets.find((s) => s.name === "Product");
  return sheet.data.map((row) => Object.assign({}, ...row));
}

// One storage place: "DOP" (from date of purchase) columns first, then the
// plain ones. Returns [minDays, maxDays], "package" (use the package date),
// "indefinite", or null when FoodKeeper has nothing.
function storage(row, prefix) {
  for (const key of [`DOP_${prefix}`, prefix]) {
    const metric = String(row[`${key}_Metric`] ?? "").trim().toLowerCase();
    if (!metric) continue;
    if (metric.startsWith("package")) return "package";
    if (metric === "indefinitely") return "indefinite";
    const min = Number(row[`${key}_Min`]);
    const max = Number(row[`${key}_Max`]) || min;
    if (metric === "hours" && min > 0) return [1, 1];
    if (DAYS[metric] && min > 0) return [Math.round(min * DAYS[metric]), Math.round(max * DAYS[metric])];
  }
  return null;
}

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const file = process.argv[2];
if (!file) {
  console.error("Usage: node tools/build-shelf-life.js path/to/foodkeeper.json|ingredients.csv");
  process.exit(1);
}
const foods = (await readProducts(file))
  .map((row) => {
    const name = clean(row.Name);
    const subtitle = clean(row.Name_subtitle);
    const keywords = [
      ...new Set(
        clean(row.Keywords)
          .toLowerCase()
          .split(",")
          .map((word) => word.trim())
          .filter((word) => word.length > 2),
      ),
    ];
    const food = {
      name,
      ...(subtitle && { subtitle }),
      category: CATEGORIES[Number(row.Category_ID) - 1] ?? "Other",
      keywords,
      pantry: storage(row, "Pantry"),
      fridge: storage(row, "Refrigerate"),
      freezer: storage(row, "Freeze"),
    };
    return food;
  })
  // Foods with no unopened times (e.g. soda) are kept on purpose: matching
  // them stops "soda" from matching "baking soda" instead.
  .filter((food) => food.name);

await writeFile(
  OUTPUT,
  JSON.stringify(
    {
      source: "USDA FSIS FoodKeeper (https://www.foodsafety.gov/keep-food-safe/foodkeeper-app), public domain",
      note: "Days each food keeps unopened from purchase: [min, max], \"package\" = use the package date, \"indefinite\" = doesn't spoil. Built by tools/build-shelf-life.js.",
      foods,
    },
    null,
    0,
  ).replace(/\},\{/g, "},\n{"),
);
console.log(`Wrote ${foods.length} foods to ${OUTPUT}`);
