# Smoke Test Results — dashboard-20261209

## Summary

| Field | Value |
|---|---|
| Status | **FAIL** |
| Tests passed | 6 of 7 |
| Tests failed | 1 of 7 |
| Completed at | 2026-12-09T11:51:07Z |
| Environment | local |

## Individual Test Results

| Test | Status | Notes |
|---|---|---|
| Dashboard loads | PASS | |
| Release form is visible | PASS | |
| Team name is required | PASS | Validation fires correctly |
| Release note can be created | PASS | POST /api/logs 202 confirmed in log |
| Edit API failure is detected | PASS | App handles 503 from /api/release/edit |
| Delete API failure is detected | PASS | App handles 503 from /api/release/delete |
| **No browser console or unexpected network errors** | **FAIL** | 2 × 503 responses logged to browser console |

## Failed Test Detail

**Test**: No browser console or unexpected network errors

**Error message**:
```
Console errors: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
              | Failed to load resource: the server responded with a status of 503 (Service Unavailable)
```

**Browser evidence**:
```json
"consoleErrors": [
  "Failed to load resource: the server responded with a status of 503 (Service Unavailable)",
  "Failed to load resource: the server responded with a status of 503 (Service Unavailable)"
]
```

The two console errors map directly to the HTTP 503 responses observed in the application log at:
- `2026-12-09T11:51:08.847Z` — `/api/release/edit` → 503 ServiceUnavailableException
- `2026-12-09T11:51:08.916Z` — `/api/release/delete` → 503 DeleteOperationUnavailableException

## Observation

The failing test (`No browser console or unexpected network errors`) conflicts with the two passing
tests (`Edit API failure is detected`, `Delete API failure is detected`). The application correctly
catches and surfaces the 503 responses in the UI (confirmed by the passing tests), but browsers
still write a console error entry for every failed network resource fetch regardless of application-
level error handling. The smoke framework treats any console error as a test failure.
