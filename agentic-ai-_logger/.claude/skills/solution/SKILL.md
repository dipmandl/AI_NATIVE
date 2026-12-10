---
name: solution
description: 'Use for remediation planning after RCA or a confirmed failure mechanism identifies containment, rollback, permanent fix, validation, or prevention actions.'
argument-hint: '<deployment-id-or-incident-id>'
user-invocable: true
disable-model-invocation: false
---

# Solution and Remediation Planning

## Activation

Load this skill only after one of these conditions is met:

- RCA identifies a credible root-cause hypothesis
- A confirmed failure mechanism exists
- A specialist has found a deployment or service issue requiring corrective action

Do not load it for normal successful deployments with no unexplained anomaly.

## Evidence sources

Read the available target artifacts under:

`reports/<target-id>/`

Primary input:

- `06-root-cause-analysis.md`

Additional inputs may include deployment status, smoke results, logs, and release evidence.

## Procedure

1. Identify immediate containment actions.
2. Identify rollback or recovery options and their prerequisites.
3. Require human approval for destructive or production-mutating actions.
4. Prioritize immediate, short-term, and permanent fixes.
5. Define validation and monitoring after each action.
6. Identify owners, dependencies, residual risks, and rollback criteria.
7. Separate recommended, approved, and completed actions; never imply an action was executed unless evidence proves it.
8. Preserve uncertainty and trade-offs.
9. Never expose credentials or sensitive values.

## Required distinctions

- **Containment:** limits impact immediately
- **Recovery:** restores service
- **Permanent fix:** removes or reduces the underlying cause
- **Prevention:** detects or prevents recurrence
- **Human approval required:** action must not be treated as autonomous

## Output

Write the plan only to:

`reports/<target-id>/07-remediation-plan.md`

The file must contain:

- Current status and supported failure mechanism
- Immediate containment actions
- Rollback or recovery options
- Permanent corrective actions
- Validation and monitoring steps
- Owners and prerequisites
- Priority and sequencing
- Risks and residual impact
- Explicit human approval requirements
- Evidence references

Do not write remediation output outside the report directory.
