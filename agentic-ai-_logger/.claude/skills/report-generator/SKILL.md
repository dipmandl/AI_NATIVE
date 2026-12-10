---
name: report-generator
description: 'Use to generate the final traceable Markdown report for every completed deployment or production incident using artifacts under reports/<target-id>/. Separates facts, interpretations, assumptions, and recommendations.'
argument-hint: '<deployment-id-or-incident-id>'
user-invocable: true
disable-model-invocation: false
---

# Report Generator

## Activation

Load this skill for every completed deployment or incident analysis, including successful deployments and inconclusive investigations.

A valid target ID is required:

- Deployment ID for `analyze-deployment`
- Incident ID for `investigate-production`

## Evidence sources

Read all available supplied artifacts under:

`reports/<target-id>/`

The following are optional where no anomaly or RCA occurred:

- `06-root-cause-analysis.md`
- `07-remediation-plan.md`

Core evidence may include:

- `evidence.json`
- `smoke-results.json`
- Deployment summary
- Log-analysis output
- Change-impact output
- RCA output
- Remediation output

Do not discard conflicting evidence or source details. Never include credentials or sensitive values.

## Procedure

1. Determine scope and preserve deployment or incident timestamps in UTC.
2. Summarize deployment status and smoke-test outcome.
3. Summarize baseline-to-post-deployment log findings, including unknowns.
4. Summarize integration and service observations outside smoke coverage.
5. Include change-impact findings only if supplied or confirmed.
6. Include RCA and remediation sections only when their artifact files exist.
7. Clearly label verified observations, interpretations, assumptions, and recommendations.
8. State overall confidence as high, medium, or low.
9. List evidence references and unresolved gaps.
10. Keep the report concise, neutral, and operator-focused.

## Required report sections

1. Executive summary
2. Scope and timeline
3. Deployment findings
4. Smoke-test findings
5. Post-deployment log findings
6. Integration and service findings
7. Change impact, if available
8. Root-cause analysis, if available
9. Remediation plan, if available
10. Evidence, assumptions, and gaps
11. Confidence assessment

## Output

Write the final report only to:

`reports/<target-id>/08-report.md`

Do not write report output outside the report directory.

For successful deployments, the report may be concise. Do not create RCA or remediation files unless those skills were activated and evidence supported them.
