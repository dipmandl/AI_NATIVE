import tempfile
import unittest
from pathlib import Path
import os

from src.jira_connector import append_jira_report, issue_found, jira_label, load_dotenv, status_from_report


class JiraConnectorTests(unittest.TestCase):
    def test_issue_found_for_failed_smoke(self):
        evidence = {}
        smoke = {"status": "FAIL"}
        self.assertTrue(issue_found(evidence, smoke, "FAILED_SMOKE_TEST"))

    def test_issue_not_found_for_healthy_report(self):
        evidence = {}
        smoke = {"status": "PASS"}
        self.assertFalse(issue_found(evidence, smoke, "HEALTHY"))

    def test_deployment_label_is_safe(self):
        self.assertEqual(jira_label("release / PROD 7.4.2"), "release-PROD-7-4-2")

    def test_status_parser_and_report_link(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "08-report.md"
            report.write_text("# Report\n\n- **Status:** DEGRADED\n", encoding="utf-8")

            self.assertEqual(status_from_report(report), "DEGRADED")

            append_jira_report(report, "PROD-123", "https://example.atlassian.net/browse/PROD-123")
            content = report.read_text(encoding="utf-8")
            self.assertIn("## Jira Integration", content)
            self.assertIn("[PROD-123](https://example.atlassian.net/browse/PROD-123)", content)

    def test_load_dotenv_and_process_precedence(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".env").write_text(
                "JIRA_ENABLED=true\nJIRA_PROJECT_KEY=PROD\nJIRA_API_TOKEN=from-file\n",
                encoding="utf-8",
            )

            names = ["JIRA_ENABLED", "JIRA_PROJECT_KEY", "JIRA_API_TOKEN"]
            previous = {name: os.environ.get(name) for name in names}
            try:
                os.environ.pop("JIRA_ENABLED", None)
                os.environ.pop("JIRA_PROJECT_KEY", None)
                os.environ["JIRA_API_TOKEN"] = "from-process"

                load_dotenv(root)

                self.assertEqual(os.environ["JIRA_ENABLED"], "true")
                self.assertEqual(os.environ["JIRA_PROJECT_KEY"], "PROD")
                self.assertEqual(os.environ["JIRA_API_TOKEN"], "from-process")
            finally:
                for name, value in previous.items():
                    if value is None:
                        os.environ.pop(name, None)
                    else:
                        os.environ[name] = value


if __name__ == "__main__":
    unittest.main()
