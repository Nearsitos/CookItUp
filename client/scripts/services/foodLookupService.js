// Looks up packaged food by barcode in two free databases at the same time:
//   - Open Food Facts (https://world.openfoodfacts.org): worldwide, no key
//   - USDA FoodData Central (https://fdc.nal.usda.gov): US products, with
//     serving sizes and calories from the manufacturer's label
// and combines the results (see mergeIngredients in utils/barcode.js).
// Called straight from the browser for now; when the backend is ready this
// can call POST /api/scan/barcode instead (see client/docs/api-contract.md)
// without changing the rest of the app.
import {
  productToIngredient,
  usdaToIngredient,
  mergeIngredients,
  barcodeVariants,
} from "../utils/barcode.js";

const OFF_API = "https://world.openfoodfacts.org/api/v2/product/";
const OFF_FIELDS = [
  "product_name",
  "product_name_en",
  "generic_name",
  "generic_name_en",
  "brands",
  "categories_tags",
  "nutriments",
  "serving_quantity",
  "serving_quantity_unit",
  "serving_size",
  "nutrition_data_per",
].join(",");
const USDA_API = "https://api.nal.usda.gov/fdc/v1/foods/search";

// USDA needs an API key. "DEMO_KEY" works without signing up but is limited
// to about 30 lookups an hour. For more, get a free key at
// https://fdc.nal.usda.gov/api-key-signup and put it in
// client/scripts/config.local.js (see config.local.example.js). That file is
// git-ignored so the key isn't committed.
let usdaKeyPromise = null;
function usdaKey() {
  usdaKeyPromise ??= import("../config.local.js")
    .then((config) => config.USDA_API_KEY || "DEMO_KEY")
    .catch(() => "DEMO_KEY");
  return usdaKeyPromise;
}

// Same barcode scanned twice in one visit -> no second request.
const cache = new Map();

export function productPageUrl(barcode) {
  return `https://world.openfoodfacts.org/product/${barcode}`;
}

async function fromOpenFoodFacts(barcode, signal) {
  // Short UPC-E codes are stored under their full UPC-A form.
  const code = barcodeVariants(barcode)[1] ?? barcode;
  const response = await fetch(`${OFF_API}${code}.json?fields=${OFF_FIELDS}`, { signal });
  // Unknown barcodes come back as 404 with { status: 0 }.
  if (!response.ok && response.status !== 404)
    throw new Error(`Open Food Facts responded ${response.status}`);
  const data = await response.json();
  return data.status === 1 ? productToIngredient(data.product) : null;
}

async function fromUsda(barcode, signal) {
  // USDA stores barcodes inconsistently (8, 12 or 14 digits), so search for
  // every form at once; the search matches any of the words.
  const variants = barcodeVariants(barcode);
  const params = new URLSearchParams({
    query: variants.join(" "),
    dataType: "Branded",
    pageSize: "5",
    api_key: await usdaKey(),
  });
  const response = await fetch(`${USDA_API}?${params}`, { signal });
  if (!response.ok) throw new Error(`USDA responded ${response.status}`);
  const data = await response.json();
  // The search can return near-matches; only take this exact barcode.
  const digits = (code) => String(code ?? "").replace(/^0+/, "");
  const wanted = new Set(variants.map(digits));
  const food = (data.foods || []).find((item) => wanted.has(digits(item.gtinUpc)));
  return food ? usdaToIngredient(food) : null;
}

// Resolves to one of:
//   { status: "found", barcode, ingredient }   (shape: mergeIngredients)
//   { status: "not-found", barcode }
// Rejects only if neither database could be reached.
export async function lookupBarcode(barcode, { signal } = {}) {
  if (cache.has(barcode)) return cache.get(barcode);
  const [off, usda] = await Promise.allSettled([
    fromOpenFoodFacts(barcode, signal),
    fromUsda(barcode, signal),
  ]);
  if (signal?.aborted) throw new DOMException("Lookup cancelled", "AbortError");
  if (off.status === "rejected" && usda.status === "rejected") throw off.reason;
  const ingredient = mergeIngredients(
    off.status === "fulfilled" ? off.value : null,
    usda.status === "fulfilled" ? usda.value : null,
  );
  const result = ingredient
    ? { status: "found", barcode, ingredient }
    : { status: "not-found", barcode };
  // Only remember complete answers: if a database was unreachable (or the
  // USDA demo key ran out), try it again next time.
  if (off.status === "fulfilled" && usda.status === "fulfilled") cache.set(barcode, result);
  return result;
}
