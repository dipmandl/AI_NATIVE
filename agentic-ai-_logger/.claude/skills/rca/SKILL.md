---
name: rca
description: 'Use for root-cause analysis after deployment or smoke evidence, application logs, integration failures, or release changes indicate an anomaly. Correlates evidence and ranks likely causes.'
argument-hint: '<deployment-id-or-incident-id>'
user-invocable: true
---

# Root Cause Analysis

## Activation

Load this skill only when evidence indicates an anomaly or failure. Do not run it for a normally successful deployment unless unexplained post-deployment observations remain.

A valid target ID is required:

- Deployment ID for `analyze-deployment`
- Incident ID for `investigate-production`

Stop and request clarification if scope or time range is missing.

## Evidence sources

Read only supplied evidence for `reports/<target-id>/`, including:

- `evidence.json`
- `smoke-results.json`
- Deployment status and timing
- Baseline and post-deployment logs
- Release or change evidence
- Other service and integration evidence

Do not use credentials, secrets, or sensitive values as evidence.

## Procedure

1. Build an UTC timeline from available timestamps.
2. Group repeated errors and integration failures by signature.
3. Compare smoke results with later log observations.
4. Separate deployment-related anomalies from unrelated activity.
5. Correlate temporal, logical, and empirical evidence.
6. State one or more supported hypotheses and explicitly list disproven alternatives.
7. Preserve conflicting evidence and do not discard ambiguous observations.
8. Mark the conclusion confidence as high, medium, or low.
9. Use “inconclusive” when evidence is insufficient; do not invent a cause.

## Required distinctions

- **Observation:** directly supported by evidence
- **Interpretation:** inferred from observations
- **Assumption:** not established by evidence
- **Recommendation:** a proposed next action

## Output

Write the analysis only to:

`reports/<target-id>/06-root-cause-analysis.md`

The file must contain:

- Executive conclusion
- Incident or deployment scope
- Timeline in UTC
- Primary and alternate hypotheses
- Supporting evidence
- Conflicting evidence
- Disproven alternatives
- Contributing factors
- Confidence rating
- Explicit unknowns
- Evidence citations using local filenames and line or record references

Do not write RCA output outside the report directory.
