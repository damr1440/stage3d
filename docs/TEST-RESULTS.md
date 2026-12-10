# Verified Stage3D Gemini regression results

**147 tests passed; 0 failed, skipped, cancelled or pending.**

Review date: December 10, 2026 (Pacific time)
Base commit: `2a8817f08b5063d354201f45f662a0f1683866cc`
Runtime: Node.js `v24.22.3`
Final recorded test duration: **463.952348 ms**
Provider calls: **all mocked; zero real Gemini calls**
Deployments / remote repository writes: **zero**

## Commands actually run

```sh
node --test --test-reporter=tap tests/*.test.mjs
node --check gemini-proxy-worker.js
node --check gemini-transport.js
git diff --check
```

All returned exit code 0. The full inline JavaScript extracted from `index.html` also passes syntax compilation within the suite. `npm test` invokes the same test files without requiring any package installation.

## Coverage by group

| Group | Passed | Meaningful checks |
| --- | ---: | --- |
| Worker, durable quota and historical reproductions | 92 | Existing request compatibility; strict request/media/config validation; global and network limits; concurrency, restarts, UTC resets, failed-storage refusal, lease recovery, privacy, deadlines, decoded-response limits and historical defects. |
| Browser transport and actual extracted studio workflows | 51 | Consent; key lifecycle; endpoint changes; safe direct/shared routing; cooldowns; single flight; stalled bodies; local fallbacks; representative successful remote adjustments; portrait frames; truthful reconstruction labels. |
| Transport → Worker → quota → mocked provider | 4 | Consent blocks every side effect; two-frame success; persistent quota becomes a 12-hour client pause; storage outage becomes a 30-second pause without provider work. |
| **Total** | **147** | **0 failures; 0 skips; 0 cancellations; 0 pending.** |

### Security and resource controls demonstrated

- Absent, null, foreign and deceptive origins are rejected. Valid preflight is accepted and quota Retry-After is exposed to the browser.
- Invalid methods, routes, media types, encodings, declared or actual lengths, JSON, model labels, content structure and generation settings cannot reach the provider.
- Accepted images include the studio's two JPEG format and canonical PNG. Image count, base64, MIME signature, dimensions and decoded size are checked.
- The server chooses the shared model and output limit. Its Google key is in a header, absent from URLs and browser-visible data. Upstream redirects are refused.
- Simultaneous admissions cannot overrun the configured counters in the serializable storage double. Object recreation preserves the ledger. Per-network and global allowances, day/month rollover, concurrent slots and expired leases are exercised.
- Accepted attempts remain charged after a provider failure; release restores only a concurrency slot.
- Missing bindings/secrets, invalid operator limits and unavailable storage fail closed before inference.
- The ledger and internal quota messages contain no raw addresses, keys, HMAC secret, prompts or image bytes. Day-specific pseudonyms rotate and old records are deleted by mocked alarms.
- Provider failures and network exceptions become redacted errors. Fetch and stalled response bodies hit deadlines. A transparently decoded gzip body succeeds despite a different wire Content-Length, while excessive decoded bytes are still rejected.
- Hidden thoughts/provider metadata are removed. Empty, blocked, nontext, malformed and truncated output falls back.

### Client and studio behavior demonstrated

- No remote opt-in means no remote request. Consent is not persisted. Changing a destination/key revokes it; revoking it aborts an active request and prevents stale results from being applied.
- Personal keys are only held in tab memory and only sent directly to the fixed Google host. Shared/custom requests contain no personal key. Old localStorage keys and legacy endpoint settings are removed.
- Setup fragments cannot install a key or change the destination. Explicit custom destinations require safe HTTPS URLs.
- Quota Retry-After survives calls and consent toggles, including long daily/monthly cooldowns and a stalled error response body.
- Shared 404/503 errors do not cause automatic second-model requests. One pending request prevents duplicate concurrent uploads without blocking local workflows.
- Actual extracted studio methods retain local camera calibration, two-frame construction, vision match, three-pass refinement, curated art, local director parsing, render polish, object restyling and light matching.
- A three-pass reconstruction survives one failed remote attempt, completes three local refinement passes, and reports local similarity as unmeasured.
- A 1080 × 1920 portrait capture becomes 576 × 1024. Representative positive remote camera/director responses still apply their bounded scene adjustments.
- If the optional transport script is absent, local studio behavior remains available.

## Historical defects reproduced without probing the live service

The original Worker is preserved only in `tests/fixtures/original-gemini-proxy-worker.js`, with a never-deploy warning. Offline tests prove:

1. A missing-Origin request returned HTTP 200.
2. Request 21 was rejected in one original module isolate, but a fresh isolate accepted the same IP again.
3. `maxOutputTokens: 65536` and `candidateCount: 8` were forwarded unchanged, and the provider URL contained the dummy key as a query parameter.

These reproduction cases test the original weaknesses intentionally. Their passing result means the weakness was reproduced, not that the fixture is safe. The replacement's corresponding prevention cases are separate tests.

## Limits of this verification

HTTP requests, the Gemini provider and browser/renderer services are simulated. The storage double models persistent clones, atomic transactions, rollback and alarms; it is not Cloudflare's actual runtime. The four integration tests use the actual shipped transport, Worker and quota code together, with mocked browser/edge headers, storage and provider responses.

No real model availability, API-key entitlement, output quality, invoice, production persistence, distributed crash behavior, Cloudflare output gate or alarm scheduling is verified. No visual WebGL, physical webcam, mobile-browser or video-export pass is claimed.

A browser check was attempted but could not run. The Playwright browser executable was absent; the system Chromium wrapper had no underlying executable; the attempted browser download returned HTTP 403. This is an environment limit, not a passed visual test. No live browser session or remote studio was used as a substitute.

The complete raw output is in `test-results.tap`; machine-readable metadata is in `verification.json`. A successful local test run is evidence for the behaviors above, not a production-security certification.
