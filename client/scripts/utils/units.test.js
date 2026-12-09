import { describe, it, expect } from "vitest";
import {
  roundAmount,
  servingFromLabel,
  toUsUnit,
  toBaseAmount,
  caloriesFor,
  labelCalories,
  scanUnitOptions,
  convertAmount,
} from "./units.js";

describe("roundAmount", () => {
  it("rounds to sensible precision", () => {
    expect(roundAmount(12.004)).toBe(12);
    expect(roundAmount(1.333)).toBe(1.3);
    expect(roundAmount(0.529)).toBe(0.53);
  });
});

describe("toUsUnit", () => {
  it("converts ml to fl oz and g to oz", () => {
    expect(toUsUnit(355, "ml")).toEqual({ amount: 12, unit: "fl oz" });
    expect(toUsUnit(591, "ml")).toEqual({ amount: 20, unit: "fl oz" });
    expect(toUsUnit(30, "g")).toEqual({ amount: 1.1, unit: "oz" });
  });
});

describe("servingFromLabel", () => {
  it("uses the household measure from the label", () => {
    expect(servingFromLabel("2 tbsp (37 g)", 37, "g")).toEqual({
      amount: 2,
      unit: "tbsp",
      baseAmount: 37,
      baseUnit: "g",
    });
    expect(servingFromLabel("1 cup (240 ml)", 240, "ml")).toMatchObject({ amount: 1, unit: "cup" });
    expect(servingFromLabel("12 fl oz (355 ml)", 355, "ml")).toMatchObject({ amount: 12, unit: "fl oz" });
    expect(servingFromLabel("1/2 cup (120 ml)", 120, "ml")).toMatchObject({ amount: 0.5, unit: "cup" });
    expect(servingFromLabel("1 1/2 tsp (6 g)", 6)).toMatchObject({ amount: 1.5, unit: "tsp" });
    expect(servingFromLabel("1 ONZ", 28, "g")).toMatchObject({ amount: 1, unit: "oz" }); // USDA style
  });

  it("converts metric when the label has no US measure", () => {
    expect(servingFromLabel("1 can (355 ml)", 355, "ml")).toEqual({
      amount: 12,
      unit: "fl oz",
      baseAmount: 355,
      baseUnit: "ml",
    });
    expect(servingFromLabel("30 g", 30, "g")).toMatchObject({ amount: 1.1, unit: "oz" });
    expect(servingFromLabel("", 28, "g")).toMatchObject({ amount: 1, unit: "oz" });
  });

  it("returns null without a size", () => {
    expect(servingFromLabel("1 can", undefined)).toBeNull();
  });
});

describe("toBaseAmount / caloriesFor", () => {
  it("converts US units to g/ml", () => {
    expect(toBaseAmount(12, "fl oz")).toBeCloseTo(354.9, 0);
    expect(toBaseAmount(1, "cup")).toBe(240);
    expect(toBaseAmount(0, "cup")).toBeNull();
  });

  it("prefers the label's own weight for its household measure", () => {
    const label = { amount: 2, unit: "tbsp", baseAmount: 37, baseUnit: "g" };
    expect(toBaseAmount(1, "tbsp", label)).toBe(18.5);
    expect(toBaseAmount(1, "tsp", label)).toBe(5); // different unit: standard
  });

  it("works out Baja Blast calories from per-100 data", () => {
    expect(caloriesFor(12, "fl oz", 47.222222222222)).toBe(170); // label says 170
    expect(caloriesFor(20, "fl oz", 47.222222222222)).toBe(280); // label says 280
  });

  it("rounds like a US nutrition label", () => {
    expect(labelCalories(3)).toBe(0);
    expect(labelCalories(42)).toBe(40);
    expect(labelCalories(48)).toBe(50);
    expect(labelCalories(169.2)).toBe(170);
    expect(labelCalories(null)).toBeNull();
  });
});

describe("scanUnitOptions", () => {
  it("offers oz/g for solids, showing the serving in oz", () => {
    expect(
      scanUnitOptions({ amount: 2, unit: "tbsp", baseAmount: 37, baseUnit: "g" }),
    ).toEqual({ units: ["oz", "g"], serving: { amount: 1.3, unit: "oz" } });
  });

  it("offers the label's measure and ml for liquids", () => {
    // Great Value red wine vinegar: "1 tbsp (15 ml)"
    expect(
      scanUnitOptions({ amount: 1, unit: "tbsp", baseAmount: 15, baseUnit: "ml" }),
    ).toEqual({ units: ["tbsp", "ml"], serving: { amount: 1, unit: "tbsp" } });
    expect(
      scanUnitOptions({ amount: 12, unit: "fl oz", baseAmount: 355, baseUnit: "ml" }).units,
    ).toEqual(["fl oz", "ml"]);
  });

  it("works without a serving size", () => {
    expect(scanUnitOptions(null, "ml")).toEqual({ units: ["fl oz", "ml"], serving: null });
    expect(scanUnitOptions(null)).toEqual({ units: ["oz", "g"], serving: null });
  });
});

describe("convertAmount", () => {
  it("converts the same serving between units", () => {
    expect(convertAmount(1, "tbsp", "ml")).toBe(15);
    expect(convertAmount(15, "ml", "tbsp")).toBe(1);
    expect(convertAmount(12, "fl oz", "ml")).toBe(355);
    expect(convertAmount(1, "oz", "g")).toBe(28);
  });

  it("uses the label's own weight for its measure", () => {
    const label = { amount: 2, unit: "tbsp", baseAmount: 37, baseUnit: "g" };
    expect(convertAmount(37, "g", "tbsp", label)).toBe(2);
  });
});
