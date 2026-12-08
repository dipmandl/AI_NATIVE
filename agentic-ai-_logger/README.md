# Production Deployment and Log Analysis Pipeline

This project validates deployments after Jenkins completes deployment, runs smoke tests, analyzes local or Azure-ready application evidence, and generates Markdown reports.

## Pipeline

```mermaid
flowchart LR
    A[Jenkins deployment completes] --> B[Capture deployment details]
    B --> C[Run smoke tests]
    C --> D[Read local logs or Azure adapter]
    D --> E[Compare baseline and observation windows]
    E --> F[Correlate deployment, smoke, logs, and changes]
    F --> G[Generate remediation recommendations]
    G --> H[Publish Markdown report]
```

## Agent sequence

1. Orchestrator
2. Deployment Agent
3. Log Analyzer
4. Change Analyzer
5. RCA Agent
6. Solution Agent
7. Report Agent

Smoke-test evidence is supplied by Jenkins and correlated by the agent pipeline.

## Run with local logs

```powershell
"C:/Program Files/Python313/python.exe" src/analyze.py `
  --deployment-id demo-deployment-1 `
  --service checkout-api `
  --environment production `
  --current-version 7.4.2 `
  --previous-version 7.4.1 `
  --deployment-completed-at 2026-12-08T14:05:00Z `
  --smoke-status PASS `
  --smoke-summary "Health and checkout smoke tests passed" `
  --provider local
```

Log records are read from `logs/application.jsonl`. Reports are written to `reports/<deployment-id>/08-report.md`.

## Azure readiness

Azure integration is optional until credentials and Log Analytics details are available.

Configure `config/pipeline.json`:

```json
{
  "provider": "azure",
  "azure": {
    "enabled": true,
    "workspace_id": "<WORKSPACE-ID>",
    "application_table": "AppTraces",
    "container_table": "ContainerLogV2"
  }
}
```

Set Azure secrets through environment variables or Jenkins credentials:

- `AZURE_TENANT_ID`
- `AZURE_CLIENT_ID`
- `AZURE_CLIENT_SECRET`

Azure packages are intentionally optional and listed in `requirements.txt`.

## Jenkins

The example `examples/Jenkinsfile` includes deployment, deployment metadata, smoke-test, log-analysis, and report publication stages. Replace placeholder deployment and smoke-test commands with your real Jenkins jobs.

## Removed from the MVP

The following are deferred because they do not yet have verified sources:

- Generic HTTP log API configuration
- Prometheus/metrics integration
- Infrastructure collector configuration
- Jira and Slack publishing configuration
- Incident API automation

The incident pipeline remains available as a Markdown workflow, but real-time incident automation is not part of the current executable MVP.
