import argparse
import json
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    from .local_collector import read_local_logs
except ImportError:
    from local_collector import read_local_logs


def utc(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def summarize(records):
    severity = Counter(str(record.get("severity", "UNKNOWN")).upper() for record in records)
    exceptions = Counter(str(record["exception"]) for record in records if record.get("exception"))
    messages = Counter(str(record.get("message", "")).strip() for record in records if str(record.get("message", "")).strip())
    return {
        "record_count": len(records),
        "severity": dict(sorted(severity.items(), key=lambda item: (-item[1], item[0]))),
        "top_exceptions": dict(exceptions.most_common(10)),
        "top_messages": dict(messages.most_common(10)),
    }


def classify(baseline, observation):
    baseline_errors = baseline["severity"].get("ERROR", 0)
    observation_errors = observation["severity"].get("ERROR", 0)
    if observation_errors > baseline_errors:
        if baseline_errors == 0:
            increase = "new errors appeared"
        else:
            increase = f"error count increased from {baseline_errors} to {observation_errors}"
        return "DEGRADED", increase
    if observation_errors:
        return "NEEDS_REVIEW", f"{observation_errors} errors observed"
    return "HEALTHY", "No new errors detected"


def render_report(payload, baseline, observation, status, reason):
    baseline_summary = summarize(baseline)
    observation_summary = summarize(observation)
    lines = [
        f"# Deployment Analysis: {payload['deployment_id']}",
        "",
        "## Executive Summary",
        f"- **Status:** {status}",
        f"- **Assessment:** {reason}",
        f"- **Service:** {payload['service']}",
        f"- **Environment:** {payload['environment']}",
        f"- **Current version:** {payload['current_version']}",
        f"- **Previous version:** {payload['previous_version']}",
        f"- **Deployment completed:** {payload['deployment_completed_at']}",
        f"- **Provider:** {payload['provider']}",
        f"- **Smoke tests:** {payload['smoke_status']}",
        f"- **Smoke summary:** {payload['smoke_summary']}",
        "",
        "## Analysis Windows",
        f"- Baseline: {payload['baseline_start']} to {payload['deployment_completed_at']} UTC",
        f"- Observation: {payload['deployment_completed_at']} to {payload['observation_end']} UTC",
        "",
        "## Error, Exception, and Warning Summary",
        f"- Baseline severity counts: {json.dumps(baseline_summary['severity'], sort_keys=True)}",
        f"- Post-deployment severity counts: {json.dumps(observation_summary['severity'], sort_keys=True)}",
        f"- Baseline records: {baseline_summary['record_count']}",
        f"- Post-deployment records: {observation_summary['record_count']}",
        f"- Top baseline exceptions: {json.dumps(baseline_summary['top_exceptions'], sort_keys=True)}",
        f"- Top post-deployment exceptions: {json.dumps(observation_summary['top_exceptions'], sort_keys=True)}",
        f"- Top post-deployment messages: {json.dumps(observation_summary['top_messages'], sort_keys=True)}",
        "",
        "## Baseline Evidence",
        f"- Records: {baseline_summary['record_count']}",
        f"- Severity counts: {json.dumps(baseline_summary['severity'], sort_keys=True)}",
        f"- Top exceptions: {json.dumps(baseline_summary['top_exceptions'], sort_keys=True)}",
        "",
        "## Post-Deployment Evidence",
        f"- Records: {observation_summary['record_count']}",
        f"- Severity counts: {json.dumps(observation_summary['severity'], sort_keys=True)}",
        f"- Top exceptions: {json.dumps(observation_summary['top_exceptions'], sort_keys=True)}",
        "",
        "## Findings",
        "### Observations",
    ]

    if observation_summary["top_exceptions"]:
        for name, count in observation_summary["top_exceptions"].items():
            lines.append(f"- `{name}` occurred {count} time(s) after deployment.")
    else:
        lines.append("- No named exceptions were found in the observation window.")

    warning_count = observation_summary["severity"].get("WARN", 0) + observation_summary["severity"].get("WARNING", 0)
    lines.append(f"- Post-deployment warning count: {warning_count}.")

    hosts = Counter(str(record.get("host", "unknown")) for record in observation if record.get("host"))
    if hosts:
        lines.append("- Observed hosts/pods: " + ", ".join(f"`{host}` ({count})" for host, count in hosts.most_common()) + ".")

    chronological = sorted(observation, key=lambda record: record["timestamp"])
    if chronological:
        lines += ["", "### Timeline"]
        for record in chronological:
            timestamp = record["timestamp"].isoformat().replace("+00:00", "Z")
            severity = str(record.get("severity", "UNKNOWN")).upper()
            message = str(record.get("message", "No message supplied"))
            host = str(record.get("host", "unknown"))
            lines.append(f"- `{timestamp}` `{severity}` `{host}`: {message}")

    lines += [
        "",
        "### Interpretations",
        f"- {reason}.",
        "- Patterns are hypotheses until a release diff, production metrics, and smoke-test evidence confirm a causal relationship.",
        "",
        "### Likely Root-Cause Hypotheses",
        "1. A deployment/configuration change introduced or exposed the observed exception pattern.",
        "2. An existing dependency degradation became visible after release traffic shifted.",
        "3. Resource saturation or pod instability contributed to the failures; production metrics are required to confirm this.",
        "4. A failed smoke test may be an environment/setup problem rather than an application regression.",
        "",
        "### Conflicting Evidence",
        "- No contradictory evidence has been supplied in the current dataset; absence of release diffs is an evidence gap, not proof of absence.",
        "",
        "### Prioritized Remediation",
        "1. **Immediate:** stop rollout or roll back if smoke tests failed or error volume exceeds the approved threshold.",
        "2. **Containment:** inspect the top exception hosts/pods, preserve logs, and validate the dependency health.",
        "3. **Short term:** correct the identified timeout, connection-pool, configuration, or dependency issue.",
        "4. **Permanent:** add regression smoke tests and alerts for the exact exception signatures and severity changes.",
        "5. **Validation:** rerun smoke tests and compare a subsequent 30-minute observation window with the baseline.",
        "",
        "## Evidence Gaps",
        "- Release diffs must be supplied to determine whether a code/configuration change caused the pattern.",
        "- Production CPU, memory, pod/container, and network metrics must be supplied for infrastructure RCA.",
        "- A confirmed rollback decision requires the deployment owner's approval and release-specific rollback evidence.",
        "",
        "## Confidence",
        "- Log classification confidence: medium until release, smoke, and production infrastructure evidence are correlated.",
        "",
        "## Server-Health Evidence",
        "- The executable MVP captures local runner CPU count, memory, and load average.",
        "- These values describe the test host, not production application health.",
        "- Azure or another production metrics source is required before infrastructure RCA.",
        "",
        "## Human-Approval Required",
        "- Rollback",
        "- Production configuration change",
        "- Scaling or traffic-routing change",
        "- Dependency remediation",
    ]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Analyze application logs after a deployment")
    parser.add_argument("--deployment-id", required=True)
    parser.add_argument("--service", default=None)
    parser.add_argument("--environment", default=None)
    parser.add_argument("--current-version", default="unknown")
    parser.add_argument("--previous-version", default="unknown")
    parser.add_argument("--deployment-completed-at", required=True)
    parser.add_argument("--smoke-status", choices=["PASS", "FAIL", "NOT_RUN"], default="NOT_RUN")
    parser.add_argument("--smoke-summary", default="Smoke tests were not supplied.")
    parser.add_argument("--config", default="config/pipeline.json")
    parser.add_argument("--provider", choices=["local", "azure", "aws"], default=None)
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parent.parent
    with (project_root / args.config).open("r", encoding="utf-8") as stream:
        config = json.load(stream)

    provider = args.provider or config["provider"]
    service = args.service or config["application"]["service"]
    environment = args.environment or config["application"]["environment"]
    completed = utc(args.deployment_completed_at)
    baseline_minutes = config["analysis"]["baseline_minutes_before_deployment"]
    observation_minutes = config["analysis"]["observation_minutes_after_deployment"]

    baseline_start = completed - timedelta(minutes=baseline_minutes)
    observation_end = completed + timedelta(minutes=observation_minutes)

    if provider == "local":
        records = read_local_logs(project_root, config["local"]["log_file"], service, environment)
    elif provider == "azure":
        from azure_collector import collect_azure_logs
        records = collect_azure_logs(config, service, baseline_start, observation_end)
    elif provider == "aws":
        from aws_collector import collect_aws_logs
        records = collect_aws_logs(config, service, baseline_start, observation_end)

    baseline = [record for record in records if baseline_start <= record["timestamp"] <= completed]
    observation = [record for record in records if completed < record["timestamp"] <= observation_end]

    status, reason = classify(summarize(baseline), summarize(observation))
    if args.smoke_status == "FAIL":
        status = "FAILED_SMOKE_TEST"
        reason = "one or more post-deployment smoke tests failed: " + args.smoke_summary

    payload = {
        "deployment_id": args.deployment_id,
        "service": service,
        "environment": environment,
        "current_version": args.current_version,
        "previous_version": args.previous_version,
        "deployment_completed_at": completed.isoformat().replace("+00:00", "Z"),
        "baseline_start": baseline_start.isoformat().replace("+00:00", "Z"),
        "observation_end": observation_end.isoformat().replace("+00:00", "Z"),
        "provider": provider,
        "smoke_status": args.smoke_status,
        "smoke_summary": args.smoke_summary,
    }

    report = render_report(payload, baseline, observation, status, reason)
    output_dir = project_root / config["reporting"]["output_directory"] / args.deployment_id
    output_dir.mkdir(parents=True, exist_ok=True)
    report_path = output_dir / "08-report.md"
    report_path.write_text(report, encoding="utf-8")

    print(json.dumps({"status": status, "reason": reason, "report": str(report_path.relative_to(project_root))}, indent=2))


if __name__ == "__main__":
    main()
