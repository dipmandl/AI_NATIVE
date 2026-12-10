import os
from datetime import datetime, timezone


def collect_aws_logs(config, service, start_time, end_time):
    aws = config["aws"]
    try:
        import boto3
    except ImportError as exc:
        raise RuntimeError("AWS support requires boto3.") from exc

    region = aws.get("region") or os.getenv("AWS_REGION") or os.getenv("AWS_DEFAULT_REGION")
    if not region:
        raise RuntimeError("Configure aws.region or AWS_REGION.")

    log_group = aws.get("log_group")
    if not log_group:
        raise RuntimeError("Configure aws.log_group.")

    client = boto3.client("logs", region_name=region)
    kwargs = {
        "logGroupName": log_group,
        "startTime": int(start_time.timestamp() * 1000),
        "endTime": int(end_time.timestamp() * 1000),
        "limit": int(aws.get("limit", 10000)),
    }
    if aws.get("filter_pattern"):
        kwargs["filterPattern"] = aws["filter_pattern"]

    records = []
    while True:
        response = client.filter_log_events(**kwargs)
        for event in response.get("events", []):
            timestamp = datetime.fromtimestamp(event["timestamp"] / 1000, tz=timezone.utc)
            message = event.get("message", "")
            severity = "ERROR" if "error" in message.lower() else "WARN" if "warn" in message.lower() else "INFO"
            records.append({
                "timestamp": timestamp,
                "severity": severity,
                "service": service,
                "environment": aws.get("environment", "production"),
                "message": message,
                "host": event.get("logStreamName", "unknown"),
                "logStream": event.get("logStreamName"),
                "eventId": event.get("eventId"),
            })

        token = response.get("nextToken")
        if not token or token == kwargs.get("nextToken"):
            break
        kwargs["nextToken"] = token

    return records
