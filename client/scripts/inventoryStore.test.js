import { describe, expect, it, vi } from "vitest";
import { createInventoryStore } from "./inventoryStore.js";

function makeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

const starter = [
  {
    id: "food-1",
    name: "Avocado",
    category: "Produce",
    storage: "fridge",
    quantity: 2,
    calories: 160,
    servingSize: 100,
    unit: "piece",
    expiryDate: null,
  },
];

describe("inventory UI data workflow", () => {
  it("keeps mock starter loading, localStorage override, and mock CRUD persistence", async () => {
    const storage = makeStorage({
      pantry: JSON.stringify([{ ...starter[0], quantity: 4 }]),
    });
    const service = {
      getInventory: vi.fn().mockResolvedValue(starter),
      addItem: vi.fn(async (item) => ({ ...item, id: "food-2" })),
      updateItem: vi.fn(async (id, changes) => ({ id, ...changes })),
      deleteItem: vi.fn().mockResolvedValue(null),
    };
    const store = createInventoryStore({ service, mode: () => "mock", storage, key: "pantry" });

    await store.load();
    expect(store.state.status).toBe("ready");
    expect(store.state.items[0].quantity).toBe(4);
    await store.add({ name: "Eggs", quantity: 6, calories: 72, servingSize: 50, unit: "piece" });
    await store.update("food-2", { quantity: 3 });
    await store.remove("food-1");

    expect(service.addItem).toHaveBeenCalledWith(expect.objectContaining({ name: "Eggs" }));
    expect(JSON.parse(storage.getItem("pantry"))).toEqual([
      expect.objectContaining({ id: "food-2", quantity: 3 }),
    ]);
  });

  it("loads API items with browser metadata and sends only supported fields", async () => {
    const storage = makeStorage({
      "pantry-api-metadata": JSON.stringify({
        server1: {
          category: "Produce", storage: "pantry", expiryDate: "2027-01-01",
          name: "Local spoof", id: "wrong-id", user_id: "wrong-user",
        },
        deletedElsewhere: { category: "Dairy", storage: "fridge", expiryDate: null },
      }),
    });
    const service = {
      getInventory: vi.fn().mockResolvedValue([
        { id: "server1", name: "Avocado", quantity: 2, calories: 160, servingSize: 100, unit: "piece" },
      ]),
      addItem: vi.fn().mockResolvedValue({
        id: "server2", name: "Eggs", quantity: 6, calories: 72, servingSize: 50, unit: "qty",
      }),
      updateItem: vi.fn().mockResolvedValue({ id: "server1", quantity: 3 }),
      deleteItem: vi.fn().mockResolvedValue(null),
    };
    const store = createInventoryStore({ service, mode: () => "api", storage, key: "pantry" });
    await store.load();

    expect(store.state.items[0]).toMatchObject({
      id: "server1", name: "Avocado", category: "Produce", storage: "pantry", expiryDate: "2027-01-01",
    });
    expect(JSON.parse(storage.getItem("pantry-api-metadata"))).not.toHaveProperty("deletedElsewhere");
    await store.add({
      name: "Eggs", quantity: 6, calories: 72, servingSize: 50, unit: "qty",
      category: "Meats & Protein", storage: "fridge", expiryDate: null, user_id: "forbidden",
    });
    await store.update("server1", {
      name: "Avocado", quantity: 3, calories: 160, servingSize: 100, unit: "piece",
      category: "Produce", storage: "fridge", expiryDate: "2027-02-01", user_id: "forbidden",
    });
    await store.remove("server2");
    expect(JSON.parse(storage.getItem("pantry-api-metadata"))).not.toHaveProperty("server2");

    expect(service.addItem).toHaveBeenCalledWith({
      name: "Eggs", quantity: 6, calories: 72, servingSize: 50, unit: "qty",
    });
    expect(service.updateItem).toHaveBeenCalledWith("server1", {
      name: "Avocado", quantity: 3, calories: 160, servingSize: 100, unit: "piece",
    });
    const metadataAfterEdit = JSON.parse(storage.getItem("pantry-api-metadata"));
    expect(metadataAfterEdit.server1).toMatchObject({
      category: "Produce", storage: "fridge", expiryDate: "2027-02-01",
    });
    const reloaded = createInventoryStore({
      service: {
        getInventory: vi.fn().mockResolvedValue([
          { id: "server1", name: "Avocado", quantity: 3, calories: 160, servingSize: 100, unit: "piece" },
        ]),
      },
      mode: () => "api",
      storage,
      key: "pantry",
    });
    await reloaded.load();
    expect(reloaded.state.items[0]).toMatchObject({
      id: "server1", name: "Avocado", category: "Produce", storage: "fridge", expiryDate: "2027-02-01",
    });

    expect(service.deleteItem).toHaveBeenCalledWith("server2");
    expect(JSON.parse(storage.getItem("pantry-api-metadata"))).not.toHaveProperty("server2");
  });

  it("shows API load failures without falling back to mock inventory", async () => {
    const service = { getInventory: vi.fn().mockRejectedValue(new Error("API unavailable")) };
    const store = createInventoryStore({
      service,
      mode: () => "api",
      storage: makeStorage({ pantry: JSON.stringify(starter) }),
      key: "pantry",
      fallback: starter,
    });

    await expect(store.load()).rejects.toThrow("API unavailable");
    expect(store.state).toMatchObject({ status: "error", error: "API unavailable", items: [] });
  });

  it("does not update local state when an API mutation fails", async () => {
    const original = { ...starter[0] };
    const store = createInventoryStore({
      service: {
        getInventory: vi.fn().mockResolvedValue([original]),
        updateItem: vi.fn().mockRejectedValue(new Error("Save rejected")),
      },
      mode: () => "api",
      storage: makeStorage(),
    });
    await store.load();

    await expect(store.update(original.id, { quantity: 5 })).rejects.toThrow("Save rejected");
    expect(store.state.items).toEqual([original]);
  });

  it("blocks duplicate mutations while a request is pending", async () => {
    let finish;
    const addItem = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const store = createInventoryStore({
      service: { getInventory: vi.fn().mockResolvedValue([]), addItem },
      mode: () => "api",
      storage: makeStorage(),
    });
    await store.load();

    const first = store.add({ name: "Eggs", quantity: 1, calories: null, servingSize: null });
    expect(store.state.pending).toBe(true);
    await expect(store.add({ name: "Eggs", quantity: 1, calories: null, servingSize: null }))
      .rejects.toThrow("already in progress");
    expect(addItem).toHaveBeenCalledTimes(1);
    finish({ id: "server1", name: "Eggs", quantity: 1, calories: null, servingSize: null });
    await first;
    expect(store.state.pending).toBe(false);
  });
});
