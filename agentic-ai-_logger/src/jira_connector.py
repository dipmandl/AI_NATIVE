import argparse
import base64
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def enabled(value):
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def load_json(path):
    if not path.exists():
        return {}
    with path.open("r", encoding="utf-8") as stream:
        return json.load(stream)


def jira_label(value):
    label = re.sub(r"[^A-Za-z0-9_-]+", "-", str(value).strip()).strip("-")
    return label[:255] or "deployment"


def status_from_report(report_path):
    if not report_path.exists():
        return "UNKNOWN"
    text = report_path.read_text(encoding="utf-8")
    match = re.search(r"\*\*Status:\*\*\s*([^\r\n]+)", text, re.IGNORECASE)
    if match:
        return match.group(1).strip()
    match = re.search(r"^Status:\s*(.+)$", text, re.IGNORECASE | re.MULTILINE)
    return match.group(1).strip() if match else "UNKNOWN"


def issue_found(evidence, smoke, report_status):
    if evidence.get("issueFound") is True:
        return True

    status = str(report_status).upper().replace(" ", "_")
    smoke_status = str(smoke.get("status", "")).upper()
    return smoke_status == "FAIL" or status in {
        "FAILED_SMOKE_TEST", "DEGRADED", "NEEDS_REVIEW",
        "FAILED", "FAIL", "CRITICAL", "ERROR"
    }


class JiraClient:
    def __init__(self, base_url, email, token):
        self.base_url = base_url.rstrip("/")
        raw = f"{email}:{token}".encode("utf-8")
        self.authorization = "Basic " + base64.b64encode(raw).decode("ascii")

    def request(self, method, path, payload=None):
        url = self.base_url + path
        data = None
        headers = {
            "Accept": "application/json",
            "Authorization": self.authorization,
        }
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                body = response.read()
                return json.loads(body.decode("utf-8")) if body else {}
        except urllib.error.HTTPError as error:
            body = error.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Jira API {error.code}: {body}") from error
        except urllib.error.URLError as error:
            raise RuntimeError(f"Jira connection failed: {error.reason}") from error

    def find_existing(self, project_key, label):
        jql = f'project = "{project_key}" AND labels = "{label}" AND resolution = Unresolved ORDER BY created DESC'
        query = urllib.parse.urlencode({"jql": jql, "maxResults": 1, "fields": "key,summary,status"})
        result = self.request("GET", "/rest/api/3/search/jql?" + query)
        issues = result.get("issues", [])
        return issues[0] if issues else None

    def add_comment(self, issue_key, comment):
        payload = {
            "body": {
                "type": "doc",
                "version": 1,
                "content": [{
                    "type": "paragraph",
                    "content": [{"type": "text", "text": comment}],
                }],
            }
        }
        return self.request("POST", f"/rest/api/3/issue/{issue_key}/comment", payload)

    def create_issue(self, project_key, issue_type, summary, description, fields):
        payload = {
            "fields": {
                "project": {"key": project_key},
                "issuetype": {"name": issue_type},
                "summary": summary,
                "description": {
                    "type": "doc",
                    "version": 1,
                    "content": [{
                        "type": "paragraph",
                        "content": [{"type": "text", "text": description}],
                    }],
                },
                "labels": fields.pop("labels", []),
            }
        }
        payload["fields"].update(fields)
        return self.request("POST", "/rest/api/3/issue", payload)


def append_jira_report(report_path, issue_key, issue_url):
    if not report_path.exists():
        return
    text = report_path.read_text(encoding="utf-8")
    marker = "## Jira Integration"
    section = (
        f"\n\n{marker}\n\n"
        f"- **Ticket:** [{issue_key}]({issue_url})\n"
        f"- **Status:** Created or updated by the deployment pipeline\n"
    )
    if marker in text:
        text = re.sub(r"\n+## Jira Integration.*\Z", "", text, flags=re.DOTALL)
    report_path.write_text(text.rstrip() + section, encoding="utf-8")


def load_dotenv(project_root):
    env_path = project_root / ".env"
    if not env_path.exists():
        return

    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        if "=" not in line:
            continue

        name, value = line.split("=", 1)
        name = name.strip()
        value = value.strip()
        if not name:
            continue

        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]

        if name not in os.environ:
            os.environ[name] = value


def main():
    parser = argparse.ArgumentParser(description="Create or update a Jira issue for a deployment failure")
    parser.add_argument("--deployment-id", required=True)
    parser.add_argument("--report-path", required=True)
    parser.add_argument("--evidence-path", required=True)
    parser.add_argument("--force", action="store_true", help="comment again even if a Jira issue is already recorded")
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parent.parent
    load_dotenv(project_root)
    evidence_path = (project_root / args.evidence_path).resolve() if not Path(args.evidence_path).is_absolute() else Path(args.evidence_path)
    report_path = (project_root / args.report_path).resolve() if not Path(args.report_path).is_absolute() else Path(args.report_path)

    with (project_root / "config/pipeline.json").open("r", encoding="utf-8") as stream:
        config = json.load(stream)

    jira_config = config.get("jira", {})
    enabled_value = os.getenv("JIRA_ENABLED", str(jira_config.get("enabled", False)))
    if not enabled_value.lower() in {"1", "true", "yes", "on"}:
        print(json.dumps({"status": "SKIPPED", "reason": "Jira integration is disabled"}))
        return 0

    evidence = load_json(evidence_path)
    smoke = evidence.get("smokeTests", evidence.get("smoke_tests", {}))
    if not smoke:
        smoke_path = evidence_path.parent / "smoke-results.json"
        smoke = load_json(smoke_path)
    report_status = status_from_report(report_path)
    if not issue_found(evidence, smoke, report_status):
        print(json.dumps({
            "status": "SKIPPED",
            "reason": "No deployment issue was found",
            "reportStatus": report_status,
        }))
        return 0

    recorded = evidence.get("jira", {}).get("issueKey")
    if recorded and not args.force:
        print(json.dumps({
            "status": "SKIPPED",
            "reason": "Jira issue already recorded for this deployment",
            "issueKey": recorded,
        }))
        return 0

    base_url = os.getenv("JIRA_URL", jira_config.get("url", "")).strip()
    project_key = os.getenv("JIRA_PROJECT_KEY", jira_config.get("project_key", "")).strip()
    email = os.getenv("JIRA_EMAIL", jira_config.get("email", "")).strip()
    token = os.getenv("JIRA_API_TOKEN", "").strip()
    issue_type = os.getenv("JIRA_ISSUE_TYPE", jira_config.get("issue_type", "Incident")).strip()

    missing = [name for name, value in (
        ("JIRA_URL", base_url), ("JIRA_PROJECT_KEY", project_key),
        ("JIRA_EMAIL", email), ("JIRA_API_TOKEN", token)
    ) if not value]
    if missing:
        print(json.dumps({"status": "BLOCKED", "missing": missing}), file=sys.stderr)
        return 2

    deployment_id = evidence.get("deploymentId", args.deployment_id)
    label = jira_label(deployment_id)
    service = evidence.get("service", "unknown")
    environment = evidence.get("environment", "unknown")
    current_version = evidence.get("currentVersion", evidence.get("current_version", "unknown"))

    summary = f"[{environment}] {service} deployment issue: {deployment_id}"
    report_excerpt = report_path.read_text(encoding="utf-8")[:3500] if report_path.exists() else "Report unavailable"
    description = (
        f"Automated deployment/incident analysis\n"
        f"Deployment ID: {deployment_id}\n"
        f"Service: {service}\n"
        f"Environment: {environment}\n"
        f"Release: {current_version}\n"
        f"Report status: {report_status}\n\n"
        f"Report evidence:\n{report_excerpt}"
    )

    custom_fields = {"labels": ["deployment-analysis", label]}
    release_field = os.getenv("JIRA_RELEASE_FIELD", jira_config.get("release_field", "")).strip()
    if release_field:
        custom_fields[release_field] = current_version

    components = os.getenv("JIRA_COMPONENTS", jira_config.get("components", ""))
    if isinstance(components, str):
        component_names = [item.strip() for item in components.split(",") if item.strip()]
    else:
        component_names = [str(item).strip() for item in components if str(item).strip()]
    if component_names:
        custom_fields["components"] = [{"name": name} for name in component_names]

    try:
        client = JiraClient(base_url, email, token)
        existing = client.find_existing(project_key, label)
        if existing:
            issue_key = existing["key"]
            status = "UPDATED"
            client.add_comment(issue_key, description)
        else:
            created = client.create_issue(project_key, issue_type, summary, description, custom_fields)
            issue_key = created["key"]
            status = "CREATED"

        issue_url = f"{base_url}/browse/{issue_key}"
        append_jira_report(report_path, issue_key, issue_url)

        evidence["jira"] = {
            "issueKey": issue_key,
            "issueUrl": issue_url,
            "status": status.lower(),
            "projectKey": project_key,
            "deploymentId": deployment_id,
        }
        evidence_path.parent.mkdir(parents=True, exist_ok=True)
        evidence_path.write_text(json.dumps(evidence, indent=2), encoding="utf-8")

        print(json.dumps({"status": status, "issueKey": issue_key, "issueUrl": issue_url}))
        return 0
    except RuntimeError as error:
        print(json.dumps({"status": "BLOCKED", "reason": str(error)}), file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
