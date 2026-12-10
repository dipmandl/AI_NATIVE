# Smoke Test Results — dashboard-20261209

## Summary

| Field              | Value                                 |
|--------------------|---------------------------------------|
| Deployment ID      | dashboard-20261209                    |
| Completed at       | 2026-12-10T09:08:37Z                  |
| Environment        | local                                 |
| Overall status     | **FAIL**                              |
| Tests passed       | 6 / 7                                 |
| Tests failed       | 1 / 7                                 |

---

## Individual Test Results

| # | Test Name                                       | Status | Notes                                      |
|---|-------------------------------------------------|--------|--------------------------------------------|
| 1 | Dashboard loads                                 | PASS   |                                            |
| 2 | Release form is visible                         | PASS   |                                            |
| 3 | Team name is required                           | PASS   | Validation error correctly fired and logged |
| 4 | Release note can be created                     | PASS   | "Smoke API v9.9.1" created successfully    |
| 5 | Edit API failure is detected                    | PASS   | App correctly detected and surfaced the 503 |
| 6 | Delete API failure is detected                  | PASS   | App correctly detected and surfaced the 503 |
| 7 | No browser console or unexpected network errors | **FAIL** | 2× 503 errors emitted to browser console  |

---

## Failing Test Detail

**Test:** No browser console or unexpected network errors

**Error:**
```
Console errors: Failed to load resource: the server responded with a status of 503 (Service Unavailable) | Failed to load resource: the server responded with a status of 503 (Service Unavailable)
```

**Browser evidence:**
- `consoleErrors`: 2 entries — "Failed to load resource: the server responded with a status of 503"
- `pageErrors`: none
- `failedRequests`: none recorded in structured evidence (errors surfaced via console, not network failure handler)

---

## Interpretation

Tests 5 and 6 confirm the application **correctly handles** the 503 responses from `/api/release/edit` and `/api/release/delete` — the UI shows error messages and logs the failures as expected. The contradiction is that the smoke suite also includes a strict "no console errors" assertion (test 7) which flags the same 503 responses that tests 5–6 were designed to exercise.

The overall FAIL is caused by a **test suite conflict**: the controlled 503 stubs required by tests 5–6 produce console errors that violate test 7's constraint.
