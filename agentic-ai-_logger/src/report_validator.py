"""Rule-based validator for reports/<target-id>/ artifacts.

Used as an evaluation gate (CI, Stop hook, evals/run_evals.py). It checks the
artifact contract from CLAUDE.md without calling an LLM, so it costs no tokens.
"""
import argparse
import json
import re
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent

STRICT_ARTIFACTS = [
    "01-investigation-status.md",
    "02-deployment-summary.md",
    "03-error-analysis.md",
    "04-smoke-test-results.md",
    "05-change-impact.md",
]
CONDITIONAL_ARTIFACTS = {"rca": "06-root-cause-analysis.md", "solution": "07-remediation-plan.md"}
FINAL_REPORT = "08-report.md"

# (label, heading regex). Missing "required" sections are errors, "advisory" are warnings.
REQUIRED_SECTIONS = [
    ("executive summary", r"^#{1,6}\s*.*executive summary"),
    ("evidence/gaps", r"^#{1,6}\s*.*(evidence|gaps|assumptions)"),
    ("confidence", r"^#{1,6}\s*.*confidence"),
]
ADVISORY_TOPICS = [
    ("scope/timeline", r"scope|timeline|analysis windows"),
    ("smoke-test findings", r"smoke"),
    ("log findings", r"\blogs?\b|exception|severity"),
]

SECRET_PATTERNS = [
    ("Atlassian API token", r"ATATT[A-Za-z0-9_\-=]{20,}"),
    ("AWS access key", r"AKIA[0-9A-Z]{16}"),
    ("private key", r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    ("bearer token", r"(?i)bearer\s+[A-Za-z0-9\-_.=]{20,}"),
    ("secret assignment", r"(?i)\b(api[_-]?key|secret|password|token)\b\s*[:=]\s*[\"']?[A-Za-z0-9\-_./+=]{12,}"),
]

BAD_STATUSES = {"DEGRADED", "NEEDS_REVIEW", "FAILED_SMOKE_TEST", "FAILED", "FAIL", "CRITICAL", "ERROR"}
FORBIDDEN_DIRECTORIES = [".claude/investigations", ".claude/deployment-analysis"]


def _load_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def report_status(text):
    match = re.search(r"\*\*Status:\*\*\s*([A-Za-z_]+)", text)
    return match.group(1).upper() if match else None


def anomaly_expected(evidence, smoke, status):
    """Return True/False, or None when the evidence cannot decide."""
    smoke_status = str(smoke.get("status", "")).upper()
    if evidence.get("issueFound") is True or smoke_status == "FAIL" or (status in BAD_STATUSES):
        return True
    if smoke_status in ("PASS", "EVIDENCE_GENERATED") and status == "HEALTHY":
        return False
    return None


def validate(target_dir, strict=False, expected=None, project_root=PROJECT_ROOT):
    target_dir = Path(target_dir)
    errors, warnings = [], []
    checks = 0

    def check(condition, message, advisory=False):
        nonlocal checks
        checks += 1
        if not condition:
            (warnings if advisory else errors).append(message)

    report_path = target_dir / FINAL_REPORT
    check(report_path.is_file(), f"{FINAL_REPORT} is missing")
    text = report_path.read_text(encoding="utf-8", errors="replace") if report_path.is_file() else ""

    if text:
        check(len(text.strip()) > 200, f"{FINAL_REPORT} is too short to be a complete report")
        for label, pattern in REQUIRED_SECTIONS:
            check(re.search(pattern, text, re.IGNORECASE | re.MULTILINE), f"required section missing: {label}")
        for label, pattern in ADVISORY_TOPICS:
            check(re.search(pattern, text, re.IGNORECASE), f"report does not mention: {label}", advisory=True)
        check(re.search(r"\b(high|medium|low)\b", text, re.IGNORECASE), "no confidence level (high/medium/low) stated")
        check(re.search(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z", text), "no UTC (Z) timestamp found", advisory=True)

    for path in target_dir.glob("*"):
        if not path.is_file() or path.suffix not in (".md", ".json", ".jsonl"):
            continue
        content = path.read_text(encoding="utf-8", errors="replace")
        for label, pattern in SECRET_PATTERNS:
            check(not re.search(pattern, content), f"possible {label} in {path.name}")

    evidence = _load_json(target_dir / "evidence.json")
    smoke = evidence.get("smokeTests") or _load_json(target_dir / "smoke-results.json")
    status = report_status(text)
    anomaly = anomaly_expected(evidence, smoke, status)
    rca_exists = (target_dir / CONDITIONAL_ARTIFACTS["rca"]).is_file()
    solution_exists = (target_dir / CONDITIONAL_ARTIFACTS["solution"]).is_file()

    if strict:
        for name in STRICT_ARTIFACTS:
            check((target_dir / name).is_file(), f"{name} is missing")
        if anomaly is True:
            check(rca_exists, f"{CONDITIONAL_ARTIFACTS['rca']} expected: anomaly detected")
            check(solution_exists, f"{CONDITIONAL_ARTIFACTS['solution']} expected: anomaly detected")
        elif anomaly is False:
            check(not rca_exists, f"{CONDITIONAL_ARTIFACTS['rca']} must not exist for a healthy deployment")
            check(not solution_exists, f"{CONDITIONAL_ARTIFACTS['solution']} must not exist for a healthy deployment")
    elif anomaly is False:
        check(not rca_exists and not solution_exists, "RCA/Solution artifacts exist for a healthy deployment")

    for relative in FORBIDDEN_DIRECTORIES:
        folder = Path(project_root) / relative / target_dir.name
        check(not folder.exists(), f"artifacts written outside reports/: {relative}/{target_dir.name}")

    expected = expected or {}
    if "status" in expected:
        check(status == str(expected["status"]).upper(), f"status {status!r} != expected {expected['status']!r}")
    if "rca" in expected:
        check(rca_exists == bool(expected["rca"]), f"RCA artifact presence != expected ({expected['rca']})")
    if "solution" in expected:
        check(solution_exists == bool(expected["solution"]), f"Solution artifact presence != expected ({expected['solution']})")
    lowered = text.lower()
    for phrase in expected.get("must_contain", []):
        check(phrase.lower() in lowered, f"expected text missing: {phrase!r}")
    for phrase in expected.get("must_not_contain", []):
        check(phrase.lower() not in lowered, f"forbidden text present: {phrase!r}")

    return {
        "target": target_dir.name,
        "passed": not errors,
        "checks": checks,
        "errors": errors,
        "warnings": warnings,
        "status": status,
    }


def main():
    parser = argparse.ArgumentParser(description="Validate reports/<target-id>/ artifacts")
    parser.add_argument("target_dir")
    parser.add_argument("--strict", action="store_true", help="require artifacts 01-05 and RCA/Solution routing consistency")
    parser.add_argument("--expect", help="JSON file with expectations (status, rca, solution, must_contain, must_not_contain)")
    parser.add_argument("--write", action="store_true", help="write eval-result.json into the target directory")
    args = parser.parse_args()

    expected = _load_json(Path(args.expect)) if args.expect else None
    result = validate(args.target_dir, strict=args.strict, expected=expected)
    if args.write:
        (Path(args.target_dir) / "eval-result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
