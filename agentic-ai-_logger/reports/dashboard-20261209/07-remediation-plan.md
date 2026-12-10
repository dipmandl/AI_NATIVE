# Remediation Plan — dashboard-20261209

**Triggered by**: Anomaly confirmed (smoke FAIL, pre-existing 503 errors)

---

## Actions

### Immediate — Acknowledge non-regressive FAIL

| Item | Detail |
|---|---|
| Action | Mark the deployment smoke result as a **known pre-existing failure** |
| Owner | Release team / QA lead |
| Effort | < 1 hour |
| Risk | Low |

The FAIL on "No browser console or unexpected network errors" predates v1.1.0 and was present in
all three pre-deployment smoke runs on 2026-12-09. The v1.1.0 deployment did not worsen it.
Document this as a known issue to unblock the release decision.

**Validation**: Compare smoke run logs from v1.0.0 baseline to confirm the same test failed
pre-deployment.

---

### Short-term — Fix the smoke test assertion conflict (RC-1)

| Item | Detail |
|---|---|
| Action | Add an expected-error allow-list or suppress console errors that originate from the designated "Edit API failure" and "Delete API failure" test steps |
| Owner | QA / Test engineer |
| Effort | 2–4 hours |
| Priority | High |

**Approach options** (choose one):

1. **Allow-list by URL pattern**: Configure the console-error assertion to ignore errors matching
   `/api/release/edit` and `/api/release/delete`.
2. **Clear console between steps**: Clear `window.__consoleErrors` (or the equivalent collector)
   after the edit/delete failure-detection tests complete, before the cleanliness assertion runs.
3. **Separate concerns**: Split "No unexpected errors" into two assertions — one that runs before
   the deliberate failure tests, one that checks only after the create/validation paths.

**Validation**: Re-run the full smoke suite; all 7 tests should PASS.

---

### Medium-term — Clarify 503 endpoint intent and add documentation (RC-2)

| Item | Detail |
|---|---|
| Action | Confirm whether `/api/release/edit` and `/api/release/delete` are intentional stubs or real integration endpoints that happen to be unavailable |
| Owner | Backend engineer / service owner |
| Effort | 2–4 hours investigation + documentation |
| Priority | Medium |

**If intentional stubs**: Add a code comment and a README note explaining that these endpoints
intentionally return 503 to exercise UI error handling, so future engineers do not misinterpret
them as production incidents.

**If real unavailability**: Identify the missing dependency (storage layer, backing API), provision
it in the local environment, and implement the edit and delete operations.

**Validation**: Confirm server log no longer shows `ServiceUnavailableException` or
`DeleteOperationUnavailableException` on happy-path operations.

---

### Long-term — Obtain and attach release manifests to evidence packages (RC-3)

| Item | Detail |
|---|---|
| Action | Update the Jenkins pipeline to write a `release-manifest.json` (git diff summary, changelog entries, or PR list) alongside evidence.json |
| Owner | DevOps / Platform engineering |
| Effort | 1–2 days |
| Priority | Low |

Without a manifest, change-impact analysis can only use log-observable differences and must
rely on assumptions. This gap increases the risk of missing silent behavioral regressions.

---

## Rollback Decision

**Rollback is NOT recommended** for this deployment.

- The smoke FAIL is pre-existing and not caused by v1.1.0.
- All functional tests (dashboard load, form visibility, validation, create, error detection) pass.
- Server health metrics show no memory or CPU pressure.
- Rolling back to v1.0.0 would not resolve the console-error FAIL.
