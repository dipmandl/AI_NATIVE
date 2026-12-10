# Remediation Plan — dashboard-20261209

## Context

The smoke FAIL is caused by intentional 503 stub endpoints in `server.py`. No production defect was introduced by v1.1.0. Remediation options address the conflict between the stub design and the smoke test suite.

---

## Immediate Action (Containment)

**Accept the current smoke FAIL as expected** until one of the permanent fixes below is applied.

- Document in the deployment record that the FAIL is caused by known demo stubs, not by a release regression.
- Do not roll back v1.1.0 — the error pattern is identical to v1.0.0.
- No end-user impact for read and create flows; edit and delete flows were unavailable in v1.0.0 as well.

---

## Permanent Fix Options

### Option A — Remove the demo stubs (recommended if the demo goal is met)

**What:** Delete the hardcoded 503 block in `server.py` (lines 63–87) and the corresponding stub call in `script.js` (lines 90–101).

**Effect:**
- `/api/release/edit` and `/api/release/delete` will route to the filesystem like other static GET paths, returning 404 (file not found). The edit and delete flows will need real backend implementations to function.
- Smoke test 7 will pass because no 503 console errors will be emitted.
- Tests 5 and 6 ("Edit/Delete API failure is detected") will also need to be updated or replaced with tests that use a controlled mock rather than live server stubs.

**Risk:** Low — no production data is affected; localStorage remains intact.

---

### Option B — Update smoke test 7 to whitelist known intentional errors

**What:** Modify the "No browser console or unexpected network errors" smoke test to exclude 503 responses from `/api/release/edit` and `/api/release/delete`.

**Effect:**
- Smoke suite passes while stubs remain in place.
- Tests 5 and 6 continue to work as designed.
- The stub intent is preserved for demonstration purposes.

**Risk:** Low — the allowlist is narrow and explicitly scoped to the two known stub URLs. Must ensure the allowlist does not suppress genuine unexpected errors from these paths in future versions.

---

### Option C — Move stubs to a test-only configuration flag

**What:** Gate the 503 stubs behind an environment variable (e.g., `DEMO_STUBS=true`) so they activate only in demo/test runs and are absent in clean production deployments.

**Effect:**
- Production deployments without the flag behave correctly.
- Demo/pipeline-exercise runs can still activate the stubs intentionally.
- Smoke suite can run without the flag and pass test 7.

**Risk:** Low. Requires a one-line change to `server.py` and updating the smoke test runner invocation.

---

## Validation Steps (apply after any option above)

1. Run the full smoke suite and confirm all 7 tests pass.
2. Confirm `/api/release/edit` and `/api/release/delete` behave as expected in the chosen state (stubbed or real).
3. Confirm browser console shows no unexpected errors during a full create/edit/delete flow.
4. Re-run a deployment and verify the pipeline produces a PASS result in `04-smoke-test-results.md`.

---

## Long-Term Prevention

- Add a code comment and README note explaining the stub pattern and its conditions for removal, so future contributors do not inadvertently reintroduce or perpetuate it.
- Consider making test 7's console-error assertion configurable per environment to handle cases where known errors are part of the test contract.
