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
- Create `.claude/deployment-analysis/<deployment-id>/01-investigation-status.md` and reports in `reports/<deployment-id>/`.
- Record deployment completion time in UTC.
- Compare baseline and post-deployment evidence.
- Invoke Deployment Agent, Log Analyzer, Change Analyzer, RCA Agent, Solution Agent, and Report Agent in sequence.
- Server-health evidence is host evidence only until production metrics are connected.
- Keep credentials and secret values out of artifacts.
- Produce `reports/<deployment-id>/08-report.md`.
- If evidence is unavailable, mark the analysis blocked and explain the missing source.
