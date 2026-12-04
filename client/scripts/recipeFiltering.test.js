import { describe, expect, it } from "vitest";
import mockRecipes from "../data/recipes.json";
import { categoryOptions, filterRecipes } from "./recipeFiltering.js";

const normalizedCategories = (recipes) =>
  categoryOptions(recipes).map(({ value }) => value);

describe("recipe category filtering", () => {
  it("includes All Categories and every category in the mock collection", () => {
    expect(normalizedCategories(mockRecipes)).toEqual([
      "",
      "breakfast",
      "dinner",
      "lunch",
      "snack",
    ]);
    expect(filterRecipes(mockRecipes).map(({ id }) => id)).toEqual(
      mockRecipes.map(({ id }) => id),
    );
  });

  it.each(["Breakfast", "Lunch", "Dinner", "Snack"])(
    "filters mock recipes by %s",
    (category) => {
      const selected = category.toLowerCase();
      const results = filterRecipes(mockRecipes, "", selected);
      expect(results.length).toBeGreaterThan(0);
      expect(results.every((recipe) => recipe.category === category)).toBe(true);
    },
  );

  it("applies text search without a category selection", () => {
    expect(filterRecipes(mockRecipes, "omelet").map(({ id }) => id)).toEqual([
      "spinach-feta-omelet",
    ]);
  });

  it("applies category and text search together", () => {
    expect(filterRecipes(mockRecipes, "tomato", "dinner").map(({ id }) => id)).toEqual([
      "tomato-spinach-pasta",
    ]);
  });

  it("returns no results when no recipe matches both filters", () => {
    expect(filterRecipes(mockRecipes, "omelet", "lunch")).toEqual([]);
  });

  it("groups null, missing, and blank categories as Uncategorized", () => {
    const recipes = [
      { name: "Null", category: null, ingredients: [] },
      { name: "Missing", ingredients: [] },
      { name: "Blank", category: "   ", ingredients: [] },
    ];
    expect(categoryOptions(recipes)).toEqual([
      { value: "", label: "All Categories" },
      { value: "uncategorized", label: "Uncategorized" },
    ]);
    expect(filterRecipes(recipes, "", "uncategorized")).toHaveLength(3);
  });

  it("compares categories without case or surrounding whitespace differences", () => {
    const recipes = [
      { name: "One", category: "  BREAKFAST ", ingredients: [] },
      { name: "Two", category: "Breakfast", ingredients: [] },
    ];
    expect(categoryOptions(recipes)).toEqual([
      { value: "", label: "All Categories" },
      { value: "breakfast", label: "  BREAKFAST " },
    ]);
    expect(filterRecipes(recipes, "  one ", "breakfast")).toEqual([recipes[0]]);
  });
});
