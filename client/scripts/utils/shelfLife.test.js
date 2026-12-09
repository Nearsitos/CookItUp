import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { findShelfLifeFood, estimateExpiry, describeDays, sectionsFor } from "./shelfLife.js";

const { foods } = JSON.parse(
  readFileSync(new URL("../../data/shelf-life.json", import.meta.url), "utf8"),
);
const today = new Date(2026, 11, 3); // Dec 3, 2026

const match = (name, hint) => {
  const food = findShelfLifeFood(foods, name, hint);
  return food && [food.name, food.subtitle ?? ""].join(" | ");
};

describe("findShelfLifeFood", () => {
  it("matches the app's starter ingredients sensibly", () => {
    expect(match("Eggs")).toBe("Eggs | in shell");
    expect(match("Baby spinach")).toMatch(/^(Bagged greens|Lettuce)/);
    expect(match("Greek yogurt")).toBe("Yogurt | ");
    expect(match("Butter")).toBe("Butter | ");
    expect(match("Whole Milk")).toMatch(/^Milk/);
  });

  it("avoids look-alike entries", () => {
    const m = (name, category) => findShelfLifeFood(foods, name, "", category);
    expect(m("Lemon", "Produce").name).toBe("Citrus fruit"); // not chiffon pie
    expect(m("Bread", "Grains").name).toBe("Commercial bread products"); // not homemade
    expect(m("Ham", "Meats & Protein").subtitle).toMatch(/^fresh/); // not canned
    expect(m("Feta cheese", "Dairy").subtitle).toMatch(/^soft/); // not hard cheese
    expect(m("Frozen peas").category).toBe("Food Purchased Frozen"); // not dried peas
    expect(m("Carrots", "Produce").name).toBe("Carrots, parsnips"); // not baby food
  });

  it("uses the product category hint, without confusing soda and baking soda", () => {
    expect(match("Mountain dew baja blast", "Soda")).toMatch(/^Soda/);
  });

  it("returns null when nothing matches", () => {
    expect(match("Xyzzy")).toBeNull();
    expect(match("")).toBeNull();
  });
});

describe("estimateExpiry", () => {
  it("estimates from the shorter end of the range", () => {
    expect(estimateExpiry(foods, { name: "Eggs", storage: "fridge", today })).toMatchObject({
      status: "estimated",
      place: "fridge",
      days: [21, 35],
      expiryDate: "2026-12-24",
    });
  });

  it("picks the right place when storage is Other", () => {
    expect(estimateExpiry(foods, { name: "Eggs", storage: "other", today })).toMatchObject({
      status: "estimated",
      place: "fridge",
    });
  });

  it("says when a place isn't recommended", () => {
    const result = estimateExpiry(foods, { name: "Eggs", storage: "pantry", today });
    expect(result.status).toBe("wrong-place");
    expect(result.better).toEqual([{ place: "fridge", days: [21, 35] }]);
  });

  it("defers to the package date where FoodKeeper does", () => {
    expect(estimateExpiry(foods, { name: "Milk", storage: "fridge", today }).status).toBe("package");
  });

  it("reports soda as having no unopened time", () => {
    expect(
      estimateExpiry(foods, { name: "Mountain dew baja blast", hint: "Soda", storage: "pantry", today })
        .status,
    ).toBe("unknown");
  });
});

describe("describeDays", () => {
  it("uses the biggest whole unit", () => {
    expect(describeDays([21, 35])).toBe("3–5 weeks");
    expect(describeDays([1, 2])).toBe("1–2 days");
    expect(describeDays([1, 1])).toBe("1 day");
    expect(describeDays([360, 360])).toBe("12 months");
    expect(describeDays([730, 1095])).toBe("2–3 years");
  });
});

// Real products, with the names and categories the databases return for them.
describe("estimateExpiry for scanned products", () => {
  const scanned = (name, hint) => estimateExpiry(foods, { name, hint, storage: "other", today });

  it("uses the product's categories, not just words in its name", () => {
    // Was "Nacho cheese" (a jarred dip).
    expect(scanned("Doritos, Tortilla Chips, Nacho Cheese", "snacks").food?.category).not.toBe(
      "Condiments, Sauces & Canned Goods",
    );
    // Was raw chicken, expiring tomorrow.
    expect(
      scanned("Campbell's, Chicken Noodle Soup", "canned foods, meals, soups, canned meals, canned soups"),
    ).toMatchObject({ status: "estimated", place: "pantry", food: { category: "Shelf Stable Foods" } });
    expect(
      scanned("Skippy, peanut butter spread, creamy", "legume butters, nut butters, peanut butters").food
        .name,
    ).toBe("Peanut butter");
    expect(scanned("Medium Cheddar", "cheeses, cow cheeses, cheddar cheese").food.subtitle).toMatch(
      /^hard/,
    );
    expect(scanned("Coca cola can cokes LG", "soft drinks, sodas, colas").food.name).toBe("Soda");
  });

  it("says to use the package date when nothing in the right section fits", () => {
    expect(scanned("Zesty Thing", "snacks")).toEqual({ status: "unknown", food: null });
  });
});

describe("sectionsFor", () => {
  it("maps product categories to FoodKeeper sections", () => {
    expect(sectionsFor("canned soups")).toContain("Shelf Stable Foods");
    expect(sectionsFor("Chips, Pretzels & Snacks")).toContain("Shelf Stable Foods");
    expect(sectionsFor("Soda")).toEqual(["Beverages"]);
    expect(sectionsFor("")).toEqual([]);
  });
});

describe("fresh fruit and vegetables", () => {
  const typed = (name) => estimateExpiry(foods, { name, storage: "other", today });
  const where = (name) => {
    const r = typed(name);
    return r && [r.food?.name, r.status, r.place].join(" | ");
  };

  it("matches the right fresh food", () => {
    expect(typed("Mango").food.category).toBe("Produce"); // not mango nectar
    expect(typed("Butternut squash").food.subtitle).toBe("winter"); // not summer squash
    expect(typed("Green beans").food.name).toBe("Beans and peas"); // not leafy greens
    expect(typed("Jalapeños").food.name).toBe("Hot peppers");
    expect(typed("Bagged salad").food.name).toBe("Bagged greens"); // not seafood salad
    expect(typed("Sweet potatoes").food.name).toBe("Yams/sweet potatoes");
  });

  it("suggests where it keeps longest", () => {
    expect(where("Grapes")).toBe("Grapes | estimated | fridge"); // 1 day out, 1 week in
    expect(where("Apples")).toBe("Apples | estimated | fridge");
    expect(where("Potatoes")).toBe("Potatoes | estimated | pantry");
    expect(where("Lemons")).toBe("Citrus fruit | estimated | fridge"); // 10–21 days beats 10
  });

  it("doesn't suggest the freezer for fresh food kept out of it", () => {
    const parsley = estimateExpiry(foods, { name: "Parsley", storage: "pantry", today });
    expect(parsley.better.map((b) => b.place)).toEqual(["fridge"]);
    expect(typed("Tomatoes").status).toBe("unknown"); // ripen on the counter; no time listed
  });
});
