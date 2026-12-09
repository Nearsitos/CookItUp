# CookItUp API contract

This document distinguishes routes implemented by the Express server from planned routes. API errors use this JSON envelope unless a route documents an operational health response:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description"
  }
}
```

Validation errors may include `error.details`, an array of `{ "field", "message" }` objects. Unexpected server failures use `INTERNAL_ERROR` and do not expose database messages or driver codes.

## Identity and access

No authentication provider is implemented. In `NODE_ENV=development`, inventory routes receive `req.user.id` from server middleware that looks up exactly one user with `is_demo = 1` and display name `CookItUp starter demo`. Request bodies, query parameters, and headers cannot select that identity. If the demo user is missing or ambiguous, the request fails safely with HTTP 503.

Outside development, inventory routes return HTTP 401 because no authenticated user context exists. Recipes are shared, read-only data and do not require a user context. The development identity middleware is not enabled in production.

## Implemented: inventory

Inventory is scoped to the resolved server-side user. The API object preserves the starter inventory fields and omits database-only columns:

```json
{
  "id": "server-generated-id",
  "name": "Avocado",
  "quantity": 2,
  "calories": 160,
  "servingSize": 100,
  "unit": "piece"
}
```

### `GET /api/inventory`

Returns `200` and an array of the current user's inventory objects. Client-supplied user IDs are ignored for identity resolution.

```json
[
  { "id": "food-1", "name": "Avocado", "quantity": 2, "calories": 160, "servingSize": 100, "unit": "piece" }
]
```

Statuses: `200`, `401` when there is no resolved user, `503` when the development user cannot be resolved, and `500` for unexpected failures.

### `POST /api/inventory`

Creates an item and returns `201` with the created object. The server generates `id`, assigns `req.user.id`, and resolves the shared ingredient record by normalized name.

Request body:

```json
{
  "name": "Avocado",
  "quantity": 2,
  "calories": 160,
  "servingSize": 100,
  "unit": "piece"
}
```

Required: `name` (trimmed, non-empty, at most 160 characters), `quantity` (finite number, at least 0, at most 3 decimal places), `calories` (finite number, at least 0, at most 2 decimal places), and `servingSize` (finite number, at least 1, at most 3 decimal places). Numeric limits also respect the corresponding database column range. `unit` is optional and may be a non-empty string up to 40 characters or `null`.

Client-supplied `id`, `user_id`, and other unsupported fields are rejected with `400 VALIDATION_ERROR`.

Statuses: `201`, `400` for invalid input, `401` without a resolved user, `503` if development identity is unavailable, and `500` for unexpected failures.

### `PATCH /api/inventory/:id`

Partially updates and returns the item with `200`. Only supplied writable fields change. At least one writable field is required.

```json
{ "quantity": 3, "unit": null }
```

Writable fields: `name`, `quantity`, `calories`, `servingSize`, and `unit`, using the POST validation rules. `calories`, `servingSize`, and `unit` may explicitly be set to `null`; omitted fields remain unchanged. `quantity` and `name` cannot be null. `id` and `user_id` are not writable.

The lookup/update uses both the resolved user ID and item ID. Missing and non-owned items have the same response.

Statuses: `200`, `400` for invalid input or ID, `401` without a resolved user, `404` with `NOT_FOUND`, `503` if development identity is unavailable, and `500` for unexpected failures.

### `DELETE /api/inventory/:id`

Deletes only an item matching both the resolved user ID and item ID. Returns `204` with no response body. Missing and non-owned items both return `404 NOT_FOUND`.

Statuses: `204`, `400` for an invalid ID, `401` without a resolved user, `404` when no owned item matches, `503` if development identity is unavailable, and `500` for unexpected failures.

## Implemented: shared recipe retrieval

Recipe reads are shared and read-only. Both endpoints return the frontend fields `id`, `name`, `image`, `time`, `category`, `description`, `ingredients`, and `steps`. `time` maps from `time_minutes`; `steps` is always a string array. `ingredients` is an ordered array of ingredient-name strings. The current schema does not store recipe ingredient quantities or units, so those are not returned.

Recipe servings and calorie totals are not part of the current API response. The frontend shows those values as unlisted when unavailable instead of inferring them.

### `GET /api/recipes`

Returns `200` and an array of recipes. Empty recipe collections return `[]`.

```json
[
  {
    "id": "spinach-feta-omelet",
    "name": "Spinach & feta omelet",
    "image": "https://example.test/omelet.jpg",
    "time": 15,
    "category": "Breakfast",
    "description": "A quick omelet.",
    "ingredients": ["Eggs", "Baby spinach", "Feta cheese"],
    "steps": ["Whisk eggs.", "Cook gently."]
  }
]
```

Statuses: `200` and `500` for unexpected database or stored-data failures.

### `GET /api/recipes/:id`

Returns `200` and one recipe in the same shape as a collection item. Ingredient names are ordered by `recipe_ingredients.position`. Recipes with no ingredients and recipes with an empty steps array are returned with `ingredients: []` and/or `steps: []`.

Statuses: `200`, `400` for an empty or overlong ID, `404 NOT_FOUND` when the recipe is absent, and `500` for database failures, malformed steps, or unresolved ingredient relationships. Stored-data failures use the generic error envelope; no partially assembled recipe is returned.

## Implemented: Gemini recipe suggestions and substitutions

AI calls are stateless `POST` requests to the server. The API uses Gemini's Interactions endpoint with JSON-schema output and `store: false`; the API key remains in server environment configuration. The API also applies an in-memory limit of 8 AI requests per source IP per minute. Recipe and inventory names are treated as untrusted data, and the server validates the returned structure and filters obvious dietary/allergen conflicts. Generated food suggestions are not a guarantee of allergy safety; users must check package labels.

### `POST /api/recipes/ai/suggestions`

Request:

```json
{
  "inventory": [
    { "name": "Spinach", "quantity": 1, "unit": "bag", "expiryDate": "2026-12-10" }
  ],
  "preferences": { "diets": ["vegetarian"], "allergies": ["peanuts"] },
  "priority": "expiring_first",
  "context": "quick dinner"
}
```

`inventory` accepts up to 60 objects with `name` (1–120 characters), optional non-negative numeric `quantity`, optional `unit`, and optional `expiryDate` (`YYYY-MM-DD` or `null`). `preferences.diets` and `preferences.allergies` use the IDs available in `client/scripts/dietary.js`. `priority` is `expiring_first` or `none`; `context` is up to 120 characters.

Returns `200` with `{ "recipes": [...] }`. Each recipe includes `title`, `description`, `category`, `timeMinutes`, `ingredients`, `usesInventory`, `missingIngredients`, `steps`, and `substitutions` (`ingredient`, `replacement`, `reason`). Requests return `400 VALIDATION_ERROR` for invalid input, `429 AI_RATE_LIMITED` when the local request limit is reached, `503 AI_NOT_CONFIGURED` when `GEMINI_API_KEY` is missing, `503 AI_UNAVAILABLE` when Gemini cannot be reached, or a safe provider error when Gemini rejects/limits the request.

### `POST /api/recipes/ai/substitutions`

Request:

```json
{
  "recipe": { "name": "Spinach & feta omelet", "ingredients": ["Eggs", "Spinach", "Feta cheese"] },
  "inventory": [{ "name": "Spinach", "quantity": 1, "unit": "bag" }],
  "preferences": { "diets": [], "allergies": ["dairy"] }
}
```

Returns `200` with `{ "substitutions": [{ "ingredient", "replacement", "reason" }] }`. Unsafe suggestions are filtered against the submitted restrictions. There is no recipe persistence or schema migration for generated results.

### Gemini server configuration

Set `GEMINI_API_KEY` in the server's private `.env`. `GEMINI_MODEL` is optional and defaults to `gemini-3.8-flash`. Never set either value in browser configuration or commit a real key. The frontend sends the current pantry contents and selected dietary preferences in each request. Gemini's free tier may use submitted content to improve Google's products; users should use sample pantry data for a presentation if they do not want to share real inventory.

## Frontend compatibility notes

- `client/data/inventory.json` and `client/data/recipes.json` use the same public field names as the API. Inventory database numeric decimals are mapped to JSON numbers, and recipe `time_minutes` maps to `time`.
- Inventory API GET returns a bare array. Inventory POST requires the fields supplied by the current add form. The current inventory service has GET and POST only; frontend update/delete behavior is not wired to these routes.
- The frontend services are under `client/scripts/services/` and use the shared `api.js` client. Mock mode is the default; browser configuration is described in `client/docs/frontend-api.md`.
- The recipe UI loads the collection through `recipesService.js` and uses `/api/recipes` in API mode. The collection response contains the ingredients and steps used by the existing detail dialog, so it does not need an additional per-recipe request. `getRecipeById()` remains available for callers that need `/api/recipes/:id`.
- Recipe mock mode loads the populated `client/data/recipes.json` file. The zero-byte files under `client/mock-data/` are unused placeholders. Recipe creation remains unsupported by the API; `addItem()` is retained for mock compatibility and reports an explicit error in API mode.
- The inventory screen uses `getInventory()`, `addItem()`, `updateItem()`, and `deleteItem()` from `client/scripts/services/inventoryService.js`. API calls use the implemented inventory routes. The UI-only `category`, `storage`, and `expiryDate` fields are retained in browser metadata because the server contract does not include them.

## Existing operational endpoint

### `GET /api/health`

This pre-existing database health check is not a feature API response. It returns `200` with `{ "status": "healthy", "database": "connected", "application": "CookItUp" }`, or `503` with `{ "status": "unhealthy", "database": "disconnected" }`. Its operational response intentionally differs from feature API error envelopes.

## Planned, not implemented

The following ideas are not working API endpoints and must not be treated as available:

- Barcode or receipt scanning.
- Dietary preference GET/PUT routes.
- Recipe creation, update, or deletion.
- Inventory-to-recipe matching.
