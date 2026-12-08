import json
import tempfile
import unittest
from datetime import datetime, timezone

from src.analyze import classify, summarize


class AnalyzeTests(unittest.TestCase):
    def test_increased_errors_are_degraded(self):
        baseline = summarize([
            {"severity": "WARN"},
            {"severity": "ERROR"},
        ])
        observation = summarize([
            {"severity": "ERROR"},
            {"severity": "ERROR"},
            {"severity": "ERROR"},
        ])
        status, reason = classify(baseline, observation)
        self.assertEqual(status, "DEGRADED")
        self.assertIn("increased", reason)

    def test_no_errors_are_healthy(self):
        baseline = summarize([{"severity": "INFO"}])
        observation = summarize([{"severity": "INFO"}])
        status, reason = classify(baseline, observation)
        self.assertEqual(status, "HEALTHY")


if __name__ == "__main__":
    unittest.main()
