# Stage3D Gemini proxy operations

This guide covers the hardened shared Gemini Worker and its browser integration. The activation record in [`docs/ACTIVATION.md`](docs/ACTIVATION.md) distinguishes completed local verification from deployment and production checks. Consult that record for the observed activation status; source files and passing local tests alone do not establish that a version is live.

The original review narratives remain unchanged. Their statements about a local-only proposal describe the original review, not subsequent activation work.

## Components and deployment configuration

| Component | Purpose |
| --- | --- |
| `worker-entry.js` | Cloudflare entry module; exports only the default Worker handler and `GeminiQuota` class. |
| `gemini-proxy-worker.js` | Bounded Gemini proxy and persistent SQLite Durable Object quota ledger. Other exports support local verification. |
| `gemini-transport.js` | Browser consent, full-response deadlines, cooldowns, safe key handling, and local fallback. |
| `index.html` | Existing studio with the targeted Gemini integration changes; renderer and project format retained. |
| `wrangler.jsonc` | Current Worker name, entry module, compatibility flag, bindings, migration, origins, and quota limits. |
| `tests/` | Offline Node regression tests, including deliberately vulnerable historical fixtures. Never deploy the fixtures. |
| `scripts/verify-worker-runtime.mjs` | Optional offline Miniflare/workerd verification using real local SQLite Durable Objects and a mocked Gemini service. |

The deployment configuration targets the existing Worker **`stage3d-gemini`**. Its public `workers.dev` route is enabled (`workers_dev: true`), preview URLs are disabled, and Worker observability is disabled. The configuration binds `GEMINI_QUOTA` to `GeminiQuota` and declares the SQLite class in migration `gemini-quota-v1`.

Keep `worker-entry.js` as `main`. Real-runtime checks identified that exporting non-entry constants and test helpers directly from the entry module is not accepted as the intended Worker deployment surface. The wrapper preserves those implementation exports for tests while exposing only the handler and Durable Object class to Cloudflare.

Keep the **`fetch_redirect_error`** compatibility flag. The outbound request deliberately uses `redirect: 'error'` to prevent following redirects with a Google credential, and runtime verification identified the flag as required for that behavior in this configuration.

## Local regression and runtime checks

Use Node.js 22 or newer; the original mocked suite was verified with Node.js 24.22.3:

```sh
npm test
npm run check
```

The mocked suite needs no package installation, Google key, Cloudflare account, or provider request. Offline provider mocks reject accidental unmocked fetches. Studio methods run in a VM with mocked rendering and DOM dependencies; these tests are not visual browser tests.

For the additional real-runtime check, use an already installed compatible Miniflare module, normally available with Wrangler:

```sh
node scripts/verify-worker-runtime.mjs /path/to/miniflare/dist/src/index.js
```

That script creates isolated temporary local SQLite state, intercepts every outbound provider request, and removes the temporary state afterward. It checks parallel admission against a small test allowance, missing-origin rejection, and quota persistence after disposing and restarting the runtime. It does not authenticate, deploy, install packages, attach to the production ledger, or call Google. See [`docs/ACTIVATION.md`](docs/ACTIVATION.md) for completed verification results and their limits.

To inspect the studio locally:

```sh
python3 -m http.server 8765
```

Open `http://localhost:8765/`. Remote processing starts disabled, so the local studio remains usable. The default proxy URL points at the actual shared-service destination configured in the HTML. Enabling remote processing can contact that service; a local web server does not create an isolated staging backend. Production origins exclude localhost. Use a separate staging configuration when remote local-browser testing is needed.

## Current quota and resource limits

| Control | Default |
| --- | ---: |
| Per IPv4 address / IPv6 network | 8 admissions per UTC minute; 80 per UTC day |
| Shared admissions | 40 per UTC minute; 500 per UTC day; 5,000 per UTC month |
| Shared weighted quota units | 2,000,000 per UTC day; 20,000,000 per UTC month |
| Concurrent admissions | 4 globally; 1 per network pseudonym |
| Abandoned concurrency lease | 60 seconds |
| Actual request body | 1,536 KiB maximum |
| Text | 32 KiB UTF-8 total |
| Images | Up to 2 JPEG/PNG frames; 512 KiB decoded each; 1,024 pixels per axis |
| Requested output | At most 4,096 tokens |
| Actual response body | 256 KiB decoded |
| Body receive deadline | 5 seconds |
| Provider deadline | 12 seconds, including response-body reading |
| Shared model | `gemini-3.5-flash-lite` |

Units are `UTF-8 text bytes + 4,096 × image count + requested output-token allowance`. They are weighted application allowances, **not measured Google tokens or a guaranteed dollar ceiling**. Request and unit limits both apply. An admitted attempt remains charged after failure or timeout; releasing a concurrency slot never restores allowance. These limits are unchanged from the reviewed proposal.

The shared service maps accepted studio model labels to the configured budget model. The browser model selector applies only to direct requests made with a user's personal key. Validate model availability and provider pricing against the actual Google project when changing the pinned model.

## Secrets, binding, and ledger continuity

- Preserve the existing **`GEMINI_API_KEY`** secret on the Worker. Do not replace it unnecessarily or copy it into source, configuration, test output, or documentation.
- Provision **`QUOTA_HMAC_SECRET`** as a separate high-entropy Worker secret of at least 32 characters. Keep its value out of terminal transcripts and version control.
- Keep the **`GEMINI_QUOTA`** binding mandatory. Missing secrets, missing bindings, invalid configuration, or unavailable quota storage must block shared inference and leave local studio tools available.
- Keep the same Durable Object namespace and fixed object name **`stage3d-shared-quota-v1`** through routine updates and rollback. Changing either selects a fresh ledger and effectively resets shared allowances.
- Preserve the applied migration history. Do not recreate the namespace or alter a completed migration merely to clear quotas.
- HMAC-secret rotation changes network pseudonyms and can reset per-network identity. It must not reset the shared counters; treat it as a deliberate operator change.

## Staging, activation, and later updates

Staging and production activation are separate operations. For isolated remote testing, use a distinct Worker name, a distinct SQLite Durable Object namespace, exact staging origins, and preferably a separate Google project/key. Never attach a test or staging Worker to the production quota ledger. Public preview URLs do not provide a substitute for namespace isolation.

For the existing service, preserve its Google secret and ledger identity, apply the binding and migration through the reviewed deployment configuration, and record the actual deployed version and verification results in [`docs/ACTIVATION.md`](docs/ACTIVATION.md). An edit to local configuration does not change live traffic until the corresponding deployment is applied. The repo does not automatically deploy merely because local tests pass.

After an update, verify the deployed binding and configuration, exact-origin CORS, rejection of missing or disallowed origins, invalid request handling, and local browser fallback. A real Gemini smoke test, if performed, is a provider request and must be recorded separately from offline tests. Exercise webcam, portrait images, reconstruction, editing, playback, and export in a browser before claiming complete visual compatibility.

## Emergency stop and rollback

Set the deployed Worker variable **`SHARED_AI_ENABLED="false"`** and apply that configuration change to stop new shared AI requests. Record the same desired state in `wrangler.jsonc` before a later code deployment so a deployment does not accidentally re-enable the service. This switch does not require deleting the Google key, rotating the HMAC secret, or replacing the Durable Object namespace.

Already accepted provider work may continue. The switch controls the shared proxy; direct personal-key requests to Google are outside its scope. Local studio tools remain available, and a user can immediately uncheck remote processing in the studio to stop future uploads and cancel the active browser request. Content already transmitted cannot be recalled.

For rollback, use a previously verified hardened Worker version with the same quota binding, namespace, object name, and migration history. Do not fall back to the historical in-memory-limiter fixture or recreate storage to restore service. Keep the emergency switch off until the rollback has been checked.

## Privacy and operating invariants

- Keep Gemini network work outside the Durable Object; its transactions only handle accounting.
- Do not refund uncertain provider attempts or add automatic retries without a new reservation.
- Keep credentials out of query strings and keep raw addresses, prompts, frames, generated content, and raw provider errors out of application logs.
- Retain `observability.enabled: false` unless a separately reviewed, redacted metrics policy is implemented. Cloudflare account-level logging, backups, and provider retention still apply.
- Preserve tab-scoped remote opt-in. Key or destination changes revoke it. Personal keys remain only in tab memory; the old key/proxy URL-fragment import remains disabled.
- Preserve `Retry-After` cooldowns and local fallbacks during exhaustion or service failures. Local similarity is unmeasured; model-estimated percentages are not pixel measurements.

## Review history and activation evidence

These narratives are historical evidence from the December 10, 2026 review against commit `2a8817f08b5063d354201f45f662a0f1683866cc`:

- [`docs/REVIEW.md`](docs/REVIEW.md): original findings, design, cost assumptions, privacy limits, and proposed verification plan.
- [`docs/TEST-RESULTS.md`](docs/TEST-RESULTS.md): original mocked verification summary, with its original scope and limitations.
- [`docs/reviewed-commits.txt`](docs/reviewed-commits.txt): reviewed integration history.

Their original “not deployed” statements remain part of that historical record. Subsequent activation evidence is tracked in [`docs/ACTIVATION.md`](docs/ACTIVATION.md), the refreshed [`docs/test-results.tap`](docs/test-results.tap) and [`docs/verification.json`](docs/verification.json), and the local runtime records [`docs/runtime-source-results.json`](docs/runtime-source-results.json) and [`docs/runtime-bundle-results.json`](docs/runtime-bundle-results.json).

A local test pass does not prove actual Gemini response quality, billing behavior, or full visual WebGL/camera/export compatibility. Deployment and production checks must be recorded separately.
