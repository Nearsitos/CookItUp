import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api.js";
import { apiConfig, getApiBaseUrl, getDataMode, setDataMode } from "../config.js";
import { addItem, deleteItem, getInventory, updateItem } from "./inventoryService.js";
import { getrecipe, getRecipeById } from "./recipesService.js";

const originalConfig = globalThis.COOKITUP_CONFIG;

function response({ status = 200, body, contentType = "application/json" } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(contentType ? { "content-type": contentType } : {}),
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(typeof body === "string" ? body : ""),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalConfig === undefined) delete globalThis.COOKITUP_CONFIG;
  else globalThis.COOKITUP_CONFIG = originalConfig;
});

describe("frontend API foundation", () => {
  it("uses the default and configured API base URL", () => {
    expect(getApiBaseUrl()).toBe("http://localhost:3000");
    globalThis.COOKITUP_CONFIG = { apiBaseUrl: "https://api.example.test/" };
    expect(getApiBaseUrl()).toBe("https://api.example.test");
  });

  it("uses the localStorage API URL and rejects invalid URL values", () => {
    const values = new Map([[apiConfig.API_BASE_URL_KEY, "http://localhost:4567/"]]);
    vi.stubGlobal("localStorage", { getItem: (key) => values.get(key) ?? null });
    expect(getApiBaseUrl()).toBe("http://localhost:4567");
    values.set(apiConfig.API_BASE_URL_KEY, "javascript:alert(1)");
    expect(getApiBaseUrl()).toBe("http://localhost:3000");
  });

  it("defaults to mock mode and allows explicit API mode selection", () => {
    const values = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    });
    expect(getDataMode()).toBe("mock");
    setDataMode("api");
    expect(values.get(apiConfig.MODE_KEY)).toBe("api");
    expect(getDataMode()).toBe("api");
    expect(() => setDataMode("other")).toThrow(TypeError);
  });

  it("uses safe defaults when localStorage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(getDataMode()).toBe("mock");
    expect(getApiBaseUrl()).toBe("http://localhost:3000");
    expect(() => setDataMode("api")).toThrow("Could not save data mode in browser storage");
  });

  it("reads mock inventory and recipes from populated document-relative data paths", async () => {
    const inventory = [{ id: "food-1", name: "Avocado" }];
    const recipes = [{ id: "omelet", name: "Omelet" }];
    const fetchMock = vi.fn((url) => Promise.resolve(response({ body: url.endsWith("inventory.json") ? inventory : recipes })));
    vi.stubGlobal("fetch", fetchMock);

    expect(await getInventory()).toEqual(inventory);
    expect(await getrecipe()).toEqual(recipes);
    expect(await getRecipeById("omelet")).toEqual(recipes[0]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "./data/inventory.json",
      "./data/recipes.json",
      "./data/recipes.json",
    ]);
  });

  it("sends JSON and returns a successful JSON response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ body: [{ id: "a" }] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await api.post("/api/inventory", { name: "Avocado" })).toEqual([{ id: "a" }]);
    expect(fetchMock).toHaveBeenCalledWith("http://localhost:3000/api/inventory", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Avocado" }),
      headers: expect.any(Headers),
    }));
    expect(fetchMock.mock.calls[0][1].headers.get("Content-Type")).toBe("application/json");
  });

  it("returns null for an empty HTTP 204 response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ status: 204, body: undefined, contentType: "" })));
    expect(await api.delete("/api/inventory/item-1")).toBeNull();
  });

  it("maps the documented server error envelope to a useful ApiError", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({
      status: 400,
      body: { error: { code: "VALIDATION_ERROR", message: "Name is required", details: [{ field: "name" }] } },
    })));
    await expect(api.get("/api/inventory")).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Name is required",
      details: [{ field: "name" }],
    });
  });

  it("represents network failures as NETWORK_ERROR", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(api.get("/api/recipes")).rejects.toMatchObject({
      name: "ApiError",
      code: "NETWORK_ERROR",
      cause: expect.any(TypeError),
    });
  });

  it("uses the plural recipe API path in API mode", async () => {
    globalThis.COOKITUP_CONFIG = { dataMode: "api" };
    const fetchMock = vi.fn().mockResolvedValue(response({ body: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await getrecipe();
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:3000/api/recipes");
  });

  it("uses the plural recipe detail path and encodes its ID", async () => {
    globalThis.COOKITUP_CONFIG = { dataMode: "api" };
    const fetchMock = vi.fn().mockResolvedValue(response({ body: { id: "recipe one" } }));
    vi.stubGlobal("fetch", fetchMock);
    await getRecipeById("recipe one");
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:3000/api/recipes/recipe%20one");
  });

  it("uses the inventory HTTP methods and route paths in API mode", async () => {
    globalThis.COOKITUP_CONFIG = { dataMode: "api" };
    const fetchMock = vi.fn().mockResolvedValue(response({ body: { id: "item-1" } }));
    vi.stubGlobal("fetch", fetchMock);
    await getInventory();
    await addItem({ name: "Avocado" });
    await updateItem("item 1", { quantity: 2 });
    await deleteItem("item 1");
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ["http://localhost:3000/api/inventory", "GET"],
      ["http://localhost:3000/api/inventory", "POST"],
      ["http://localhost:3000/api/inventory/item%201", "PATCH"],
      ["http://localhost:3000/api/inventory/item%201", "DELETE"],
    ]);
  });
});
