import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api.js";
import { apiConfig, getApiBaseUrl, getDataMode, setDataMode } from "../config.js";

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
    const { getrecipe } = await import("./recipesService.js");
    await getrecipe();
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:3000/api/recipes");
  });
});
