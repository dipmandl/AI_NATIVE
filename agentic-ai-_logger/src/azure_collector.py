import os
from datetime import datetime


def collect_azure_logs(config, service, start_time, end_time):
    azure = config["azure"]
    if not azure.get("enabled"):
        raise RuntimeError("Azure integration is disabled. Set azure.enabled=true in config/pipeline.json.")

    try:
        from azure.identity import ClientSecretCredential
        from azure.monitor.query import LogsQueryClient
    except ImportError as exc:
        raise RuntimeError("Azure support requires azure-identity and azure-monitor-query.") from exc

    tenant_id = os.getenv(azure["tenant_id_env"])
    client_id = os.getenv(azure["client_id_env"])
    client_secret = os.getenv(azure["client_secret_env"])
    workspace_id = azure["workspace_id"]

    missing = [name for name, value in (
        (azure["tenant_id_env"], tenant_id),
        (azure["client_id_env"], client_id),
        (azure["client_secret_env"], client_secret),
    ) if not value]
    if missing:
        raise RuntimeError("Missing Azure environment variables: " + ", ".join(missing))
    if workspace_id.startswith("<"):
        raise RuntimeError("Configure azure.workspace_id in config/pipeline.json.")

    credential = ClientSecretCredential(tenant_id, client_id, client_secret)
    client = LogsQueryClient(credential)

    timestamp_field = azure["timestamp_field"]
    service_field = azure["service_field"]
    table = azure["application_table"]
    message_field = azure["message_field"]

    start = start_time.isoformat().replace("+00:00", "Z")
    end = end_time.isoformat().replace("+00:00", "Z")
    query = f'''{table}
| where {timestamp_field} between (datetime("{start}") .. datetime("{end}"))
| where {service_field} == "{service}"
| project {timestamp_field}, SeverityLevel, {message_field}, ExceptionType
| order by {timestamp_field} asc'''

    result = client.query_workspace(workspace_id, query, timespan=(start_time, end_time))
    records = []
    if not result.tables:
        return records

    table_result = result.tables[0]
    columns = [column.name for column in table_result.columns]
    for row in table_result.rows:
        item = dict(zip(columns, row))
        timestamp = item.get(timestamp_field)
        if isinstance(timestamp, datetime):
            parsed_timestamp = timestamp
        else:
            parsed_timestamp = datetime.fromisoformat(str(timestamp).replace("Z", "+00:00"))
        records.append({
            "timestamp": parsed_timestamp,
            "severity": str(item.get("SeverityLevel", "INFO")),
            "service": service,
            "environment": "production",
            "message": str(item.get(message_field, "")),
            "exception": item.get("ExceptionType") or None,
        })
    return records
