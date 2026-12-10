# Deployment Summary — dashboard-20261209

## Deployment Metadata

| Field | Value |
|---|---|
| Deployment ID | dashboard-20261209 |
| Service | product-release-dashboard |
| Environment | production |
| Previous version | v1.0.0 |
| Current version | v1.1.0 |
| Deployment completed at | **2026-12-09T11:51:07Z** |
| Smoke test completed at | 2026-12-09T11:51:07Z |
| Smoke test outcome | **FAIL** |

## Server Health (host evidence only — production metrics not connected)

| Metric | Value |
|---|---|
| Base URL | http://127.0.0.1:4173 |
| Server responsive | Yes |
| Platform | win32 |
| CPU count | 20 |
| Load average (1/5/15 min) | 0 / 0 / 0 |
| Free memory | ~10.8 GB |
| Total memory | ~31.7 GB |

> **Assumption (confidence: high)**: Load averages are sourced from the host at time of evidence
> collection. Zero load values are consistent with a Windows host (Windows does not populate POSIX
> load average); they do not indicate system stress.

## Log-observed Deployment Start

The application log records the final pre-smoke server start at:

```
2026-12-09T11:51:07.586473Z  INFO  server  Local dashboard server started  baseUrl=http://127.0.0.1:4173
```

This timestamp matches the `deploymentCompletedAt` field in evidence.json, confirming the server
restarted as part of the v1.1.0 deployment.

## HTTP Asset Delivery at Deployment Time

| Timestamp (UTC) | Method | Resource | Status |
|---|---|---|---|
| 2026-12-09T11:51:07.805Z | GET | / | 200 |
| 2026-12-09T11:51:08.014Z | GET | / | 200 |
| 2026-12-09T11:51:08.025Z | GET | /script.js | 200 |

> `styles.css` was not fetched during the deployment-time smoke run; this is consistent with
> browser caching (304 Not Modified) from earlier runs at 10:46 and 11:16. The asset itself was
> confirmed served with 200 in those prior runs.
