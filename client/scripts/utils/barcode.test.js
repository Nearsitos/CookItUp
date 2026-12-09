import { describe, it, expect } from "vitest";
import {
  normalizeBarcode,
  hasValidCheckDigit,
  expandUpcE,
  barcodeVariants,
  categoryFromTags,
  nutritionFromProduct,
  productToIngredient,
  nameWithBrand,
  cleanName,
  categoryTextFromTags,
  usdaToIngredient,
  categoryFromText,
  mergeIngredients,
} from "./barcode.js";

describe("normalizeBarcode", () => {
  it("accepts EAN-13, UPC-A and EAN-8 with valid check digits", () => {
    expect(normalizeBarcode("3017620422003")).toBe("3017620422003"); // Nutella
    expect(normalizeBarcode("012000161155")).toBe("012000161155"); // UPC-A
    expect(normalizeBarcode("96385074")).toBe("96385074"); // EAN-8
  });

  it("strips spaces and dashes", () => {
    expect(normalizeBarcode(" 3 017620-422003 ")).toBe("3017620422003");
  });

  it("accepts the short UPC-E codes on small US packages", () => {
    expect(normalizeBarcode("04963406")).toBe("04963406"); // Coca-Cola can
  });

  it("rejects wrong lengths, letters and typos", () => {
    expect(normalizeBarcode("")).toBeNull();
    expect(normalizeBarcode(null)).toBeNull();
    expect(normalizeBarcode("12345")).toBeNull();
    expect(normalizeBarcode("30176204220AB")).toBeNull();
    expect(normalizeBarcode("3017620422004")).toBeNull(); // last digit wrong
  });
});

describe("expandUpcE / barcodeVariants", () => {
  it("expands UPC-E to UPC-A", () => {
    expect(expandUpcE("04963406")).toBe("049000006346");
    expect(expandUpcE("04963407")).toBeNull(); // bad check digit
  });

  it("lists the forms a product may be stored under", () => {
    expect(barcodeVariants("04963406")).toEqual([
      "04963406",
      "049000006346",
      "0049000006346",
      "00049000006346",
    ]);
    expect(barcodeVariants("0072830004015")).toEqual([
      "0072830004015",
      "072830004015",
      "00072830004015",
    ]);
  });
});

describe("hasValidCheckDigit", () => {
  it("checks the GTIN checksum", () => {
    expect(hasValidCheckDigit("4006381333931")).toBe(true);
    expect(hasValidCheckDigit("4006381333932")).toBe(false);
  });
});

describe("categoryFromTags", () => {
  it("maps Open Food Facts tags to CookItUp food types", () => {
    expect(categoryFromTags(["en:dairies", "en:cheeses"])).toBe("Dairy");
    expect(categoryFromTags(["en:plant-based-foods", "en:pastas"])).toBe("Grains");
    expect(categoryFromTags(["en:vegetables", "en:leaf-vegetables", "en:spinachs"])).toBe("Greens");
    expect(categoryFromTags(["en:meats", "en:poultry"])).toBe("Meats & Protein");
  });

  it("falls back to Other", () => {
    expect(categoryFromTags(["en:snacks"])).toBe("Other");
    expect(categoryFromTags()).toBe("Other");
  });
});

describe("nutritionFromProduct", () => {
  it("uses the label's serving and calories", () => {
    expect(
      nutritionFromProduct({
        serving_quantity: 37,
        serving_size: "2 tbsp (37 g)",
        nutriments: { "energy-kcal_serving": 200, "energy-kcal_100g": 539 },
      }),
    ).toEqual({
      calories: 200,
      serving: { amount: 2, unit: "tbsp", baseAmount: 37, baseUnit: "g" },
      servingLabel: "2 tbsp (37 g)",
      per100: { calories: 539, exact: 539, unit: "g" },
    });
  });

  it("works out serving calories from per-100 data when the size is known", () => {
    expect(
      nutritionFromProduct({ serving_quantity: "30", nutriments: { "energy-kcal_100g": 400 } }),
    ).toMatchObject({ calories: 120, serving: { amount: 1.1, unit: "oz" } });
  });

  it("shows drinks in fl oz", () => {
    expect(
      nutritionFromProduct({
        serving_quantity: 591,
        serving_quantity_unit: "ml",
        serving_size: "1 bottle (591 ml)",
        nutriments: { "energy-kcal_serving": 280 },
      }),
    ).toMatchObject({ calories: 280, serving: { amount: 20, unit: "fl oz" }, per100: null });
  });

  // Real Open Food Facts data for Mountain Dew Baja Blast (0012000140006):
  // per-100 g values only, no serving size.
  it("does not pass per-100 g values off as a serving", () => {
    expect(
      nutritionFromProduct({
        nutrition_data_per: "100g",
        nutriments: { "energy-kcal_100g": 47.222222222222, "energy-kj_100g": 585.55 },
      }),
    ).toEqual({
      calories: null,
      serving: null,
      servingLabel: null,
      per100: { calories: 47, exact: 47.222222222222, unit: "g" },
    });
  });

  it("converts kJ when kcal is missing", () => {
    expect(nutritionFromProduct({ nutriments: { "energy-kj_100g": 418.4 } }).per100).toMatchObject({
      calories: 100,
    });
  });

  it("leaves everything empty when there is no nutrition data", () => {
    expect(nutritionFromProduct({})).toEqual({
      calories: null,
      serving: null,
      servingLabel: null,
      per100: null,
    });
  });
});

describe("productToIngredient", () => {
  it("builds the form fields from a product", () => {
    expect(
      productToIngredient({
        product_name: "  Whole   Milk ",
        brands: "Darigold, Some Co",
        categories_tags: ["en:dairies", "en:milks"],
        serving_quantity: 240,
        serving_quantity_unit: "ml",
        serving_size: "1 cup (240 ml)",
        nutriments: { "energy-kcal_serving": 150 },
      }),
    ).toEqual({
      name: "Whole Milk",
      brand: "Darigold",
      category: "Dairy",
      categoryText: "dairies, milks",
      calories: 150,
      serving: { amount: 1, unit: "cup", baseAmount: 240, baseUnit: "ml" },
      servingLabel: "1 cup (240 ml)",
      per100: null,
    });
  });

  it("prefers the English name", () => {
    expect(
      productToIngredient({ product_name: "Pâtes", product_name_en: "Pasta" }).name,
    ).toBe("Pasta");
  });

  it("returns null without a name", () => {
    expect(productToIngredient({ brands: "Acme" })).toBeNull();
  });
});

// Real USDA FoodData Central search result for 012000140006 (trimmed).
const BAJA_USDA = {
  fdcId: 2493900,
  description: "BAJA BLAST SODA WITH A BLAST OF TROPICAL LIME, BAJA BLAST",
  gtinUpc: "012000140006",
  brandOwner: "Pepsi-Cola North America Inc.",
  brandName: "MTN DEW",
  foodCategory: "Soda",
  servingSizeUnit: "MLT",
  servingSize: 360,
  householdServingFullText: "12 fl oz",
  foodNutrients: [{ nutrientNumber: "208", nutrientName: "Energy", unitName: "KCAL", value: 47 }],
};

describe("usdaToIngredient", () => {
  it("maps a USDA branded food, with the label's serving and calories", () => {
    expect(usdaToIngredient(BAJA_USDA)).toEqual({
      name: "Baja Blast Soda With A Blast Of Tropical Lime, Baja Blast",
      brand: "Mtn Dew",
      category: "Other",
      categoryText: "Soda",
      calories: 170, // 47 kcal/100 ml × 360 ml = 169, labels round to 170
      serving: { amount: 12, unit: "fl oz", baseAmount: 360, baseUnit: "ml" },
      servingLabel: "12 fl oz (360 ml)",
      per100: { calories: 47, exact: 47, unit: "ml" },
    });
  });

  it("returns null without a description", () => {
    expect(usdaToIngredient({})).toBeNull();
  });
});

describe("categoryFromText", () => {
  it("maps USDA categories", () => {
    expect(categoryFromText("Cheese")).toBe("Dairy");
    expect(categoryFromText("Frozen Vegetables")).toBe("Produce");
    expect(categoryFromText("Pre-Packaged Fruit & Vegetables")).toBe("Produce");
    expect(categoryFromText("Soda")).toBe("Other");
  });
});

describe("mergeIngredients", () => {
  const off = {
    name: "Mountain dew baja blast",
    brand: "Mountain Dew",
    category: "Other",
    calories: null,
    serving: null,
    servingLabel: null,
    per100: { calories: 47, exact: 47.2, unit: "g" },
  };

  it("keeps the Open Food Facts name and takes the USDA serving", () => {
    expect(mergeIngredients(off, usdaToIngredient(BAJA_USDA))).toMatchObject({
      name: "Mountain dew baja blast",
      brand: "Mountain Dew",
      categoryText: "Soda",
      calories: 170,
      serving: { amount: 12, unit: "fl oz" },
      sources: ["off", "usda"],
    });
  });

  it("works with only one source", () => {
    expect(mergeIngredients(off, null)).toMatchObject({ name: off.name, sources: ["off"] });
    expect(mergeIngredients(null, usdaToIngredient(BAJA_USDA)).sources).toEqual(["usda"]);
    expect(mergeIngredients(null, null)).toBeNull();
  });
});

describe("cleanName / categoryTextFromTags", () => {
  it("drops repeated parts of a name", () => {
    expect(cleanName("DORITOS, TORTILLA CHIPS, NACHO CHEESE, NACHO CHEESE")).toBe(
      "DORITOS, TORTILLA CHIPS, NACHO CHEESE",
    );
  });

  it("keeps the most specific categories as words", () => {
    expect(
      categoryTextFromTags(["en:canned-foods", "en:meals", "en:soups", "en:canned-meals", "en:canned-soups"]),
    ).toBe("meals, soups, canned meals, canned soups");
  });
});

describe("nameWithBrand", () => {
  it("uses just the brand when the name only says what kind of thing it is", () => {
    expect(nameWithBrand("Baked Snack Crackers", "Cheez-It")).toBe("Cheez-It");
    expect(nameWithBrand("Original Potato Chips", "Lay's")).toBe("Lay's Original Potato Chips"); // potato isn't generic
  });

  it("puts the brand in front when the name leaves it out", () => {
    expect(nameWithBrand("Caramel Rice Cakes", "QUAKER")).toBe("Quaker Caramel Rice Cakes");
  });

  it("doesn't repeat a brand that's already in the name", () => {
    expect(nameWithBrand("Cheez It Original", "Cheez-It")).toBe("Cheez It Original");
    expect(nameWithBrand("General Mills, Cheerios, Oat Cereal", "General mills")).toBe(
      "General Mills, Cheerios, Oat Cereal",
    );
    expect(nameWithBrand("Nutella", null)).toBe("Nutella");
  });
});
