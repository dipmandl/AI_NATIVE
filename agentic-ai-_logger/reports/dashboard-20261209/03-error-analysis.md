# Error Analysis — dashboard-20261209

## Analysis Windows

| Window | Period |
|---|---|
| Baseline | 2026-12-08T10:30:00Z – 2026-12-08T12:21:00Z |
| Post-deployment | 2026-12-09T10:46:00Z – 2026-12-09T11:51:09Z |

---

## Baseline Error Summary (2026-12-08)

### ERROR events

| Timestamp (UTC) | Host | Endpoint | Status | Exception |
|---|---|---|---|---|
| 2026-12-08T10:41:54Z | browser | /api/release/edit | 404 (logged as 503) | ServiceUnavailableException |
| 2026-12-08T10:41:58Z | browser | /api/release/edit | 404 (logged as 503) | ServiceUnavailableException |
| 2026-12-08T10:41:58Z | browser | /api/release/edit | 404 (logged as 503) | ServiceUnavailableException |
| 2026-12-08T10:41:58Z | browser | /api/release/edit | 404 (logged as 503) | ServiceUnavailableException |
| 2026-12-08T10:41:58Z | browser | /api/release/edit | 404 (logged as 503) | ServiceUnavailableException |
| 2026-12-08T10:41:58Z | browser | /api/release/edit | 404 (logged as 503) | ServiceUnavailableException |
| 2026-12-08T10:58:01Z | server | /api/release/edit | 503 | ServiceUnavailableException |
| 2026-12-08T10:58:01Z | browser | /api/release/edit | 503 | ServiceUnavailableException |
| 2026-12-08T10:58:01Z | server | /api/release/delete | 503 | DeleteOperationUnavailableException |

### WARN events (baseline)

| Timestamp (UTC) | Message |
|---|---|
| 2026-12-08T10:30:14Z | Release note submission rejected: team name is required |
| 2026-12-08T10:58:00Z | Release note submission rejected: team name is required |

> **Observation**: The `teamName` validation warning is expected behavior — the smoke suite uses it
> to verify the "Team name is required" rule. This is not an anomaly.

### Notable baseline pattern

At 2026-12-08T10:41, the server returned HTTP **404** for `/api/release/edit`, but the browser log
recorded `statusCode: 404` with `exception: ServiceUnavailableException`. This mismatch (404 body
but ServiceUnavailableException name) indicates the application was mapping any non-success HTTP
status to `ServiceUnavailableException` in that earlier run.

By 2026-12-08T10:58, both server and browser agree on HTTP **503** for the same endpoint, and the
delete endpoint also began returning 503. This change occurred within the baseline day and predates
the v1.1.0 deployment.

---

## Post-deployment Error Summary (2026-12-09)

Three smoke runs were observed in the post-deployment window.

### Run 1 — 2026-12-09T10:46:05 (pre-deployment start, same day, earlier smoke run)

| Endpoint | Server status | Exception |
|---|---|---|
| /api/release/edit | 503 | ServiceUnavailableException |
| /api/release/delete | 503 | DeleteOperationUnavailableException |

### Run 2 — 2026-12-09T10:46:49

| Endpoint | Server status | Exception |
|---|---|---|
| /api/release/edit | 503 | ServiceUnavailableException |
| /api/release/delete | 503 | DeleteOperationUnavailableException |

### Run 3 — 2026-12-09T11:51:07 (deployment-time run — the recorded smoke result)

| Endpoint | Server status | Exception |
|---|---|---|
| /api/release/edit | 503 | ServiceUnavailableException |
| /api/release/delete | 503 | DeleteOperationUnavailableException |

---

## Baseline vs Post-deployment Comparison

| Dimension | Baseline | Post-deployment | Change |
|---|---|---|---|
| Dashboard HTTP 200 on GET / | Yes | Yes | None |
| Static assets served | Yes (/, styles.css, script.js) | Yes (/, script.js; styles.css cached) | None |
| POST /api/logs 202 | Yes | Yes | None |
| /api/release/edit status | 404 (early) → 503 (later) | 503 (consistent) | Stabilised to 503 |
| /api/release/delete status | 503 | 503 | None |
| Edit exception | ServiceUnavailableException | ServiceUnavailableException | None |
| Delete exception | DeleteOperationUnavailableException | DeleteOperationUnavailableException | None |
| Browser console errors | 503-related | 503-related | None |

**Key finding**: The 503 error pattern on `/api/release/edit` and `/api/release/delete` is
**pre-existing** and was not introduced by the v1.1.0 deployment. The transition from 404 to 503
on the edit endpoint happened within the baseline period (2026-12-08T10:41 → 10:58), well before
this deployment.

---

## Anomalies Classified

| Anomaly | Severity | Pre-existing? | Confidence |
|---|---|---|---|
| /api/release/edit returns HTTP 503 | High | Yes | High |
| /api/release/delete returns HTTP 503 | High | Yes | High |
| Browser console errors from 503 responses | Medium | Yes | High |
| Smoke test "No browser console errors" FAIL | High | Yes (pattern pre-dates deployment) | High |

---

## External Service Context

Logs also contain entries for `checkout-api` (2026-12-08T13:35–14:25) showing TimeoutException and
DatabaseUnavailable errors on a separate service. These are unrelated to `product-release-dashboard`
and are excluded from this analysis.
