# Frontend API setup

The frontend is served as static HTML and ES modules and has no bundler, so it does not read `.env` files or build-time environment variables. The browser-visible API configuration is centralized in `client/scripts/config.js`.

Mock mode is the default. To select API mode in the browser developer console:

```js
localStorage.setItem("cookitup-data-mode", "api");
location.reload();
```

To return to mock mode:

```js
localStorage.setItem("cookitup-data-mode", "mock");
location.reload();
```

The default backend URL is `http://localhost:3000`. To point this browser at another backend, set:

```js
localStorage.setItem("cookitup-api-base-url", "http://localhost:3000");
```

These values are per-browser settings and are not committed. An embedding page can instead set `window.COOKITUP_CONFIG = { dataMode: "mock", apiBaseUrl: "http://localhost:3000" }` before loading the frontend modules. `dataMode` accepts `mock` or `api`; invalid or missing values select mock mode. Do not put database credentials, API keys, or server secrets in browser configuration. No production or team-testing URL is configured.

API errors from the shared client are `ApiError` instances with `status`, `code`, and optional `details` fields. Server JSON error envelopes retain their code, message, and validation details. Network failures use `NETWORK_ERROR`; malformed JSON uses `INVALID_JSON`. A `204 No Content` response resolves to `null`. API failures are surfaced to callers rather than silently switching to mock data.

The inventory screen uses `inventoryService.js` in both modes. Mock mode loads the starter JSON from `client/data/inventory.json`, then uses the saved `cookitup-mvp-inventory` browser value when present; add, edit, delete, and JSON import continue to persist there. If the mock file cannot be fetched, built-in starter inventory remains available. API mode loads and changes inventory through `/api/inventory`; a failed API request is shown in the screen and never falls back to mock data. API inventory fields are stored by the server. The UI-only `category`, `storage`, and `expiryDate` fields are saved in browser metadata keyed by server item ID. JSON import is disabled in API mode because the API has no bulk-import endpoint. Export remains available in either mode.

The recipe UI loads its collection through `recipesService.js`. Mock mode reads `client/data/recipes.json` (with the existing in-app mock fallback if that file is unavailable); API mode calls `GET /api/recipes` and displays loading, empty, or error state without using mock data on failure. Recipe values are normalized to the UI shape, including `time_minutes` to `time`. Missing optional time, servings, and calories are shown as unlisted; nullable image, category, and description values use neutral presentation defaults. The collection includes the ingredients and steps needed by the existing detail dialog, so opening a card does not make another request. `getRecipeById()` remains available for a future detail flow that needs it. The service's mock paths are document-relative `./data/...`; `client/mock-data/` contains empty placeholder files.

The recipe page can call Gemini through the backend whether recipe and pantry data are currently in mock mode or API mode. These AI actions always use the configured API base URL and require the Express server to be running with `GEMINI_API_KEY` configured in its private `.env`. The browser never receives the provider key.

AI requests include the currently loaded pantry items and the dietary preferences selected in the browser. Use sample inventory for a presentation if you do not want real pantry details sent to Gemini; free-tier content may be used by Google to improve its products. The server opts out of stored Interactions records with `store: false`.

## Configuration reference

| Browser setting | Default | Purpose |
| --- | --- | --- |
| `cookitup-data-mode` | `mock` | Chooses mock or API mode for frontend services |
| `cookitup-api-base-url` | `http://localhost:3000` | Express server origin, without a trailing slash requirement |

There are no required frontend environment variables with the current static build. Backend `.env` variables are server-only and are documented separately in `Server/README.md`.
