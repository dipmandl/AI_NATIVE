# Production Deployment and Incident Pipeline

## Objective
Validate completed deployments with smoke tests, analyze post-deployment logs, correlate root causes, recommend remediation, and generate a traceable report. Support deeper incident investigation when an incident is raised.

## Modes
- `investigate-production`: investigate an existing incident.
- `analyze-deployment`: analyze a completed deployment using baseline and post-deployment observations.

## Deployment Pipeline
1. Jenkins deploys the application and runs deterministic smoke tests.
2. Jenkins writes smoke and deployment evidence into `reports/<deployment-id>/`.
3. Orchestrator validates scope and creates the agent analysis workspace.
4. Deployment Agent records deployment status and timing.
5. Log Analyzer compares baseline and post-deployment logs.
6. Change Analyzer compares the previous and current releases.
7. RCA Agent correlates smoke evidence, logs, deployment, and release evidence.
8. Solution Agent recommends containment, rollback, or permanent fixes.
9. Report Agent publishes the final report.

## Incident Pipeline
Use the same evidence pipeline when an incident is raised, with a custom incident time range instead of deployment baseline windows.

## Rules
- Use only supplied evidence and clearly label assumptions.
- Separate observations, interpretations, and recommendations.
- Never discard conflicting evidence.
- Keep credentials and sensitive values out of reports.
- Preserve timestamps and use UTC unless evidence specifies otherwise.
- Assign confidence: high, medium, or low.
- Stop and request clarification when required incident scope or time range is missing.

## Artifact Contract
Write each investigation result to `.claude/investigations/<incident-id>/` with stable filenames:
- `01-investigation-status.md`
- `02-deployment-summary.md`
- `03-error-analysis.md`
- `04-smoke-test-results.md`
- `05-change-impact.md`
- `06-root-cause-analysis.md`
- `07-remediation-plan.md`
- `08-report.md`

## Commands
- Run `/investigate-production <incident description>` for incident investigation.
- Run `/analyze-deployment <deployment-id>` after a Jenkins deployment completes.
