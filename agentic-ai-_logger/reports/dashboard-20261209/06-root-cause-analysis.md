# Root Cause Analysis — dashboard-20261209

**Triggered by**: Smoke status = FAIL

---

## Confirmed Anomalies

| # | Anomaly | Evidence |
|---|---|---|
| A1 | Smoke test "No browser console or unexpected network errors" FAIL | smoke-results.json, evidence.json |
| A2 | HTTP 503 on `/api/release/edit` | logs/application.jsonl (server + browser events) |
| A3 | HTTP 503 on `/api/release/delete` | logs/application.jsonl (server + browser events) |

---

## Evidence Correlation

### A2 + A3 → A1

The two 503 responses are the direct cause of the smoke failure:

1. The smoke runner requests `/api/release/edit` and `/api/release/delete` as part of the
   "Edit API failure is detected" and "Delete API failure is detected" tests (both PASS).
2. The browser engine writes a `console.error` for every HTTP 503 response it receives,
   regardless of whether the JavaScript layer caught and handled the error.
3. The smoke runner then executes the final assertion "No browser console or unexpected network
   errors", which scans the accumulated `console.error` list and finds the two 503 entries.
4. The test fails because the assertion does not distinguish between *unhandled* errors and
   *expected but console-logged* errors.

This creates a **test design conflict**: the same 503 responses that make tests 5 and 6 pass
simultaneously make test 7 fail.

---

## Pre-existing vs Introduced

| Anomaly | Pre-existing in v1.0.0? | Evidence |
|---|---|---|
| A2 — 503 on edit | **Yes** | First server 503 at 2026-12-08T10:58:01Z (baseline) |
| A3 — 503 on delete | **Yes** | First 503 at 2026-12-08T10:58:01Z (baseline) |
| A1 — smoke FAIL | **Yes** (same test, same result pattern before deployment) | Same 503-driven console errors present in all three pre-deployment runs on 2026-12-09 |

> None of the three anomalies were introduced by the v1.1.0 deployment.

---

## Root Causes Ranked

### RC-1 — Smoke test assertion does not suppress expected API-failure console entries (confidence: HIGH)

The "No browser console or unexpected network errors" assertion captures **all** browser console
errors without any allow-list or suppression for the deliberate 503 responses used in the edit/
delete failure tests. This is a test-suite design gap: the suite intentionally triggers 503
responses (and correctly verifies the UI handles them), but the console-cleanliness assertion
treats those same 503 entries as unexpected.

**Impact**: Every smoke run against this service will produce a FAIL on this test as long as the
edit and delete endpoints return 503 responses, regardless of v1.x.x version.

### RC-2 — `/api/release/edit` and `/api/release/delete` return HTTP 503 in the test environment (confidence: HIGH)

Both endpoints consistently return 503 in the local environment across v1.0.0 baseline and v1.1.0
post-deployment. The server log records `ServiceUnavailableException` for the edit endpoint and
`DeleteOperationUnavailableException` for the delete endpoint. The original baseline run on
2026-12-08T10:41 showed HTTP 404 on the same edit endpoint, suggesting the backend stub may have
been updated during the baseline day to return a more appropriate 503.

**Two interpretations** (cannot be ruled out without a manifest):
- **Intentional stub behaviour**: The local test server is configured to simulate API unavailability
  for the purpose of testing the UI's error-handling paths. (Confidence: medium — supported by the
  dedicated "API failure detected" smoke tests.)
- **Real backend unavailability**: The edit and delete operations genuinely fail because a backing
  service or storage layer is not available in the local environment. (Confidence: low — no
  connection refused or infrastructure errors observed; the server explicitly raises named exception
  classes.)

### RC-3 — No release manifest provided (confidence: HIGH — that the gap exists)

The absence of a v1.0.0 → v1.1.0 changelog or diff prevents ruling out that code changes in
v1.1.0 contributed to or worsened the 503 condition. The pre-existing pattern reduces this risk,
but cannot eliminate it.

---

## Conflicting Evidence

None. All log sources (server and browser) agree on the 503 responses. The only internal conflict
is the 2026-12-08T10:41 run where the server returned 404 but the browser logged `statusCode: 404`
with exception `ServiceUnavailableException` — this represents a status-code / exception-name
mismatch within the baseline, not a contradiction of the post-deployment findings.

---

## Conclusion

The v1.1.0 deployment did not introduce the failing condition. The smoke test FAIL is caused by a
**pre-existing test design conflict** (RC-1): intentional 503 responses used to verify error
handling also trigger the console-cleanliness assertion. The underlying 503 responses (RC-2) are
present in both versions and appear to be deliberate test-environment behaviour, though a manifest
is needed to confirm that interpretation.
