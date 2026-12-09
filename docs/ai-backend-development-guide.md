# AI in CookItUp Backend Development

This guide explains two separate uses of AI in CookItUp:

1. **AI-assisted development:** a coding assistant helped plan and draft the Gemini integration, backend route, validation, frontend connection, documentation, and review points.
2. **AI at runtime:** the CookItUp server sends a user's current pantry, recipe, and selected dietary preferences to Google's Gemini API to generate recipe ideas or ingredient substitutions.

The coding assistant does not run inside the CookItUp application. Gemini is the runtime provider for the recipe features.

## How AI helped build the backend

The implementation used an AI coding assistant to accelerate routine development work: map the feature onto the existing Express and frontend service structure; draft the API contract, prompt instructions, and structured response schemas; and prepare the route, input validation, provider service, UI controls, and setup notes. The design goal was to keep the integration small, fit the current application, and avoid a new database migration or browser-side provider secret.

Generated code and suggestions still need engineering review. For this feature, the implementation was shaped to keep Gemini calls on the server, bound and validate request fields, request structured JSON, validate model output before returning it, set a timeout, and return safe provider errors. AI output is not trusted as executable code or as a guarantee of food safety. A person should review the implementation and generated suggestions, especially for allergies.

## Runtime architecture

```text
Recipe page in the browser
  -> existing recipesService.js and shared API client
  -> Express POST /api/recipes/ai/suggestions or /substitutions
  -> request validation and per-process rate limit
  -> geminiRecipeService.js sends a structured request to Gemini
  -> output is parsed, checked, and returned to the page
```

The browser submits the pantry and selected preferences with each request. The backend makes the external Gemini request using `GEMINI_API_KEY`; the key is never sent to the browser. The AI endpoints are stateless: generated content is returned to the caller and is not saved to MySQL. They work through the configured backend API URL in either frontend mock-data mode or API mode, although the Express server and Gemini key must be available in both cases.

## Step-by-step Gemini setup

1. **Create a Gemini API key.** Sign in to Google AI Studio and create an API key for Gemini. Keep it private. Review Google's current [Gemini API pricing and free-tier terms](https://ai.google.dev/gemini-api/docs/pricing) before sending real pantry information. Free-tier content may be used to improve Google's products.
2. **Prepare the server environment file.** From the repository root, copy `.env.example` to `.env` if `.env` does not already exist. Do not overwrite an existing `.env` because it may hold database settings.
3. **Set the provider key on the server.** Add or update these entries in the root `.env`:

   ```dotenv
   GEMINI_API_KEY=your_private_key_here
   GEMINI_MODEL=gemini-3.8-flash
   ```

   `GEMINI_MODEL` is optional; the server uses `gemini-3.8-flash` by default. Never place the key in `client/`, HTML, browser storage, frontend configuration, or a committed file.

4. **Start or restart the Express server** so it loads the new environment value. The project root provides `npm run server`; the server's direct start command is `npm --prefix Server start`.
5. **Point the frontend at that server.** The default API base URL is `http://localhost:3000`. If the backend runs elsewhere, set `cookitup-api-base-url` in the browser as described in [frontend API setup](../client/docs/frontend-api.md) (path relative to repository root: `client/docs/frontend-api.md`).
6. **Open the recipe page and request an idea or substitution.** The recipe page has a Gemini recipe ideas panel and a substitutions section in the recipe detail dialog. Use sample pantry data for a presentation if you do not want personal inventory information sent to Google.

If the key is missing, the API responds with `503 AI_NOT_CONFIGURED`. Provider connectivity, provider limits, and malformed provider responses return safe errors for the frontend to display. The server also applies a small in-memory per-IP rate limit.

## What happens during a request

### Recipe suggestions

The browser posts to `POST /api/recipes/ai/suggestions` with pantry items (`name`, `quantity`, `unit`, and optional expiry date), dietary preferences, a cooking context, and whether to prioritize expiring food. The Express validator accepts only known fields and bounded values. The service builds an instruction that treats pantry values as untrusted data, asks Gemini for up to three practical recipe ideas, and requests JSON matching a schema. The server parses the response, validates required fields and lengths, and filters obvious conflicts with selected diets and allergens before returning `{ "recipes": [...] }`.

### Ingredient substitutions

The browser posts to `POST /api/recipes/ai/substitutions` with the selected recipe name and ingredients, current pantry, and preferences. The server validates the request, asks Gemini for up to four alternatives with short culinary reasons, validates the returned structure, and filters obvious conflicts before returning `{ "substitutions": [...] }`.

The Interactions API request opts out of stored interaction records with `store: false`, uses structured JSON output, and has a 25-second timeout. See Google's [Interactions API](https://ai.google.dev/gemini-api/docs/interactions) and [structured output documentation](https://ai.google.dev/gemini-api/docs/structured-output) for the provider concepts.

## Safety, privacy, and limitations

- The selected pantry and preference data are sent to Google's Gemini API for generation. Avoid sending data that should remain private; use sample data for demos.
- `store: false` requests that Gemini not store the interaction as a saved interaction. It does not change free-tier data-use terms; check Google's current terms and pricing page.
- Server-side filtering catches some obvious text conflicts, but ingredient names and model responses are not a reliable allergen detector. Always read ingredient labels and verify safety yourself.
- Generated recipes and substitutions can be inaccurate, impractical, or incomplete. Treat them as suggestions that need human judgment.
- The request limit is in memory for each server process. It is a basic abuse guard, not a shared limit across multiple server instances.
- No AI response is written to the database, and this feature does not require a schema migration.

## Key implementation files

- `Server/routes/recipeAiRoutes.js` — Express endpoints and request rate limit.
- `Server/validation/recipeAiValidation.js` — request shape, field, and size validation.
- `Server/services/geminiRecipeService.js` — Gemini request, structured response parsing, and output checks.
- `Server/app.js` — mounts the AI routes under `/api/recipes/ai`.
- `client/scripts/services/recipesService.js` — frontend calls through the shared API client.
- `client/scripts/app.js` and `client/index.html` — recipe ideas and substitution controls.
- `.env.example` — names of the server-side Gemini configuration variables (contains no real key).

## Short interview explanation

“We integrated Gemini behind our Express API so the browser never sees the provider key. The frontend submits pantry items and dietary preferences to two stateless endpoints. The server validates and bounds the request, sends Gemini a prompt with a JSON response schema, validates and filters the result, then returns it to the UI. We don’t save generated output. AI-assisted coding helped draft and connect the pieces, while the integration was reviewed against the existing architecture. The key limitation is that generated suggestions and text-based allergy filtering cannot guarantee food safety.”
