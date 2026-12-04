import { getDataMode } from "../config.js";
import { api } from "./api.js";

// Fetch paths resolve from client/index.html, not from this module's directory.
const MOCK_URL = "./data/inventory.json";

async function getMockInventory() {
  const response = await fetch(MOCK_URL);
  if (!response.ok) throw new Error(`Could not load mock inventory (HTTP ${response.status}).`);
  return response.json();
}

export async function getInventory() {
  return getDataMode() === "mock" ? getMockInventory() : api.get("/api/inventory");
}

export async function addItem(item) {
  if (getDataMode() === "api") return api.post("/api/inventory", item);
  return { ...item, id: item.id || globalThis.crypto.randomUUID() };
}

export async function updateItem(id, changes) {
  if (getDataMode() === "api") return api.patch(`/api/inventory/${encodeURIComponent(id)}`, changes);
  return { id, ...changes };
}

export async function deleteItem(id) {
  if (getDataMode() === "api") return api.delete(`/api/inventory/${encodeURIComponent(id)}`);
  return null;
}
