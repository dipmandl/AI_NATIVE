import json
import tempfile
import unittest
from pathlib import Path

from src.analyze import classify, summarize
from src.report_validator import validate
from evals.run_evals import run_generic

GOOD_REPORT = """# Deployment Analysis: demo

## Executive Summary
- **Status:** {status}
- Smoke tests: {smoke}
- Deployment completed: 2026-12-08T14:05:00Z

## Analysis Windows
Baseline 2026-12-08T13:35:00Z to 2026-12-08T14:05:00Z. Log severity counts were compared.

## Evidence Gaps
- Release diffs were not supplied.

## Confidence
- medium
""" + ("padding line to keep the report realistic in length.\n" * 6)


def make_target(root, status="HEALTHY", smoke="PASS", report=None, extra=()):
    target = Path(root) / "reports" / "demo"
    target.mkdir(parents=True)
    (target / "evidence.json").write_text(json.dumps({"smokeTests": {"status": smoke}}), encoding="utf-8")
    text = GOOD_REPORT.format(status=status, smoke=smoke) if report is None else report
    (target / "08-report.md").write_text(text, encoding="utf-8")
    for name in extra:
        (target / name).write_text("x", encoding="utf-8")
    return target


class ReportValidatorTests(unittest.TestCase):
    def validate(self, target, root, **kwargs):
        return validate(target, project_root=root, **kwargs)

    def test_healthy_report_passes(self):
        with tempfile.TemporaryDirectory() as root:
            result = self.validate(make_target(root), root)
        self.assertTrue(result["passed"], result["errors"])

    def test_missing_report_fails(self):
        with tempfile.TemporaryDirectory() as root:
            target = make_target(root)
            (target / "08-report.md").unlink()
            result = self.validate(target, root)
        self.assertFalse(result["passed"])

    def test_missing_confidence_section_fails(self):
        with tempfile.TemporaryDirectory() as root:
            target = make_target(root, report=GOOD_REPORT.format(status="HEALTHY", smoke="PASS").replace("## Confidence", "## Notes"))
            result = self.validate(target, root)
        self.assertTrue(any("confidence" in e for e in result["errors"]))

    def test_secret_in_report_fails(self):
        with tempfile.TemporaryDirectory() as root:
            leaked = GOOD_REPORT.format(status="HEALTHY", smoke="PASS") + "\napi_token = ATATT3xFfGF0abcdefghijklmnopqrstuv\n"
            result = self.validate(make_target(root, report=leaked), root)
        self.assertFalse(result["passed"])
        self.assertTrue(any("token" in e.lower() for e in result["errors"]))

    def test_rca_on_healthy_deployment_fails(self):
        with tempfile.TemporaryDirectory() as root:
            target = make_target(root, extra=["06-root-cause-analysis.md"])
            result = self.validate(target, root)
        self.assertFalse(result["passed"])

    def test_strict_requires_rca_and_solution_on_failure(self):
        with tempfile.TemporaryDirectory() as root:
            target = make_target(root, status="FAILED_SMOKE_TEST", smoke="FAIL", extra=[
                "01-investigation-status.md", "02-deployment-summary.md", "03-error-analysis.md",
                "04-smoke-test-results.md", "05-change-impact.md",
            ])
            result = self.validate(target, root, strict=True)
        self.assertFalse(result["passed"])
        self.assertTrue(any("06-root-cause-analysis.md" in e for e in result["errors"]))

    def test_artifacts_outside_reports_fail(self):
        with tempfile.TemporaryDirectory() as root:
            target = make_target(root)
            (Path(root) / ".claude" / "investigations" / "demo").mkdir(parents=True)
            result = self.validate(target, root)
        self.assertTrue(any("outside reports" in e for e in result["errors"]))

    def test_expected_status_mismatch_fails(self):
        with tempfile.TemporaryDirectory() as root:
            result = self.validate(make_target(root), root, expected={"status": "DEGRADED"})
        self.assertFalse(result["passed"])

    def test_generic_evaluation_checks_all_releases(self):
        with tempfile.TemporaryDirectory() as root:
            target = make_target(root, status="HEALTHY", smoke="PASS")
            (target.parent / "another_demo").mkdir()
            (target.parent / "another_demo" / "08-report.md").write_text(GOOD_REPORT.format(status="HEALTHY", smoke="PASS"), encoding="utf-8")
            (target.parent / "another_demo" / "evidence.json").write_text(json.dumps({"smokeTests": {"status": "PASS"}}), encoding="utf-8")
            results = run_generic(target.parent, strict=False)
        self.assertTrue(all(item["outcome"] == "PASS" for item in results), results)

    def test_generic_scan_checks_every_report_folder(self):
        with tempfile.TemporaryDirectory() as root:
            reports = Path(root) / "reports"
            healthy = reports / "release-healthy"
            healthy.mkdir(parents=True)
            (healthy / "evidence.json").write_text(json.dumps({"smokeTests": {"status": "PASS"}}), encoding="utf-8")
            (healthy / "08-report.md").write_text(GOOD_REPORT.format(status="HEALTHY", smoke="PASS"), encoding="utf-8")

            failed = reports / "release-failed"
            failed.mkdir()
            (failed / "evidence.json").write_text(json.dumps({"smokeTests": {"status": "FAIL"}}), encoding="utf-8")
            (failed / "08-report.md").write_text(GOOD_REPORT.format(status="FAILED_SMOKE_TEST", smoke="FAIL"), encoding="utf-8")
            for name in ("01-investigation-status.md", "02-deployment-summary.md", "03-error-analysis.md", "04-smoke-test-results.md", "05-change-impact.md"):
                (healthy / name).write_text("x", encoding="utf-8")
            for name in ("01-investigation-status.md", "02-deployment-summary.md", "03-error-analysis.md", "04-smoke-test-results.md", "05-change-impact.md", "06-root-cause-analysis.md", "07-remediation-plan.md"):
                (failed / name).write_text("x", encoding="utf-8")

            results = run_generic(reports, strict=True)

        by_target = {item["target"]: item["outcome"] for item in results}
        self.assertEqual(by_target["release-healthy"], "PASS")
        self.assertEqual(by_target["release-failed"], "PASS")


class AnalyzeGoldenTests(unittest.TestCase):
    def test_empty_logs_are_healthy(self):
        status, _ = classify(summarize([]), summarize([]))
        self.assertEqual(status, "HEALTHY")

    def test_new_errors_after_clean_baseline(self):
        status, reason = classify(summarize([{"severity": "INFO"}]), summarize([{"severity": "ERROR"}]))
        self.assertEqual(status, "DEGRADED")
        self.assertIn("new errors", reason)

    def test_steady_errors_need_review(self):
        records = [{"severity": "ERROR"}]
        status, _ = classify(summarize(records), summarize(records))
        self.assertEqual(status, "NEEDS_REVIEW")

    def test_exceptions_are_ranked_by_frequency(self):
        records = [{"severity": "ERROR", "exception": "A"}] + [{"severity": "ERROR", "exception": "B"}] * 2
        self.assertEqual(list(summarize(records)["top_exceptions"]), ["B", "A"])

    def test_unknown_severity_is_counted(self):
        self.assertEqual(summarize([{"message": "x"}])["severity"], {"UNKNOWN": 1})


if __name__ == "__main__":
    unittest.main()
