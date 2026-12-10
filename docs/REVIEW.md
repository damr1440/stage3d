# Stage3D shared Gemini review and replacement

Review date: **December 10, 2026, Pacific time**. This is a proposed implementation with executed local mocked tests. It is not a deployment report.

## 1. Outcome and scope

The proposal replaces isolate-local counters with a persistent, atomic admission ledger, narrows the accepted Gemini request shape, bounds request/response resources, and keeps secrets and raw provider errors out of URLs and browser responses. It also supplies the small browser integration changes needed for informed remote-processing consent and graceful fallback during quota exhaustion or service failures.

The review is pinned to [`2a8817f08b5063d354201f45f662a0f1683866cc`](https://github.com/damr1440/stage3d/commit/2a8817f08b5063d354201f45f662a0f1683866cc). The starting repository contains `index.html`, `gemini-proxy-worker.js` and a minimal README, with no existing package/test harness. The baseline source is available in the [Worker](https://github.com/damr1440/stage3d/blob/2a8817f08b5063d354201f45f662a0f1683866cc/gemini-proxy-worker.js) and [studio](https://github.com/damr1440/stage3d/blob/2a8817f08b5063d354201f45f662a0f1683866cc/index.html).

Only a separate local checkout was edited. No remote branch, issue, comment, pull request, secret, deployment or account setting was created or changed. No real Gemini request was made. Repository reads and official documentation research were performed. The local checkout's push URL was additionally disabled to reduce accidental-write risk.

### Relevant recent integration changes

| Commit | Change reviewed | Why it matters |
| --- | --- | --- |
| [`c538844`](https://github.com/damr1440/stage3d/commit/c5388447810ba9defa96002a92364e2648da1b36) | Multimodal Gemini studio | Establishes camera and room-image transmission and JSON-result workflows. |
| [`9bdb6ee`](https://github.com/damr1440/stage3d/commit/9bdb6ee4a6dd7237bfb2f07c83c085f7d7ab1597) | Guided room wizard, render polish and voice co-pilot | Adds more entry points that must share one safe transport and fallback policy. |
| [`2dc3450`](https://github.com/damr1440/stage3d/commit/2dc3450679485cc159de0763b8ea6770e8949de1) | Setup flow and optional Worker | Introduces the proxy, saved personal keys and endpoint setup. |
| [`f1b40ae`](https://github.com/damr1440/stage3d/commit/f1b40ae9fcfd055884634d61f1f767161c9d61ac) | Model changes and 404/503 fallback | Client retries can repeat a shared-service outage rather than solve it. |
| [`639a712`](https://github.com/damr1440/stage3d/commit/639a71242f4db499b1b61e2aef2b87944a0ed2dd) | Shared proxy enabled automatically | Public traffic can consume one shared provider allowance without a personal key. |
| [`2a8817f`](https://github.com/damr1440/stage3d/commit/2a8817f08b5063d354201f45f662a0f1683866cc) | Unified five-step co-pilot, iterative match and SVG art | Sequential multi-call workflows, text-to-SVG output and repeated live assistance make graceful limits particularly important. |

The adjacent webcam-fix commit was also read for compatibility context. Commit messages are descriptions of intended changes, not proof of provider availability or successful production behavior.

## 2. Findings in the original code

| Priority | Finding and evidence | Consequence | Proposed treatment |
| --- | --- | --- | --- |
| High | `buckets` is a module-level Map with 20 requests/minute per isolate. It has no shared day/month cap or expiry cleanup for old addresses. | Restarting or reaching another isolate restores allowance; multiple callers can consume shared quota. | One durable global ledger, atomic network/global windows, admission limits and bounded cleanup. |
| High | `if (origin && !ALLOWED_ORIGINS.has(origin))` permits absent Origin. Even an exact allowed Origin can be copied by a nonbrowser client. | Origin checks cannot authorize paid usage. | Require an exact origin as a browser boundary, and independently enforce global budget controls. Do not claim authentication. |
| High | `contents` and arbitrary `generationConfig` pass through; body reading, candidate count and output have no application caps. | An admitted request can be much more expensive or resource-heavy than an ordinary studio action. | Strict schema, byte/image limits, one fixed shared model, output cap and server-owned thinking configuration. |
| High | The shared proxy is configured by default, camera/image workflows can send data remotely, and `#gemini_proxy=` can silently persist an arbitrary HTTP(S) endpoint. | A setup link can change where private studio material goes; users lack a clear remote-processing boundary. | Local default, explicit per-tab consent, destination display, HTTPS-only settings, no fragment import. |
| Medium | Personal keys persist in localStorage and direct/provider URLs use `?key=...`. | Keys survive sessions and can appear in URL-oriented diagnostics. | Remove old stored keys; hold new keys in memory; use `x-goog-api-key` only for Google. |
| Medium | Provider error bodies are reflected; no provider timeout; browser timeout is cleared before body parsing. | Sensitive error details can leak, and a stalled body can hold work indefinitely. | Safe errors, bounded decoded response reads and full-lifecycle deadlines. |
| Medium | Shared 404/503 can trigger a model retry, and seven-second live assistance lacks quota cooldown. | Failures can waste more requests and repeatedly interrupt the studio. | One provider attempt per admission, no automatic model retry, persistent server caps and client Retry-After handling. |
| Medium | Iterative local fallback fabricates 81/88/95-style similarity percentages. | Users can mistake a heuristic for measured or verified visual similarity. | Local passes report unmeasured similarity; AI-reported percentages are explicitly estimates. |

Three runnable baseline tests reproduce the absent-Origin success, the counter reset across module isolates, and forwarding of `maxOutputTokens: 65536` / `candidateCount: 8` together with a key in the provider URL. All reproduction uses a dummy key and mocked fetch; it does not probe the public Worker.

## 3. Persistent quota architecture

The outer Worker performs cheap route/origin/method/header checks, receives a size-bounded body, validates the actual studio format, and derives a daily HMAC network pseudonym. It then asks the one `GeminiQuota` Durable Object for admission. Only after that transaction succeeds can it call Google.

The Durable Object uses the asynchronous key/value API on the **SQLite storage backend**, selected by `new_sqlite_classes`. This is not Workers KV. Cloudflare documents Durable Object storage as strongly consistent and transactional; the SQLite backend also supports these KV operations. [Storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

One transaction checks all applicable windows and concurrency constraints, increments admitted-request and weighted-unit counters, persists the principal's counters, and records a short lease. A single global key holds aggregate windows and active leases; dated `ip:` keys hold network counters. No request content enters the object.

Keeping every relevant counter in one object avoids a race between separate network and global objects. The fixed object name is `stage3d-shared-quota-v1`. The namespace and name must remain stable through future updates. The design is deliberately appropriate for a modest shared studio pool, not a high-throughput general-purpose AI service.

### Default policy

| Limit | Default | Reset/release |
| --- | ---: | --- |
| Network minute | 8 admissions | UTC minute boundary |
| Network day | 80 admissions | 00:00 UTC |
| Global minute | 40 admissions | UTC minute boundary |
| Global day | 500 admissions | 00:00 UTC |
| Global month | 5,000 admissions | First day of next UTC month |
| Global weighted units/day | 2,000,000 | 00:00 UTC |
| Global weighted units/month | 20,000,000 | First day of next UTC month |
| Global in flight | 4 | Completion or 60-second lease expiry |
| Network in flight | 1 | Completion or 60-second lease expiry |

These are configurable starting values, not estimates of current Stage3D demand. Fixed minute windows permit boundary bursts; daily/monthly limits and concurrency still apply. This is not a sliding-window rate limiter. The client waits at least 60 seconds for quota responses and preserves a longer returned daily/monthly Retry-After.

Weighted units equal UTF-8 text bytes plus 4,096 per image plus the requested output allowance. They intentionally penalize larger requests without adding a second `countTokens` request. They **do not represent exact provider token usage, input-token upper bounds, or a hard invoice cap**.

Admitted attempts and units are never refunded. A provider error, lost response, timeout or Worker failure may still have incurred provider work. Concurrency release removes only the lease. If reservation persistence fails, generation is blocked. If a reservation response is lost, the ledger may conservatively consume allowance without a generation; it cannot authorize a generation before confirmed admission. If release fails, its lease expires.

Network identity uses the Cloudflare-supplied `CF-Connecting-IP`, not `X-Forwarded-For`. IPv4 addresses normalize directly; IPv6 addresses normalize to `/64` to reduce trivial address rotation. A secret HMAC includes the UTC day. Raw addresses never enter storage or quota messages. NAT users can share allowance and mobile users can change networks; this is fairness control, not identity authentication. Cloudflare's same-zone subrequest rules must be understood if another Worker is placed in front. [Header behavior](https://developers.cloudflare.com/fundamentals/reference/http-headers/).

## 4. Validation and provider boundary

The accepted shape follows the existing studio: one user content, text instructions and up to two JPEG or PNG images. Both existing `inline_data` / `mime_type` and canonical `inlineData` / `mimeType` are accepted and rebuilt into canonical upstream fields. All other fields are rejected. System prompts, tools, remote file URLs, cached content, audio/video uploads, safety overrides and arbitrary generation options are unavailable through this endpoint.

Actual streamed request bytes are capped at 1,536 KiB, total text at 32 KiB, each decoded image at 512 KiB, and dimensions at 1,024 pixels on each axis. The server checks base64, media signatures and dimensions. It is not a full image decoder or server-side metadata scrubber. Ordinary studio frames are already rasterized into a new JPEG; arbitrary callers must not assume the server removes EXIF data.

Shared requests use the reviewed `gemini-3.5-flash-lite` model, minimal thinking and at most 4,096 requested output tokens. Existing UI labels are compatibility inputs, not authority to select a more expensive model. The response exposes the effective model in `X-Stage3D-Model`. The personal-key flow retains a selectable model and goes directly to Google.

The current official model and migration pages document this model and minimal thinking. They also describe deprecated generation options and unsupported multi-candidate behavior in newer models. The proxy therefore validates the legacy temperature field but omits it upstream, accepts only a candidate count of one if present, and omits that field as well. [Model](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite), [migration guide](https://aistudio.google.com/docs/whats-new-gemini-3.6).

The shared API key is sent only as an `x-goog-api-key` header to a fixed Google URL. Redirects are refused, cookies are omitted, and no request-derived host or path is fetched. No automatic retry or more expensive model fallback is implemented.

The provider deadline includes connection and body consumption. Decoded output is capped at 256 KiB. A valid response retains only usable text in the existing `candidates[0].content.parts` format. Non-STOP finishes, empty/blocked output and nontext results produce a controlled fallback. Hidden thought parts and provider diagnostic metadata are removed. The browser parses JSON objects before existing scene workflows consume them.

Independent review caught a real compatibility bug during development: compressed wire Content-Length can differ from decoded bytes. The fix ignores compressed length as an identity-byte assertion but still caps actual decoded bytes. An HTTP mock independently reproduced a 133-byte gzip response decoded to 1,154 bytes; it failed before correction and succeeded after. Two regression cases preserve both compatibility and the decoded-byte cap.

## 5. Studio privacy and fallback behavior

The proposed studio opens with local tools ready and remote processing disabled. One explicit checkbox allows prompts and selected camera, room or rendered images to be sent for the current tab and destination. The destination host is displayed. Changing either key or proxy revokes consent and aborts the active client request; content already transmitted cannot be recalled.

Keys stay in tab memory. Old persisted keys and legacy setup endpoints are removed. Fragment parameters cannot install a key or redirect uploads. Custom proxies require an explicit Settings action, HTTPS and a URL without credentials, query or fragment. A custom operator still receives content; HTTPS is transport protection, not a trust endorsement.

The transport has one pending remote request, a bounded response reader, no retry chain, and per-endpoint cooldown. A blocked extra request uses the existing local fallback instead of queueing private image frames. Quota failures preserve Retry-After even when an error body stalls. Consent revocation and destination changes use revision guards so late responses cannot be applied after a change.

The existing local paths are retained for camera calibration, room construction, iterative refinement, curated wall art, natural-language direction, render polish, object restyling and light matching. The VM suite exercises the actual extracted methods, including both local behavior and representative positive remote adjustments. Remote unavailability does not erase projects or replace the renderer. A missing optional transport script leaves local operation available.

Portrait frames required a compatibility fix: a 1080 × 1920 capture previously scaled to roughly 640 × 1138. The outgoing-image helper now bounds both dimensions; the verified portrait result is 576 × 1024. Existing scene capture and aspect ratio are retained.

Google's unpaid-service terms allow submitted content to be used for product improvement and human review. Paid Gemini API processing requires an active billing project; its terms exclude product-improvement use but retain some abuse-prevention/legal processing. Accordingly, the UI does not promise that provider content is never retained. For real camera/person images, use of a correctly configured paid project is the privacy-oriented recommendation; local processing remains available. [Google terms](https://aistudio.google.com/docs/terms).

The proxy's durable ledger stores only aggregate counters, dated HMAC network identifiers and short leases. Alarms delete network records older than the current and previous UTC day, in batches of 128. This is roughly two days of application-level retention, subject to alarm execution delay. Cloudflare SQLite PITR can restore data from the preceding 30 days; deletion from the working database is not proof of backup erasure. The proposed Worker observability setting is disabled, but Cloudflare account, edge and Google retention policies still apply. [Storage/PITR](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [Worker logging](https://developers.cloudflare.com/workers/observability/logs/workers-logs/).

## 6. Affordability and remaining abuse exposure

SQLite-backed Durable Objects are currently available on Cloudflare Workers Free. The documented DO free allocations include 100,000 requests/day, 100,000 SQL rows written/day and 5 million rows read/day. Free-limit exhaustion causes operations to fail. Workers Paid starts at $5/month per account, with included allowances and usage charges beyond them. [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

A successful inference normally makes two short DO calls, reserve and release. At the configured maximum 500 admissions/day that is around 1,000 such calls plus alarms, excluding denied traffic. Keeping Google fetches outside the object avoids making its active duration track the provider's full latency. This is an architecture estimate, not a measured Cloudflare billing benchmark; byte validation and HMAC work also consume Worker CPU and need runtime measurement at maximum payload sizes.

The currently documented standard Gemini 3.5 Flash-Lite rates are $0.30 per million input tokens and $2.50 per million output tokens, including thinking. An illustrative 1,000 generations averaging 4,000 billed input tokens and 2,000 billed output/thinking tokens cost about **$6.20 for inference**. Five thousand at those averages would cost about $31.00; actual weighted limits may admit fewer. These are assumed-usage calculations, not a promise that the default quotas cap an invoice at those amounts. [Gemini pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite).

A public caller can forge Origin and can intentionally consume the shared allowance. Persistent caps bound admitted generations, but cannot ensure fair availability for every visitor. Rejected traffic can still consume Worker/DO resources. Free Cloudflare limits give a spending/availability tradeoff; a paid plan needs its own budget monitoring. Authenticated accounts or a challenge can improve abuse resistance later, but this patch does not add an identity provider or claim to eliminate bots.

Provider/project spend controls are secondary safeguards, not atomic application quotas. They were researched but not configured. Current provider limits can have delayed enforcement, exclusions or overage behavior; inspect actual account settings before any future rollout. [Gemini billing](https://aistudio.google.com/docs/billing), [Cloudflare spend management](https://developers.cloudflare.com/billing/manage/spend-management/).

## 7. Verification, limits and future staging

See `TEST-RESULTS.md`, the raw TAP output and `verification.json` for exact executed totals. The tests use no real credentials and no real provider calls. They exercise original-defect reproduction, malformed requests, concurrency and restart persistence, UTC resets, retention, storage failures, ambiguous provider outcomes, response/body deadlines, privacy checks, client consent and real studio fallback methods.

The storage double models cloned persistent values, serialized atomic transactions, rollback and alarms. It does not prove Cloudflare's output gates, true crash durability, runtime execution limits or production scheduling. The full studio script is syntax-checked, but its rendering is mocked in VM tests. A visual browser smoke test could not run: the bundled Playwright browser was absent, the installed Chromium launcher had no executable, and downloading the browser was denied with HTTP 403. No visual, physical-webcam, mobile, or export-regression success is claimed.

Other deliberate limits remain:

- No account entitlement, API-key validity, free-tier eligibility, model quality or real provider output-token enforcement was tested.
- Aborting a client or Worker request cannot prove that already accepted provider work stopped or was not billed.
- Generated SVG handling and semantic validation of all model-created scene actions are separate existing attack surfaces. The transport rejects unsupported provider envelopes, but this is not a complete schema/security audit of every downstream action or SVG construct.
- The one global ledger can become a throughput bottleneck and a denial-of-service target. It is appropriate for this small shared allowance, not an unlimited service.
- Account-level logs, backup retention and provider terms are outside code-only guarantees.
- The 4,096-token output cap can truncate unusually large room plans or SVG art, in which case the studio falls back. Visual quality parity is not established by mocked tests.

Before any separately authorized deployment, use an isolated staging namespace/project to verify real atomic admission under parallel requests; restart persistence; exact-origin CORS; failed-storage refusal; alarm cleanup; large/portrait input processing within CPU limits; full response deadlines; provider model/config availability; and the studio's webcam, reconstruction, SVG, editing, playback and export workflows in an actual browser. Confirm usage against Google billing and tune limits to observed demand. Preserve the ledger name/namespace, use secret bindings, and keep any rollback from silently creating a fresh budget.

This proposal is concrete and reviewable now. The remaining items are clearly distinguished environment and production checks; no live change is necessary to inspect the code or rerun its mocked regressions.
