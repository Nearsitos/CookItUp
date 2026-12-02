import { getApiBaseUrl } from "../config.js";

export class ApiError extends Error {
  constructor(message, { status = null, code = "API_ERROR", details = null, cause } = {}) {
    super(message, { cause });
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(method, path, body, options = {}) {
  const url = `${getApiBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = new Headers(options.headers || {});
  const init = { ...options, method, headers };
  delete init.baseUrl;

  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch (cause) {
    throw new ApiError("Could not reach the CookItUp API. Check that the backend is running and the API URL is correct.", {
      code: "NETWORK_ERROR",
      cause,
    });
  }

  if (response.status === 204) return null;

  const contentType = response.headers.get("content-type") || "";
  let payload = null;
  if (contentType.includes("json")) {
    try {
      payload = await response.json();
    } catch (cause) {
      throw new ApiError("The API returned invalid JSON.", { status: response.status, code: "INVALID_JSON", cause });
    }
  } else {
    const text = await response.text();
    payload = text ? { message: text } : null;
  }

  if (!response.ok) {
    const error = payload?.error;
    throw new ApiError(error?.message || payload?.message || `API request failed with HTTP ${response.status}.`, {
      status: response.status,
      code: error?.code || "HTTP_ERROR",
      details: error?.details || null,
    });
  }
  return payload;
}

export const api = Object.freeze({
  get: (path, options) => request("GET", path, undefined, options),
  post: (path, body, options) => request("POST", path, body, options),
  patch: (path, body, options) => request("PATCH", path, body, options),
  delete: (path, options) => request("DELETE", path, undefined, options),
});
