# Stage3D Gemini activation record

**Production Worker deployed and verified on December 10, 2026.** The studio frontend rollout is recorded separately below. The Worker version and live checks in this record are observed results; the original offline review remains available as historical documentation.

## Deployed configuration

| Setting | Deployed value |
| --- | --- |
| Existing Worker | `stage3d-gemini` |
| Entry module | `worker-entry.js` |
| Entry exports | Default Worker handler and `GeminiQuota` |
| Compatibility date | `2026-12-01` |
| Required compatibility flag | `fetch_redirect_error` |
| Public `workers.dev` route | Enabled |
| Preview URLs | Disabled |
| Worker observability | Disabled |
| Quota binding | `GEMINI_QUOTA` → `GeminiQuota` |
| SQLite class migration | `gemini-quota-v1` |
| Stable quota object name | `stage3d-shared-quota-v1` |
| Existing Google secret | `GEMINI_API_KEY` preserved; secret listing verified after deployment |
| Additional secret | High-entropy `QUOTA_HMAC_SECRET` installed; its value is not recorded |
| Quota limits | Unchanged from the reviewed proposal; see `README-HARDENING.md` |

No account email, account identifier, credential value, OAuth token, or secret-derived identifier belongs in this public record.

## Runtime compatibility changes

Real-runtime activation verification identified two deployment requirements beyond the original mocked review:

1. **A dedicated entry wrapper.** Implementation exports include constants and test helpers that are not intended as Worker entry points. `worker-entry.js` exports only the default handler and `GeminiQuota`, and `wrangler.jsonc` now names that wrapper as `main`.
2. **The `fetch_redirect_error` compatibility flag.** The Worker deliberately rejects upstream redirects. The configured runtime needs this flag to support the request's `redirect: 'error'` behavior.

These changes address runtime compatibility. They do not change the quota defaults, selected shared model, credential routing, or ledger identity.

## Local verification

The original mocked review is summarized in [`TEST-RESULTS.md`](TEST-RESULTS.md). The activation rerun recorded **149 tests passed, zero failures, zero skips, zero cancellations, and zero pending tests**, in 520.567657 ms, using Node.js 24.22.3. The full output and checks are saved in the refreshed [`test-results.tap`](test-results.tap) and [`verification.json`](verification.json). These offline tests do not establish production status.

The independent activation-verification task completed the source and bundled Worker checks with Miniflare 5.20261208.0/workerd and real local SQLite Durable Objects. Both runs completed with exit code 0 and reported the following results:

| Runtime check | Observed result in each run |
| --- | --- |
| Missing-origin request | HTTP 403; no provider dispatch |
| Parallel requests against a test daily allowance of 3 | 12 total: 3 admitted, 9 rejected with HTTP 429 |
| Provider mock dispatches | 3 |
| Quota object instances | 1 |
| Request after disposing and restarting the runtime against the same local database | HTTP 429; exhaustion persisted |
| Real production/provider calls during local runtime test | 0 |

The exact saved records are [`runtime-source-results.json`](runtime-source-results.json) and [`runtime-bundle-results.json`](runtime-bundle-results.json), including commands, timestamps, exit codes, stdout, and tested-file hashes. Both records have empty stderr. The source and bundled runs completed on December 10, 2026, at 10:30:37 and 10:30:38 a.m. America/Los_Angeles, respectively.

The script uses isolated temporary local SQLite state and intercepts every outbound Google request. The local SQLite run is neither a Cloudflare staging deployment nor a production activation. It improves confidence in runtime/storage behavior without touching the live quota ledger.

## Deployment and production verification

Cloudflare Wrangler 4.173.0 uploaded the tested Worker and applied its bindings and SQLite migration successfully. The live checks completed at 10:34:57 a.m. America/Los_Angeles on December 10, 2026. See [`live-verification.json`](live-verification.json) for exact HTTP results.

| Evidence | Status |
| --- | --- |
| Source revision deployed | Activation working tree based on `2a8817f08b5063d354201f45f662a0f1683866cc`; entry/config hashes are in runtime verification records |
| Deployment date/time and timezone | December 10, 2026; live verification completed at 10:34:57 a.m. America/Los_Angeles |
| Cloudflare deployed version and deployment result | `b2f55c41-0fac-48cd-ab96-e288c649cd76`; upload and trigger deployment succeeded |
| Existing `GEMINI_API_KEY` preserved | Verified in post-deployment secret listing and successful provider request |
| New `QUOTA_HMAC_SECRET` binding present | Verified in post-deployment secret listing; value not recorded |
| `GEMINI_QUOTA` binding and SQLite migration applied | Wrangler reported binding; live request passed the mandatory persistent reservation before provider dispatch |
| Stable ledger identity | First production SQLite namespace created for `GeminiQuota`; object name remains `stage3d-shared-quota-v1` |
| Public service route active; preview URLs disabled | Deployment succeeded at the existing endpoint with the checked configuration |
| Expected-origin preflight | HTTP 204; exact allowed Origin returned |
| Missing/disallowed origin rejection | Both HTTP 403 `ORIGIN_DENIED`, with no allow-origin response header |
| Invalid request rejection | HTTP 400 `INVALID_REQUEST`; no-store response; dispatch prevention also covered by mocked/runtime tests |
| Shared Gemini smoke request | Actual provider request: HTTP 200, one sanitized candidate containing `{"ok":true}`, model `gemini-3.5-flash-lite` |
| Browser local-mode and quota-fallback smoke checks | Frontend rollout in progress; mocked studio/transport and real-runtime quota checks passed |
| Source repository update | Atomic publication follows this Worker verification |

The initial Python verification batch was inconclusive because Cloudflare rejected the library's default client identifier with error 1010. A diagnostic confirmed that edge response. Following Cloudflare's documented requirement for application identification, the test client used `Stage3D-Activation-Check/1.0`; all five live checks then passed. This used an honest application identifier and did not change Cloudflare security settings. The corrected run made one small provider request with a 64-token output allowance; the initial batch had also attempted one provider-shaped request, whose outcome was not captured by that first harness.

## Operational safeguards

Preserve the existing Google secret and the production Durable Object namespace. Keep `stage3d-shared-quota-v1` stable across deployments. A new namespace or object name creates a different ledger and can reset effective allowances; a routine redeploy must not do that. HMAC rotation can change per-network identities while shared global counters remain in the existing ledger.

For isolated staging, use a separate Worker, namespace, origins, and preferably a separate Google project/key. Never point staging or local runtime verification at production quota storage.

The emergency shared-service stop is `SHARED_AI_ENABLED="false"`, applied to the deployed configuration and retained in the source configuration for later deployments. It stops new shared admissions; already accepted work may complete. It does not disable direct personal-key Google use or local studio tools. Preserve storage during an emergency stop or rollback.

See [`README-HARDENING.md`](../README-HARDENING.md) for the operating guide. `REVIEW.md` and `TEST-RESULTS.md` remain the original review narratives; their local-review-only wording describes that earlier stage. The refreshed TAP, verification JSON, and runtime JSON files carry subsequent activation evidence.

## Remaining verification limits

Offline tests do not measure real provider quality, current project-specific Gemini availability, billing, or complete WebGL/camera/playback/export behavior. Keep those limits explicit after activation. The existing generated SVG and director-action validation concerns recorded in the original review also remain separate from proxy activation.
