import json
from datetime import datetime
from pathlib import Path


def parse_timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def read_local_logs(project_root, log_file, service=None, environment=None):
    path = Path(project_root) / log_file
    if not path.exists():
        raise FileNotFoundError(f"Local log file not found: {path}")

    records = []
    with path.open("r", encoding="utf-8") as stream:
        for line_number, line in enumerate(stream, start=1):
            if not line.strip():
                continue
            try:
                record = json.loads(line)
                record["timestamp"] = parse_timestamp(record["timestamp"])
                if service and record.get("service") != service:
                    continue
                if environment and record.get("environment") != environment:
                    continue
                records.append(record)
            except (json.JSONDecodeError, KeyError, ValueError) as exc:
                raise ValueError(f"Invalid log record at line {line_number}: {exc}") from exc
    return records
