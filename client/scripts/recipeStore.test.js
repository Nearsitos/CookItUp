import { afterEach, describe, expect, it, vi } from "vitest";
import { createRecipeStore } from "./recipeStore.js";
import { getrecipe } from "./services/recipesService.js";

const originalConfig = globalThis.COOKITUP_CONFIG;

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalConfig === undefined) delete globalThis.COOKITUP_CONFIG;
  else globalThis.COOKITUP_CONFIG = originalConfig;
});

const recipe = {
  id: "omelet",
  name: "Spinach omelet",
  image: null,
  time_minutes: 12,
  category: null,
  description: null,
  ingredients: ["Eggs", "Spinach"],
  steps: ["Whisk eggs.", "Cook gently."],
};

describe("recipe UI data workflow", () => {
  it("loads and normalizes the mock collection for the existing UI shape", async () => {
    const getRecipes = vi.fn().mockResolvedValue([recipe]);
    const store = createRecipeStore({ service: { getRecipes }, mode: () => "mock" });

    await store.load();

    expect(getRecipes).toHaveBeenCalledTimes(1);
    expect(store.state).toMatchObject({
      status: "ready",
      recipes: [{
        id: "omelet", name: "Spinach omelet", image: "", time: 12,
        category: "Uncategorized", description: "", servings: null, calories: null,
        ingredients: ["Eggs", "Spinach"], steps: ["Whisk eggs.", "Cook gently."],
      }],
    });
  });

  it("keeps an empty API collection as a ready empty state", async () => {
    const store = createRecipeStore({
      service: { getRecipes: vi.fn().mockResolvedValue([]) },
      mode: () => "api",
      fallback: [recipe],
    });

    await store.load();
    expect(store.state).toMatchObject({ status: "ready", recipes: [], error: "" });
  });

  it("loads API mode through the recipe service collection endpoint", async () => {
    globalThis.COOKITUP_CONFIG = { dataMode: "api" };
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      json: vi.fn().mockResolvedValue([recipe]),
    });
    vi.stubGlobal("fetch", fetchMock);
    const store = createRecipeStore({ service: { getRecipes: getrecipe }, mode: () => "api" });

    await store.load();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3000/api/recipes",
      expect.objectContaining({ method: "GET" }),
    );
    expect(store.state.recipes[0]).toMatchObject({ time: 12, category: "Uncategorized" });
  });

  it("retains valid empty recipe lists and normalizes absent optional fields without inventing values", async () => {
    const store = createRecipeStore({
      service: {
        getRecipes: vi.fn().mockResolvedValue([{
          id: "steps-only", name: "A recipe", time: null, image: null,
          category: null, description: null, ingredients: [], steps: [],
        }]),
      },
      mode: () => "api",
    });

    await store.load();
    expect(store.state.recipes[0]).toMatchObject({
      time: null, image: "", category: "Uncategorized", description: "",
      servings: null, calories: null, ingredients: [], steps: [],
    });
  });

  it("surfaces API errors without falling back to mock recipes", async () => {
    const store = createRecipeStore({
      service: { getRecipes: vi.fn().mockRejectedValue(new Error("API unavailable")) },
      mode: () => "api",
      fallback: [recipe],
    });

    await expect(store.load()).rejects.toThrow("API unavailable");
    expect(store.state).toMatchObject({ status: "error", recipes: [], error: "API unavailable" });
  });

  it("allows retry after a failed API load", async () => {
    const getRecipes = vi.fn()
      .mockRejectedValueOnce(new Error("temporary outage"))
      .mockResolvedValueOnce([recipe]);
    const store = createRecipeStore({ service: { getRecipes }, mode: () => "api" });

    await expect(store.load()).rejects.toThrow("temporary outage");
    expect(store.state.status).toBe("error");
    await store.load();

    expect(getRecipes).toHaveBeenCalledTimes(2);
    expect(store.state).toMatchObject({ status: "ready", recipes: [{ id: "omelet" }], error: "" });
  });

  it("keeps the established mock fallback if the mock file cannot load", async () => {
    const store = createRecipeStore({
      service: { getRecipes: vi.fn().mockRejectedValue(new Error("file unavailable")) },
      mode: () => "mock",
      fallback: [{ ...recipe, time: 15, time_minutes: undefined, category: "Breakfast" }],
    });

    await store.load();
    expect(store.state).toMatchObject({ status: "ready", recipes: [{ id: "omelet", time: 15, category: "Breakfast" }] });
  });

  it("deduplicates overlapping collection requests", async () => {
    let finish;
    const getRecipes = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const store = createRecipeStore({ service: { getRecipes }, mode: () => "api" });

    const first = store.load();
    const second = store.load();
    expect(first).toBe(second);
    expect(getRecipes).toHaveBeenCalledTimes(1);
    expect(store.state.status).toBe("loading");
    finish([]);
    await Promise.all([first, second]);
    expect(store.state).toMatchObject({ status: "ready", recipes: [] });
  });

  it("starts a new request after a mode switch and ignores the older response", async () => {
    let selectedMode = "api";
    const resolveRequests = [];
    const getRecipes = vi.fn(() => new Promise((resolve) => resolveRequests.push(resolve)));
    const store = createRecipeStore({ service: { getRecipes }, mode: () => selectedMode });

    const apiRequest = store.load();
    selectedMode = "mock";
    const mockRequest = store.load();
    expect(getRecipes).toHaveBeenCalledTimes(2);

    resolveRequests[1]([{ ...recipe, id: "mock-recipe", name: "Mock recipe" }]);
    await mockRequest;
    resolveRequests[0]([{ ...recipe, id: "api-recipe", name: "API recipe" }]);
    await apiRequest;

    expect(store.state).toMatchObject({
      status: "ready",
      recipes: [{ id: "mock-recipe", name: "Mock recipe" }],
    });
  });

  it("does not publish a response when mode changes before it completes", async () => {
    let selectedMode = "api";
    let finish;
    const store = createRecipeStore({
      service: { getRecipes: () => new Promise((resolve) => { finish = resolve; }) },
      mode: () => selectedMode,
      fallback: [recipe],
    });

    const request = store.load();
    selectedMode = "mock";
    finish([{ ...recipe, id: "stale-api-recipe" }]);
    await request;

    expect(store.state).toMatchObject({
      status: "error",
      error: expect.stringContaining("Data mode changed"),
      recipes: [],
    });
  });
});
