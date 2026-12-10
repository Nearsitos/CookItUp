import { describe, it, expect } from "vitest";
import {
  checkRecipe,
  emptyPreferences,
  matchesCustomAllergy,
  builtInAllergenFor,
  cleanCustomAllergy,
} from "./dietary.js";

const prefs = (custom, allergies = []) => ({ ...emptyPreferences(), allergies, customAllergies: custom });

describe("custom allergies", () => {
  it("matches whole words, plurals and accents", () => {
    expect(matchesCustomAllergy("egg", "2 eggs")).toBe(true);
    expect(matchesCustomAllergy("strawberry", "Fresh strawberries")).toBe(true);
    expect(matchesCustomAllergy("strawberries", "1 cup strawberry")).toBe(true);
    expect(matchesCustomAllergy("peaches", "peach slices")).toBe(true);
    expect(matchesCustomAllergy("jalapeño", "2 jalapenos")).toBe(true);
    expect(matchesCustomAllergy("pine nuts", "toasted pine nuts")).toBe(true);
  });

  it("doesn't match inside other words (the old version did)", () => {
    expect(matchesCustomAllergy("egg", "Eggplant")).toBe(false);
    expect(matchesCustomAllergy("nut", "Nutmeg")).toBe(false);
    expect(matchesCustomAllergy("corn", "Popcorn")).toBe(false);
    expect(matchesCustomAllergy("", "anything")).toBe(false);
  });

  it("hides recipes containing one and names it", () => {
    const recipe = { ingredients: ["Kiwis, sliced", "Spinach", "Lemon juice"] };
    const result = checkRecipe(recipe, prefs(["kiwi"]));
    expect(result.hidden).toBe(true);
    expect(result.allergens).toEqual(["kiwi"]);
    expect(result.ingredientNotes.get("Kiwis, sliced").allergens).toEqual(["kiwi"]);
    expect(checkRecipe({ ingredients: ["Eggplant", "Tomatoes"] }, prefs(["egg"])).fits).toBe(true);
  });

  it("works with saved preferences from before custom allergies existed", () => {
    const old = { diets: [], allergies: ["eggs"] };
    expect(checkRecipe({ ingredients: ["2 eggs"] }, old).hidden).toBe(true);
  });

  it("sends general words to the built-in options", () => {
    expect(builtInAllergenFor("Milk")).toBe("dairy");
    expect(builtInAllergenFor("peanuts")).toBe("peanuts");
    expect(builtInAllergenFor("Wheat")).toBe("gluten");
    expect(builtInAllergenFor("eggs")).toBe("eggs");
    // Specific foods stay custom so they don't hide a whole group.
    expect(builtInAllergenFor("shrimp")).toBeNull();
    expect(builtInAllergenFor("almonds")).toBeNull();
    expect(builtInAllergenFor("kiwi")).toBeNull();
  });

  it("cleans what was typed", () => {
    expect(cleanCustomAllergy("  Dijon   Mustard ")).toBe("dijon mustard");
    expect(cleanCustomAllergy("x".repeat(60))).toHaveLength(40);
  });
});
