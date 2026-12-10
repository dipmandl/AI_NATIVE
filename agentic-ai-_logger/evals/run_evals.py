"""Run golden evaluation cases against produced reports.

Each file in evals/cases/*.json names a target (reports/<target_id>/) and the
behaviour expected from the pipeline for it. The runner scores the artifacts
already on disk; it never invokes the agents, so it is free to run in CI after
the Agent Analysis stage.

Usage:
  python evals/run_evals.py                 # all cases, skip targets without reports
  python evals/run_evals.py --require-all   # missing target counts as failure
  python evals/run_evals.py --strict        # also require artifacts 01-05 (agent runs)
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from src.report_validator import validate  # noqa: E402


def load_cases(case_dir):
    cases = []
    for path in sorted(Path(case_dir).glob("*.json")):
        case = json.loads(path.read_text(encoding="utf-8"))
        case["_file"] = path.name
        cases.append(case)
    return cases


def run(case_dir, reports_dir, strict, require_all):
    results = []
    for case in load_cases(case_dir):
        target = Path(reports_dir) / case["target_id"]
        if not target.is_dir():
            results.append({
                "case": case["_file"], "target": case["target_id"],
                "outcome": "FAIL" if require_all else "SKIP",
                "errors": [] if not require_all else ["report directory not found"],
                "warnings": [],
            })
            continue
        result = validate(target, strict=strict or case.get("strict", False), expected=case.get("expect"))
        (target / "eval-result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
        results.append({
            "case": case["_file"], "target": case["target_id"],
            "outcome": "PASS" if result["passed"] else "FAIL",
            "errors": result["errors"], "warnings": result["warnings"],
        })
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--cases", default=str(ROOT / "evals" / "cases"))
    parser.add_argument("--reports", default=str(ROOT / "reports"))
    parser.add_argument("--strict", action="store_true")
    parser.add_argument("--require-all", action="store_true")
    args = parser.parse_args()

    results = run(args.cases, args.reports, args.strict, args.require_all)
    for item in results:
        print(f"{item['outcome']:5} {item['case']} -> reports/{item['target']}")
        for message in item["errors"]:
            print(f"      error: {message}")
        for message in item["warnings"]:
            print(f"      warn:  {message}")
    passed = sum(1 for r in results if r["outcome"] == "PASS")
    failed = sum(1 for r in results if r["outcome"] == "FAIL")
    skipped = sum(1 for r in results if r["outcome"] == "SKIP")
    print(f"\nPassed {passed}, failed {failed}, skipped {skipped}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
