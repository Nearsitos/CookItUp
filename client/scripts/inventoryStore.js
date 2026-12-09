import { getDataMode } from "./config.js";
import {
  addItem,
  deleteItem,
  getInventory,
  updateItem,
} from "./services/inventoryService.js";
import { isISODate } from "./utils/dates.js";

const API_FIELDS = ["name", "quantity", "calories", "servingSize", "unit"];
const UI_CATEGORIES = new Set([
  "Meats & Protein", "Greens", "Grains", "Dairy", "Produce", "Seasonings", "Other",
]);
const STORAGE_LOCATIONS = new Set(["fridge", "freezer", "pantry", "seasonings", "other"]);
const SERVING_UNITS = new Set(["oz", "fl oz", "cup", "tbsp", "tsp", "g", "ml"]);

function storageRead(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function storageWrite(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // The current page remains usable if browser storage is unavailable.
  }
}

function validItems(value) {
  return (
    Array.isArray(value) &&
    value.every((item) => item?.name && Number.isFinite(Number(item.quantity)))
  );
}

function apiFields(item) {
  return Object.fromEntries(
    API_FIELDS.filter((field) => Object.hasOwn(item, field)).map((field) => [
      field,
      item[field],
    ]),
  );
}

function safeMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const metadata = {};
  if (UI_CATEGORIES.has(value.category)) metadata.category = value.category;
  if (STORAGE_LOCATIONS.has(value.storage)) metadata.storage = value.storage;
  if (value.expiryDate === null || isISODate(value.expiryDate)) {
    metadata.expiryDate = value.expiryDate;
  }
  if (SERVING_UNITS.has(value.servingUnit)) metadata.servingUnit = value.servingUnit;
  if (value.barcode === null || /^\d{8,14}$/.test(String(value.barcode))) {
    metadata.barcode = value.barcode;
  }
  return metadata;
}

function sameName(left, right) {
  return String(left || "").trim().toLowerCase() ===
    String(right || "").trim().toLowerCase();
}

export function createInventoryStore({
  service = { addItem, deleteItem, getInventory, updateItem },
  mode = getDataMode,
  storage = globalThis.localStorage,
  key = "cookitup-mvp-inventory",
  fallback = [],
} = {}) {
  const metadataKey = `${key}-api-metadata`;
  const store = {
    items: [],
    status: "loading",
    error: "",
    pending: false,
  };

  function readSavedInventory() {
    try {
      const saved = storageRead(storage, key);
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      return validItems(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function readMetadata() {
    try {
      const parsed = JSON.parse(storageRead(storage, metadataKey) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }

  function saveMockInventory() {
    storageWrite(storage, key, store.items);
  }

  function saveApiMetadata() {
    const saved = readMetadata();
    const current = new Set(store.items.map((item) => String(item.id)));
    for (const id of Object.keys(saved)) {
      if (!current.has(id)) delete saved[id];
    }
    for (const item of store.items) {
      const metadata = {};
      for (const field of ["category", "storage", "expiryDate", "servingUnit", "barcode"]) {
        if (Object.hasOwn(item, field)) metadata[field] = item[field];
      }
      saved[String(item.id)] = metadata;
    }
    storageWrite(storage, metadataKey, saved);
  }

  function persist() {
    if (mode() === "mock") saveMockInventory();
    else saveApiMetadata();
  }

  function beginMutation() {
    if (store.pending) throw new Error("An inventory change is already in progress.");
    store.pending = true;
  }

  async function load() {
    store.status = "loading";
    store.error = "";
    if (mode() === "api") {
      try {
        const inventory = await service.getInventory();
        if (!validItems(inventory)) throw new Error("The API returned invalid inventory data.");
        const metadata = readMetadata();
        const serverIds = new Set(inventory.map((item) => String(item.id)));
        let metadataChanged = false;
        for (const id of Object.keys(metadata)) {
          if (!serverIds.has(id)) {
            delete metadata[id];
            metadataChanged = true;
          }
        }
        if (metadataChanged) storageWrite(storage, metadataKey, metadata);
        store.items = inventory.map((item) => ({
          ...item,
          ...safeMetadata(metadata[String(item.id)]),
        }));
        store.status = "ready";
        return store.items;
      } catch (error) {
        store.items = [];
        store.status = "error";
        store.error = error?.message || "Could not load inventory.";
        throw error;
      }
    }

    const saved = readSavedInventory();
    try {
      const starter = await service.getInventory();
      store.items = saved || (validItems(starter) ? starter : structuredClone(fallback));
    } catch {
      store.items = saved || structuredClone(fallback);
      if (!saved) saveMockInventory();
    }
    store.status = "ready";
    return store.items;
  }

  async function add(item) {
    beginMutation();
    try {
      const existing = store.items.find((entry) => sameName(entry.name, item.name));
      if (mode() === "api") {
        let saved;
        if (existing) {
          const body = { quantity: Number(existing.quantity) + Number(item.quantity) };
          saved = await service.updateItem(existing.id, body);
          const metadata = {
            expiryDate:
              item.expiryDate && (!existing.expiryDate || item.expiryDate < existing.expiryDate)
                ? item.expiryDate
                : existing.expiryDate,
          };
          store.items = store.items.map((entry) =>
            entry.id === existing.id
              ? { ...entry, ...saved, ...metadata, id: existing.id, quantity: body.quantity }
              : entry,
          );
        } else {
          const body = apiFields(item);
          saved = await service.addItem(body);
          if (!saved || saved.id === null || saved.id === undefined) {
            throw new Error("The API did not return the created inventory item.");
          }
          store.items = [...store.items, { ...saved, ...item, id: saved.id }];
        }
      } else if (existing) {
        const changes = {
          quantity: Number(existing.quantity) + Number(item.quantity),
          expiryDate:
            item.expiryDate && (!existing.expiryDate || item.expiryDate < existing.expiryDate)
              ? item.expiryDate
              : existing.expiryDate,
        };
        const saved = await service.updateItem(existing.id, changes);
        store.items = store.items.map((entry) =>
          entry.id === existing.id ? { ...entry, ...saved, ...changes, id: existing.id } : entry,
        );
      } else {
        const saved = await service.addItem(item);
        store.items = [...store.items, { ...item, ...saved }];
      }
      persist();
      return store.items;
    } finally {
      store.pending = false;
    }
  }

  async function update(id, changes) {
    beginMutation();
    try {
      const current = store.items.find((item) => String(item.id) === String(id));
      if (!current) throw new Error("That inventory item is no longer available.");
      const saved =
        mode() === "api"
          ? Object.keys(apiFields(changes)).length
            ? await service.updateItem(id, apiFields(changes))
            : {}
          : await service.updateItem(id, changes);
      store.items = store.items.map((item) =>
        String(item.id) === String(id)
          ? { ...item, ...saved, ...changes, id: item.id }
          : item,
      );
      persist();
      return store.items;
    } finally {
      store.pending = false;
    }
  }

  async function remove(id) {
    beginMutation();
    try {
      await service.deleteItem(id);
      store.items = store.items.filter((item) => String(item.id) !== String(id));
      persist();
      return store.items;
    } finally {
      store.pending = false;
    }
  }

  function replace(items) {
    if (mode() !== "mock") {
      throw new Error("Importing a pantry file is available in mock mode only.");
    }
    if (!validItems(items)) throw new Error("Inventory data is invalid.");
    store.items = items;
    saveMockInventory();
    store.status = "ready";
    return store.items;
  }

  return { load, add, update, remove, replace, state: store };
}
