# Deployment Summary — dashboard-20261209

## Metadata

| Field               | Value                              |
|---------------------|------------------------------------|
| Deployment ID       | dashboard-20261209                 |
| Service             | product-release-dashboard          |
| Previous version    | v1.0.0                             |
| Current version     | v1.1.0                             |
| Environment         | production                         |
| Deployment completed| **2026-12-10T09:08:37Z** (UTC)     |
| Smoke test status   | **FAIL**                           |

## Server Health (host evidence only — production metrics not connected)

| Metric              | Value                               |
|---------------------|-------------------------------------|
| Base URL            | http://127.0.0.1:4173               |
| Responsive          | Yes                                 |
| Host platform       | win32                               |
| CPU count           | 20                                  |
| Load average        | 0 / 0 / 0                           |
| Free memory         | 11.93 GB / 31.68 GB total           |

The server responded to HTTP requests and served static assets successfully at deployment time. CPU and memory metrics indicate no resource pressure.

## Deployment Timeline (from application.jsonl)

| Timestamp (UTC)             | Event                                         |
|-----------------------------|-----------------------------------------------|
| 2026-12-10T09:08:37.805Z    | Server started at http://127.0.0.1:4173       |
| 2026-12-10T09:08:37.941Z    | GET / → 200                                   |
| 2026-12-10T09:08:38.339Z    | GET /script.js → 200                          |
| 2026-12-10T09:08:38.471Z    | WARN: validation_error — team name required   |
| 2026-12-10T09:08:38.735Z    | INFO: Release note created (Smoke API v9.9.1) |
| 2026-12-10T09:08:39.185Z    | ERROR: /api/release/edit → 503                |
| 2026-12-10T09:08:39.262Z    | ERROR: /api/release/delete → 503              |

The smoke test runner exercised the full create/edit/delete flow immediately after server start. Static asset serving (HTML, JS) was healthy. The two 503 errors are the direct cause of the smoke test failure.
