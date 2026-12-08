---
description: Run the complete production incident investigation pipeline
argument-hint: "<incident-id and description>"
allowed-tools: Read, Write, Bash, Glob, Grep, Task
---

# Investigate Production Incident

Use the Orchestrator agent to manage the end-to-end investigation.

Request:
$ARGUMENTS

Requirements:
- Create a unique incident workspace under `.claude/investigations/<incident-id>/`.
- Execute specialist agents in pipeline order.
- Pass artifact paths and a shared evidence context between agents.
- Continue only when an agent has enough evidence; otherwise mark blocked and explain why.
- Produce final Markdown report at `08-report.md`.
- Return the investigation status and report path.
