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

The current app shell continues to load its starter JSON and preserve inventory, preferences, and theme in localStorage. The API services are prepared for later screen integration; selecting API mode currently changes calls made through those services only.

## Configuration reference

| Browser setting | Default | Purpose |
| --- | --- | --- |
| `cookitup-data-mode` | `mock` | Chooses mock or API mode for frontend services |
| `cookitup-api-base-url` | `http://localhost:3000` | Express server origin, without a trailing slash requirement |

There are no required frontend environment variables with the current static build. Backend `.env` variables are server-only and are documented separately in `Server/README.md`.
