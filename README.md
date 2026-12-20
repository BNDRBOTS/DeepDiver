# DeepDiver

DeepDiver turns a question into a structured research report. You type a topic, it plans an outline, writes the sections, adds a reference list, and (optionally) checks the report's main claims against live sources so you can see what held up.

It runs as one Node.js process with an embedded database, so a fresh checkout works with no external services. Add an OpenAI key for real model-written reports, and Stripe keys if you want to charge for access.

## What it does

- **Research reports** — an outline, executive summary, introduction, 4–8 main sections with subsections, a conclusion, and references.
- **Fact checking** — pulls the report's factual claims, looks for matching sources, and reports which claims were corroborated and which were not.
- **Page scraper API** — fetch a page (static HTTP or a real headless browser when Chromium is available), run transforms on it (filter, extract, replace, split, join, map), generate pseudocode for those transforms, and render the result.
- **Payments** — optional one-time Stripe Checkout. When Stripe keys are absent, everything is free and the UI says so.

## Requirements

- Node.js 20 or newer (tested on Node 22 and 24)
- npm 10 or newer
- Optional: a Chromium or Chrome binary for browser-rendered scraping. Without one, the scraper uses plain HTTP requests.

## Quick start

```bash
git clone <your-fork-url> deepdiver
cd deepdiver
npm install
npm run dev
```

Open http://localhost:5000. With no configuration at all it starts in **sample mode**: reports are generated from a built-in deterministic template and are labelled "Sample mode" in the UI. Everything else — scraping, auth, the database, the API — is real.

## Configuration

Copy `.env.example` to `.env` and fill in what you need. Every variable is optional.

| Variable | What it does |
| --- | --- |
| `PORT` | Port to listen on. Default `5000`. |
| `NODE_ENV` | `development` or `production`. |
| `APP_URL` | Public origin, e.g. `https://deepdiver.example.com`. Used for canonical links, Open Graph URLs, Stripe redirects and the CSRF origin check. Set this in production. |
| `AI_MODE` | `live` or `sample`. `live` requires `OPENAI_API_KEY` (boot fails without it). `sample` produces deterministic local reports flagged `sample: true`. If unset, a key selects `live` and no key selects `sample`. There is no silent fallback in either direction. |
| `OPENAI_API_KEY` | Enables live report writing when `AI_MODE` is `live` or unset. |
| `OPENAI_MODEL` | Model name. Default `gpt-4o`. |
| `STRIPE_SECRET_KEY` | Enables the paywall and Stripe Checkout. Without it, access is open. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the Stripe webhook endpoint (`/api/webhook/stripe`). Required when Stripe is enabled. |
| `SESSION_SECRET` | Secret used to sign session cookies. Must be at least 32 characters. Required in production; in development one is generated and saved to `data/.session-secret`. |
| `DATABASE_URL` | Postgres connection string. Leave unset to use the embedded PGlite database stored under `data/pglite`. |
| `CHROMIUM_PATH` | Path to a Chromium/Chrome binary for browser-rendered scraping. Auto-detected if unset. |
| `SCRAPER_ALLOW_PRIVATE_HOSTS` | `true` lets the scraper reach private IP ranges. For local development and tests only — the default blocks them to prevent SSRF. |

Generate a session secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Running in production

```bash
npm run build
NODE_ENV=production \
APP_URL=https://your-domain.example \
SESSION_SECRET=<your 64-character hex secret> \
npm start
```

`npm run build` compiles the client into `dist/public` and bundles the server into `dist/index.js`. `npm start` serves both from one port. Put a TLS-terminating proxy in front of it; the app trusts one proxy hop for client IPs.

### Stripe setup

1. Create a one-time product or just set `STRIPE_SECRET_KEY`; the price is created inline (`$19.99` USD, defined in `server/config.ts`).
2. Point a webhook at `https://your-domain.example/api/webhook/stripe` with the `checkout.session.completed`, `checkout.session.expired` and `checkout.session.async_payment_failed` events.
3. Put the signing secret in `STRIPE_WEBHOOK_SECRET`.

The success page also verifies the checkout session directly with Stripe, so access is granted even if the webhook is delayed. Both paths are idempotent.

### Postgres instead of the embedded database

Set `DATABASE_URL` and the app uses it. The schema and integrity triggers are applied on boot. `npm run db:push` is available if you prefer drizzle-kit.

## How the pieces fit

```
client/            React 18 + Vite + Tailwind. Pages: home/research, checkout, success, cancel, 404.
server/
  index.ts         Entry point: boots services, serves the API, attaches Vite in dev.
  app.ts           Express app: security headers, CSP, body limits, static client.
  routes.ts        Every /api endpoint: auth, access control, ownership checks, idempotency.
  auth.ts          HMAC-signed session cookie and CSRF double-submit check.
  payments.ts      Stripe Checkout creation, session verification, webhook handling.
  db.ts            PGlite (default) or Postgres behind one Drizzle interface.
  migrations.ts    Table definitions and Postgres triggers that enforce the rules.
  storage.ts       All database reads and writes.
  services.ts      Wires config, database, engine, scraper and payments together.
  research/        Supporting research modules (legacy module names preserved):
    factVerifier.ts     Claim extraction, Wikipedia search, page fetch, overlap scoring.
    autoSummarizer.ts   Deterministic text/JSON summarizer (report and scraper previews).
    taskLogger.ts       In-memory task tree and counters for diagnostics.
    openai.ts           Legacy single-call report helper (used by the compatibility layer).
  utils/
    researchEngine.ts   The staged report workflow: outline → intro → sections → conclusion → references → verification.
    modelClient.ts      OpenAI client plus the deterministic sample-mode writer; the only place live/sample is chosen.
    errors.ts           HTTP error taxonomy (HttpError, ReportGenerationError, helpers).
    idempotency.ts      Idempotency-Key middleware over the idempotency_keys table.
    urlGuard.ts         SSRF protection: blocks private ranges, credentialed URLs, non-HTTP protocols.
    scraper/            HTTP + headless-browser scraping, transforms, pseudocode, rendering.
    factVerifier.ts, autoSummarizer.ts, taskLogger.ts, openai.ts
                        Re-exports of server/research/* under the legacy import paths.
shared/            Types and validation schemas used by both client and server.
legacy/DeepDiverTool/
                   Sanitized extraction of the original DeepDiverTool archive, kept for
                   parity reference (see "Legacy archive" below). Not part of the build.
tests/             Vitest suites: API security, authorization, idempotency, state machine, engine,
                   scraper/SSRF, legacy parity, secret scanner, browser E2E.
```

### Integrity rules are enforced in the database

The application code checks these too, but the guarantees live in Postgres triggers (`server/migrations.ts`) so they hold even if a code path forgets:

- A research session that reaches `completed`, `failed` or `cancelled` cannot be changed or deleted.
- A session can only reach `completed` after entering `in_progress`; progress must stay between 0 and 100; `id` and `topic` and `word_count` and `created_at` never change after insert.
- Reports are append-only: no updates, no deletes.
- Payments only move `pending → completed | failed`. A completed payment cannot be deleted. Amount, currency, session id and user are immutable.
- A user's email never changes.

### API overview

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | Database status, model mode, payment mode. |
| GET | `/api/config` | Public configuration (price, limits, AI mode). |
| GET | `/api/purchase-status` | Whether the current session has access. |
| POST | `/api/logout` | Clears the session cookie. |
| POST | `/api/checkout` | `{ email }` → Stripe Checkout URL. |
| GET | `/api/checkout/verify?session_id=…` | Confirms a checkout session and grants access. |
| POST | `/api/webhook/stripe` | Stripe webhook (raw body, signature verified). |
| POST | `/api/generate` | Starts a report. Accepts `Idempotency-Key`. Returns `202 { sessionId, status }`. |
| GET | `/api/research-status/:sessionId` | Current stage and progress. |
| GET | `/api/research-report/:sessionId` | The finished report. `409` until it is ready. |
| GET | `/api/verification-status/:sessionId` | Fact-check progress and summary. |
| GET | `/api/reports` | Reports belonging to the signed-in user. |
| GET | `/api/reports/:id` | One report, owner only. |
| POST | `/api/scraper/sessions` | Creates a scraper session owned by the caller. |
| POST | `/api/scraper/scrape` | `{ sessionId, url, config? }`. |
| POST | `/api/scraper/transform` | `{ sessionId, transformations: [...] }`. |
| POST | `/api/scraper/pseudocode` | `{ sessionId, options? }`. |
| POST | `/api/scraper/render` | `{ sessionId, options }`. |
| GET | `/api/scraper/status/:sessionId` | Job counts for the session. |
| GET | `/api/scraper/results/:sessionId` | Latest results per stage. |
| POST | `/api/verify-text` | Checks the top claims in a block of text (up to 20,000 characters). |
| POST | `/api/scraper/init` | Legacy alias for `/api/scraper/sessions` (200 + `message`). |
| GET | `/api/research-report/:sessionId?summary=true` | Adds `summary` (`summaryFormat=text|json`, `summaryLength`). |
| GET | `/api/scraper/results/:sessionId?summary=true` | Adds `summary` when the session has completed. |
| POST | `/api/webhook` | Legacy webhook path; same handler and signature check as `/api/webhook/stripe`. |

Legacy compatibility endpoints (present so the original client's paths resolve, but they never loosen access):

| Method | Path | Behaviour |
| --- | --- | --- |
| GET | `/api/keys/status` | `{ configured, aiMode, paymentsEnabled }` — `configured` is `true` only when both an OpenAI key and Stripe are set in the environment. |
| POST | `/api/keys/setup` | Validates the legacy body, then returns `403 keys_managed_by_env`. Browser-supplied API keys are never stored or used. |
| POST | `/api/create-checkout-session` | Same as `/api/checkout`; missing email → `400 { "error": "Email is required" }`; `processor: "gumroad"` → `400 processor_unsupported`. |
| POST | `/api/create-gumroad-checkout` | Always `400 processor_unsupported` (the legacy placeholder granted access without payment). |
| GET | `/api/checkout/success?session_id=…` | Verifies with Stripe, binds the signed session cookie, redirects to `/`. |

Deliberately removed: `POST /api/reset-purchase`, `POST /api/dev-bypass-paywall`, `POST /api/demo-login` and the unsigned `user_id` cookie all granted or reset paid access without a payment. They return `404`/`403` and are covered by `tests/api.security.test.ts`.

State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) must send the `dd_csrf` cookie value in an `X-CSRF-Token` header. The browser client does this automatically. The one exemption is `/api/webhook` (and `/api/webhook/stripe`), which is server-to-server and authenticated by the Stripe signature instead.

Example from the command line:

```bash
# Get a CSRF cookie, then start a report
curl -s -c /tmp/dd.jar http://localhost:5000/api/config > /dev/null
CSRF=$(awk '$6=="dd_csrf"{print $7}' /tmp/dd.jar)
curl -s -b /tmp/dd.jar -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen 2>/dev/null || echo example-key-12345678)" \
  -d '{"topic":"How do solid-state batteries compare with lithium-ion for grid storage?","wordCount":800,"includeReferences":true,"enableFactVerification":false}' \
  http://localhost:5000/api/generate
```

## Security notes

- Sessions are HMAC-signed, `httpOnly`, `SameSite=Lax` cookies. The old unsigned `user_id` cookie is gone.
- CSRF is enforced with a double-submit token plus a same-origin check on `Origin`.
- Every session, report and scraper lookup is scoped to the signed-in user. Another user's identifiers return `404`, not `403`, so there is no existence oracle.
- `POST /api/generate` honours `Idempotency-Key`: the same key and body returns the original response with `Idempotent-Replayed: true`; the same key with a different body returns `409 idempotency_conflict`. Error responses release the key so you can fix the request and retry.
- The scraper and the fact verifier refuse private, loopback, link-local, CGNAT and unique-local addresses, redirect targets are re-checked, and URLs with embedded credentials are rejected. Set `SCRAPER_ALLOW_PRIVATE_HOSTS=true` only for local testing.
- Model output is rendered through `marked` and then DOMPurify with an allow-list; raw HTML is never injected. Markdown downloads are generated as plain text blobs, not HTML.
- Response headers include a strict Content Security Policy (no `unsafe-eval`, no inline scripts in production), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and HSTS in production.
- Rate limits apply to reads (240/min), writes (30/min) and report generation (5/min) in production.
- Error responses use one shape: `{ "error": string, "code": string, "details"?: string }`. Stack traces are never returned in production.

If you deployed an earlier version of this project: it stored an OpenAI API key in `data/memory-storage.json`. That file is no longer read, `data/` is git-ignored, and you should revoke and rotate that key.

After your keys are in place, run `npm run verify` to produce fresh proof: `artifacts/verify-report.txt` holds the full command output (typecheck, build, every test suite, boot smoke), `artifacts/browser-report.json` the viewport metrics, and `artifacts/screenshots/` the rendered pages at 375, 768 and 1440 px.

## Legacy archive

`DeepDiverTool.zip` is the original archive, re-packed without the leaked `data/memory-storage.json` and without its nested `.git` directory. `legacy/DeepDiverTool/` is the same 135 files extracted for diffing. Neither is part of the build, the TypeScript project or the deployed bundle; `tests/secretScanner.test.ts` scans both for credential-shaped strings and fails on any hit.

The original archive's commit remains in Git history because it was published before the key was found. Purging it requires a history rewrite on `main` followed by `git push --force origin main` (and a cache purge on the host); the rewritten working tree is ready in this branch for exactly that push. Until the old objects are gone from the remote, keep the leaked key revoked at the provider — revocation, not deletion, is what actually stops it being used.

### Legacy → current mapping

| Original module (in `legacy/DeepDiverTool/server/`) | Where it lives now | Notes |
| --- | --- | --- |
| `routes.ts` | `server/routes.ts`, `server/app.ts`, `server/auth.ts` | Same paths; added signed sessions, CSRF, ownership checks, idempotency, strict CSP. Bypass endpoints removed. |
| `storage.ts` | `server/storage.ts` | `IStorage`, `DatabaseStorage`, `storage` exported for compatibility; methods are per-container. |
| `db.ts` | `server/db.ts` | `pool` and `db` exported as lazy getters over the active handle. |
| `index.ts`, `vite.ts` | `server/index.ts`, `server/vite.ts` | Dev serves Vite over the same port; prod serves `dist/public`. |
| `utils/researchProcessor.ts` | `server/utils/researchEngine.ts` | `getResearchProcessor`, `generateEnhancedResearchReport`, `getResearchStatus`, `getFinalResearchReport`, `getFactVerificationStatus` → `ResearchEngine` (`start`, `getStatus`, `getReport`, `getVerification`, `cancel`). DB-backed `research_sessions` replaces the in-memory maps. |
| `utils/memoryManager.ts` | `research_sessions` table + `server/storage.ts` | No JSON file on disk; the plaintext dump that leaked the key is gone. |
| `utils/outputBuffer.ts` | `research_sessions.progress_json` / `report_json` | Buffered chunk streaming and checkpoint files are replaced by JSON columns. |
| `utils/taskQueue.ts` | `ResearchEngine` run loop | One in-process workflow per session; no shared task queue. |
| `utils/enhancedResearchGenerator.ts` | `ResearchEngine` + `factVerifier` | Verification runs inline as the last stage and is persisted with the report. |
| `utils/openai.ts` | `server/research/openai.ts` (+ `server/utils/openai.ts` re-export) | Legacy single-shot helper kept; the engine uses `modelClient`. |
| `utils/factVerifier.ts` | `server/research/factVerifier.ts` (+ `server/utils/factVerifier.ts` re-export) | Same exported names and session API; real SSRF-guarded fetching. |
| `utils/autoSummarizer.ts` | `server/research/autoSummarizer.ts` (+ re-export) | Same `summarize`; dropped the unused `maxDepth` option. |
| `utils/taskLogger.ts` | `server/research/taskLogger.ts` (+ re-export) | Same surface; bounded to 500 entries. |
| `utils/lemonsqueezy.ts` | — | Was never imported by the original routes. Checkout is Stripe-only. |
| `utils/scraper/index.ts` | `server/utils/scraper/index.ts` | `initSession`, `queue*Task`, `processAllTasks`, `getSessionStatus`, `getSessionProgress` kept as methods on `ScraperService`; `scrapeNow`/`transform`/`pseudocode`/`render` are the synchronous HTTP-facing calls. |
| `utils/scraper/webScraper.ts` | `server/utils/scraper/webScraper.ts` | `scrape` uses `puppeteer-core` + an SSRF-guarded HTTP fallback; `headers` now applied on both paths. |
| `utils/scraper/transformer.ts` | `server/utils/scraper/transformer.ts` | Real filter/extract/replace/split/join/map over `html`, `text`, `title`, `url`, `metadata`, `extractions` and dot paths (was a stub returning "Filtered content from …"). |
| `utils/scraper/pseudocodeGenerator.ts` | `server/utils/scraper/pseudocodeGenerator.ts` | Deterministic JavaScript/Python/Java/generic output; keeps `sourceTransformation` and `DEFAULT_PSEUDOCODE_OPTIONS`. |
| `utils/scraper/types.ts` | `server/utils/scraper/types.ts` | Same shapes; default timeout 15 s (was 30 s), `renderer` and `summary` added. |
| `shared/schema.ts`, `shared/scraperSchema.ts` | same paths | Legacy tables and schemas preserved; `research_sessions`, `idempotency_keys`, `webhook_events` added. |
| `client/src/**` | `client/src/**` | Rewritten UI. The old `QueryClientProvider`, `useApiKeys`/`usePurchase`/`useResearch` hooks and the 50 Radix components are gone; markup and defaults (word count, verification level, references on) match. |

## Testing and verification

```bash
npm run check          # TypeScript, no emit
npm test               # all suites, including browser E2E when Chromium is available
npm run test:browser   # only the browser E2E suite
npm run verify         # typecheck + assets + build + all tests + production boot smoke test
```

The suites:

- `tests/api.security.test.ts` — headers, CSP, CSRF, forged cookies, removed bypass endpoints, error envelope.
- `tests/authz.test.ts` — cross-user access to sessions, reports and scraper sessions; session signing and expiry.
- `tests/idempotency.test.ts` — replay, conflict, key validation, retry after a failure.
- `tests/stateMachine.test.ts` — raw SQL attempts to break the database triggers.
- `tests/engine.test.ts` — a full report from `POST /api/generate` to a stored report, cancellation, gating.
- `tests/scraperAndSsrf.test.ts` — SSRF blocking, scraping a real local HTTP server, transforms, pseudocode, claim verification.
- `tests/legacyParity.test.ts` — legacy routes, response shapes, AI-mode resolution and the deliberate refusals above.
- `tests/secretScanner.test.ts` — scans the repo, the sanitized archive and the legacy extraction for key-shaped strings.
- `tests/browser.e2e.test.ts` — real headless Chromium against the production build at 375, 768 and 1440 px: overflow, console/CSP errors, labels, touch-target sizes, the generate-and-download flow, XSS handling, and reduced-motion. Writes screenshots and a metrics JSON to `artifacts/`.

`npm run verify` writes its full output to `artifacts/verify-report.txt`.

To run the browser suite, point `CHROMIUM_PATH` at a Chromium binary. `npm run assets` regenerates the PNG icons and Open Graph image with no external tools.

## License

MIT
