---
description: Analyze a completed Jenkins deployment and create a health/regression report
argument-hint: "<deployment-id>"
allowed-tools: Read, Write, Bash, Glob, Grep, Task
---

# Analyze Completed Deployment

Deployment request:
$ARGUMENTS

Requirements:
- Read deployment metadata and the evidence package at `reports/<deployment-id>/evidence.json`.
- Read deterministic smoke evidence from `reports/<deployment-id>/smoke-results.json`.
- Do not run smoke tests. Analyze their supplied pass/fail status and failed test details.
- Read local logs from `logs/application.jsonl` unless the evidence package selects Azure.
- Write every artifact, including `01-investigation-status.md`, only under `reports/<deployment-id>/`.
- Record deployment completion time in UTC.
- Compare baseline and post-deployment evidence.
- Invoke Deployment Agent, Log Analyzer, and Change Analyzer in sequence.
- Invoke RCA Agent and Solution Agent only when smoke status is FAIL or the logs show an anomaly (see orchestrator routing); otherwise skip them and do not create `06` or `07`.
- Always invoke Report Agent last.
- Server-health evidence is host evidence only until production metrics are connected.
- Keep credentials and secret values out of artifacts.
- Produce `reports/<deployment-id>/08-report.md`.
- If evidence is unavailable, mark the analysis blocked and explain the missing source.
