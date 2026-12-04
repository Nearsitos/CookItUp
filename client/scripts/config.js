const DEFAULT_API_BASE_URL = "http://localhost:3000";
const MODE_KEY = "cookitup-data-mode";
const API_BASE_URL_KEY = "cookitup-api-base-url";

function readStorage(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function getApiBaseUrl() {
  const configured = globalThis.COOKITUP_CONFIG?.apiBaseUrl ?? readStorage(API_BASE_URL_KEY);
  if (typeof configured !== "string" || !configured.trim()) return DEFAULT_API_BASE_URL;
  try {
    const url = new URL(configured.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return DEFAULT_API_BASE_URL;
    return url.href.replace(/\/+$/, "");
  } catch {
    return DEFAULT_API_BASE_URL;
  }
}

export function getDataMode() {
  const configured = globalThis.COOKITUP_CONFIG?.dataMode ?? readStorage(MODE_KEY);
  return configured === "api" ? "api" : "mock";
}

export function setDataMode(mode) {
  if (mode !== "mock" && mode !== "api") {
    throw new TypeError('Data mode must be "mock" or "api".');
  }
  try {
    if (!globalThis.localStorage) throw new Error("Browser storage is unavailable.");
    globalThis.localStorage.setItem(MODE_KEY, mode);
  } catch {
    throw new Error("Could not save data mode in browser storage.");
  }
}

export const apiConfig = Object.freeze({ DEFAULT_API_BASE_URL, MODE_KEY, API_BASE_URL_KEY });
