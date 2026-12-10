# Agentic Production Deployment and Incident Pipeline

A post-deployment pipeline that validates a release, analyses application logs, finds the likely root cause, recommends a fix, writes a traceable report, and opens a Jira ticket when something is wrong. Jenkins runs the deterministic parts (deploy, smoke tests). Claude Code agents and skills do the reasoning. Hooks, a rule-based validator and golden evals keep the agent output honest.

- [1. Big picture](#1-big-picture)
- [2. Repository layout](#2-repository-layout)
- [3. What happens in one run](#3-what-happens-in-one-run)
- [4. Components in detail](#4-components-in-detail)
- [5. Guardrails, evaluation and observability](#5-guardrails-evaluation-and-observability)
- [6. Jira integration](#6-jira-integration)
- [7. Configuration reference](#7-configuration-reference)
- [8. Run it locally](#8-run-it-locally)
- [9. Jenkins integration](#9-jenkins-integration)
- [10. Troubleshooting](#10-troubleshooting)
- [11. Concept map and known limitations](#11-concept-map-and-known-limitations)

---

## 1. Big picture

```mermaid
flowchart TD
    subgraph Jenkins["Jenkins (deterministic)"]
        A[Deploy] --> B[Capture deployment details<br/>ID + UTC time]
        B --> C[Smoke test<br/>Playwright]
        C --> D[(reports/ID/<br/>smoke-results.json<br/>evidence.json)]
    end

    subgraph Agents["Claude Code (reasoning)"]
        E["scripts/run-agents.js<br/>claude --print /analyze-deployment ID"]
        F[Orchestrator]
        G[Deployment Agent<br/>02 + 04]
        H[Log Analyzer<br/>03]
        I[Change Analyzer<br/>05]
        J{Anomaly?}
        K[RCA skill/agent<br/>06]
        L[Solution skill/agent<br/>07]
        M[Report Agent<br/>08]
        E --> F --> G --> H --> I --> J
        J -- yes --> K --> L --> M
        J -- no --> M
    end

    subgraph Gates["Gates and outputs"]
        N[Stop hook:<br/>report exists + validator --strict]
        O[Evaluate stage:<br/>validator + golden evals]
        P[Jira connector<br/>create or comment once]
        Q[Archive artifacts]
    end

    D --> E
    M --> N --> O --> P --> Q
```

Design principles:

1. **Deterministic first, LLM second.** Smoke tests, log aggregation and validation are plain code. Agents only interpret evidence.
2. **Evidence only.** Agents use what is in `reports/<id>/` and the logs. Observations, interpretations, assumptions and recommendations are kept separate. Conflicting evidence is never dropped.
3. **Conditional depth.** Log analysis always runs (smoke tests can miss integration problems). RCA and Solution run only when there is an anomaly, which saves tokens on healthy releases.
4. **Everything under `reports/<id>/`.** Agents, skills and hooks may not write elsewhere.
5. **Checked, not trusted.** Hooks and a rule-based validator verify the artifact contract on every run.

---

## 2. Repository layout

```text
CLAUDE.md                      Project rules, pipeline and artifact contract (loaded by Claude Code)
README.md                      This file
package.json                   npm scripts (analyze, pipeline:*, agents, evals, jira:ticket)
requirements.txt               Optional Azure/AWS Python packages
server.py                      Sample app: Release Notes dashboard + log writer (logs/application.jsonl)
product_release_dashboard/     Static front end that the smoke tests exercise
config/pipeline.json           Provider, analysis windows, Jira defaults
.env.example                   Template for local secrets (copy to .env, never commit)

.claude/
  settings.json                Hooks: PostToolUse, SubagentStop, Stop
  agents/                      1_orchestrator, 2_deployment-agent, 3_log-analyzer,
                               5_change-analyzer, 6_rca-agent, 7_solution-agent, 8_report-agent
  commands/                    /analyze-deployment, /investigate-production
  skills/                      rca, solution, report-generator (SKILL.md each)
  scripts/log-event.js         Telemetry hook (agent-events.jsonl)
  scripts/verify-final-report.js  Stop gate: report exists, validator, Jira

scripts/
  run-deployment-analysis.js   Smoke tests -> evidence; then runs the agents and (optionally) fallback + Jira
  run-agents.js                Runs `claude --print`, parses result, writes run-metrics.json
  run-pipeline.ps1             Windows wrapper that sets env vars and calls the script above
  run-jira-ticket.ps1          Windows wrapper for the Jira connector

src/
  analyze.py                   Deterministic baseline-vs-observation log analyser + report (also the fallback)
  local_collector.py           Reads logs/application.jsonl
  azure_collector.py           Azure Log Analytics (optional)
  aws_collector.py             AWS CloudWatch Logs (optional)
  jira_connector.py            Create/comment Jira issue, idempotent per deployment
  report_validator.py          Rule-based artifact/report validator

evals/
  run_evals.py                 Scores golden cases against reports/
  cases/*.json                 Golden cases (healthy, failed smoke)

tests/                         Unit tests (analyzer, validator, Jira connector)
examples/Jenkinsfile           Example Jenkins pipeline
reports/<id>/                  All run output (see section 4.8)
```

---

## 3. What happens in one run

Example: deployment `product-release-dashboard-1.0.1-42`.

| # | Step | Who | Reads | Writes |
|---|------|-----|-------|--------|
| 1 | Deploy the application | Jenkins | - | - |
| 2 | Capture deployment ID and completion time (UTC) | Jenkins | - | env vars `DEPLOYMENT_ID`, `DEPLOYMENT_COMPLETED_AT` |
| 3 | Run smoke tests (Playwright, headless Chromium) | `npm run analyze` with `SMOKE_ONLY=1` | the running app | `smoke-results.json`, `evidence.json` |
| 4 | Start the agent analysis | `node scripts/run-agents.js <id>` | `evidence.json` | `run-metrics.json` (at the end) |
| 5 | `/analyze-deployment <id>` is expanded; Orchestrator plans the run | Orchestrator agent | evidence, smoke results | `01-investigation-status.md` |
| 6 | Deployment Agent records timing/status and the smoke results | Deployment Agent | evidence, `smoke-results.json` | `02-deployment-summary.md`, `04-smoke-test-results.md` |
| 7 | Log Analyzer compares the 30 min before vs 30 min after deployment | Log Analyzer | application logs (and optionally `src/analyze.py` output) | `03-error-analysis.md` |
| 8 | Change Analyzer compares previous and current release | Change Analyzer | supplied release info | `05-change-impact.md` |
| 9 | Orchestrator routes: anomaly or healthy | Orchestrator | steps 6-8 | routing decision in `01-...` |
| 10 | If anomaly: RCA then Solution | RCA Agent + `rca` skill, Solution Agent + `solution` skill | all earlier artifacts | `06-root-cause-analysis.md`, `07-remediation-plan.md` |
| 11 | Final report | Report Agent + `report-generator` skill | all artifacts | `08-report.md` |
| 12 | Stop hook: report exists? validator `--strict`? Jira | `verify-final-report.js` | reports | `eval-result.json`, `agent-events.jsonl` |
| 13 | Run metrics appended to the report | `run-agents.js` | hook events + CLI JSON | `run-metrics.json`, "Pipeline Run" section in `08-report.md` |
| 14 | Evaluate stage | `report_validator.py`, `run_evals.py` | reports | `eval-result.json` |
| 15 | Jira ticket stage | `jira_connector.py` | report + evidence | Jira issue/comment, `jira` key in `evidence.json` |
| 16 | Archive | Jenkins | reports | build artifacts |

A smoke-test failure does **not** stop the pipeline. The failure is evidence: the agents analyse it, run RCA and Solution, and Jira is notified.

---

## 4. Components in detail

### 4.1 Sample application and smoke tests

`server.py` serves the Release Notes dashboard from `product_release_dashboard/` and writes JSON log lines to `logs/application.jsonl`. The edit and delete endpoints deliberately return HTTP 503 so the pipeline has a real failure to detect.

`scripts/run-deployment-analysis.js` starts the app (provider `local`) and runs 7 Playwright checks: dashboard loads, form visible, team name required, release can be created, edit failure detected, delete failure detected, and no unexpected console or network errors. Result: `smoke-results.json` with `status` `PASS` or `FAIL`, per-test results and browser evidence.

With `SMOKE_ONLY=1` (Jenkins) the script stops after writing evidence. It exits successfully even when tests fail, so the failure reaches the agents.

### 4.2 Evidence package

`reports/<id>/evidence.json` is the single handoff from Jenkins to the agents:

| Field | Meaning |
|-------|---------|
| `mode` | `analyze-deployment` |
| `deploymentId`, `deploymentCompletedAt` | Identity and UTC time (the pivot for log windows) |
| `service`, `environment` | What was deployed and where |
| `currentVersion`, `previousVersion` | Release pair for change analysis |
| `smokeTests` | Full smoke result (status, summary, tests, browser evidence) |
| `evidencePaths` | Where the smoke results and local logs are |
| `serverHealth` | CPU count, load, memory of the runner. This is the **test host**, not production health |
| `jira` | Added later by the Jira connector |

### 4.3 Log analysis

Log source is selected by `provider` in `config/pipeline.json` (or `LOG_PROVIDER`):

| Provider | Source | Credentials |
|----------|--------|-------------|
| `local` | `logs/application.jsonl` (JSON lines with `timestamp`, `severity`, `service`, `environment`, `message`, optional `exception`) | none |
| `azure` | Log Analytics (`AppTraces`, `ContainerLogV2`) | `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` |
| `aws` | CloudWatch Logs (`filter_log_events`) | standard AWS credentials, `AWS_REGION` |

Windows come from `analysis` in the config: 30 minutes before (baseline) and 30 minutes after (observation) the deployment time.

`src/analyze.py` summarises each window (record count, severity counts, top 10 exceptions, top 10 messages) and classifies:

| Status | Condition |
|--------|-----------|
| `FAILED_SMOKE_TEST` | smoke status is `FAIL` (overrides the rest) |
| `DEGRADED` | more `ERROR` records after than before (including new errors from a clean baseline) |
| `NEEDS_REVIEW` | errors present but not increased |
| `HEALTHY` | no errors |

This is also the deterministic fallback when the agents cannot run (see 4.9).

### 4.4 Agents (`.claude/agents/`)

Each agent is a Markdown file with a `description`, an allowed `tools` list and a single responsibility. They run as sub-agents, so each one has its own context window and only the artifact files travel between them.

| Agent | Responsibility | Writes | Runs |
|-------|----------------|--------|------|
| `orchestrator` | Normalises scope, sequences agents, applies the routing rule, tracks state | `01-investigation-status.md` | always |
| `deployment-agent` | Deployment timeline and status; turns `smoke-results.json` into a readable summary | `02-deployment-summary.md`, `04-smoke-test-results.md` | always |
| `log-analyzer` | Error timeline, normalised exception types, frequency/sequence patterns, redaction notes | `03-error-analysis.md` | always |
| `change-analyzer` | Release diff, blast radius, rollback considerations | `05-change-impact.md` | always |
| `rca-agent` | Causal chain (5 Whys), primary hypothesis, contributing factors, disproven alternatives, confidence | `06-root-cause-analysis.md` | anomaly only |
| `solution-agent` | Immediate, containment, permanent fixes, validation steps, prevention | `07-remediation-plan.md` | anomaly only |
| `report-agent` | Final report; triggers Jira only for a confirmed issue | `08-report.md` | always |

**Routing rule (orchestrator).** An anomaly exists if any of these hold: smoke status is `FAIL`; post-deployment `ERROR`/`CRITICAL` count rose versus baseline; a new exception type appeared; the Log Analyzer reports an integration failure. Otherwise RCA and Solution are skipped, `06` and `07` are not created, and the skip is recorded in `01-investigation-status.md`.

```mermaid
flowchart LR
    S[Smoke FAIL?] --> X{Any anomaly signal}
    E[Errors up vs baseline?] --> X
    N[New exception type?] --> X
    I[Integration failure in logs?] --> X
    X -- yes --> R[RCA -> Solution -> Report]
    X -- no --> P[Report only]
```

### 4.5 Skills (`.claude/skills/`)

Skills are reusable procedures with a strict activation condition, evidence list, procedure and output location. Their descriptions are what lets Claude load them only when relevant.

| Skill | Activate when | Writes |
|-------|---------------|--------|
| `rca` | evidence shows an anomaly or failure | `reports/<id>/06-root-cause-analysis.md` |
| `solution` | RCA found a credible cause, or a failure mechanism is confirmed | `reports/<id>/07-remediation-plan.md` |
| `report-generator` | every completed run, including healthy ones | `reports/<id>/08-report.md` |

The report contains: executive summary, scope and timeline, deployment, smoke and log findings, integration findings, change impact, RCA and remediation if present, evidence/assumptions/gaps, and a confidence rating (high, medium, low).

### 4.6 Slash commands (`.claude/commands/`)

| Command | Use |
|---------|-----|
| `/analyze-deployment <deployment-id>` | Analyse a completed Jenkins deployment from its evidence package |
| `/investigate-production <incident-id and description>` | Same pipeline for an incident with a custom time range. If scope or time range is missing, the pipeline stops and asks |

### 4.7 Hooks (`.claude/settings.json`)

Hooks are code that Claude Code runs on events, so checks do not depend on the model remembering them.

| Event | Script | Purpose |
|-------|--------|---------|
| `PostToolUse` (`Task`, `Skill`, `Write`, `Edit`) | `log-event.js` | Record which agents and skills ran and which files were written. Flags any write outside `reports/<id>/` |
| `SubagentStop` | `log-event.js` | Record sub-agent completion |
| `Stop` | `log-event.js`, then `verify-final-report.js` | Blocks finishing if evidence exists without `08-report.md`, or if `report_validator.py --strict` fails. Then runs the Jira connector once and logs the result |

`log-event.js` is active only when `DEPLOYMENT_ID` is set (pipeline runs), writes names and paths only (no tool inputs or outputs), and never blocks. `verify-final-report.js` works on Windows and Linux and decides the current target from `DEPLOYMENT_ID` (or the newest report folder in the last hour).

### 4.8 Artifact contract (`reports/<id>/`)

| File | Created by | When |
|------|-----------|------|
| `smoke-results.json`, `evidence.json` | Jenkins/script | always |
| `01-investigation-status.md` | Orchestrator | always |
| `02-deployment-summary.md` | Deployment Agent | always |
| `03-error-analysis.md` | Log Analyzer | always |
| `04-smoke-test-results.md` | Deployment Agent | always |
| `05-change-impact.md` | Change Analyzer | always |
| `06-root-cause-analysis.md` | RCA | anomaly only |
| `07-remediation-plan.md` | Solution | anomaly only |
| `08-report.md` | Report Agent | always |
| `08-report.html` | `run-agents.js` and Stop hook | standalone browser-friendly copy of `08-report.md`, always |
| `agent-events.jsonl` | hooks | pipeline runs |
| `run-metrics.json` | `run-agents.js` | every run |
| `eval-result.json` | validator | every validation |

### 4.9 Fallback mode

If the agent run fails, `run-deployment-analysis.js` stops with the reason. Set `ALLOW_FALLBACK=1` to generate a deterministic report with `src/analyze.py` instead. A fallback report has only `08-report.md`, so `--strict` validation will (correctly) fail. Use it to keep a basic report during an outage, not as a replacement for the agents.

---

## 5. Guardrails, evaluation and observability

### 5.1 Guardrails

| Guardrail | Where |
|-----------|-------|
| Evidence only; label assumptions; keep conflicting evidence | `CLAUDE.md`, agents, skills |
| No credentials or sensitive values in artifacts | `CLAUDE.md`; validator secret scan; `.env` ignored by Git |
| Outputs only under `reports/<id>/` | `CLAUDE.md`, skills, hook flag, validator check |
| Stop and ask when scope/time range is missing | commands, skills |
| RCA/Solution skipped on healthy runs | orchestrator routing, validator |
| Human approval for rollback, production config change, scaling or traffic changes, dependency remediation | report "Human-Approval Required" section |
| Report must exist before the run can finish | Stop hook |
| One Jira ticket per deployment | idempotent connector |

### 5.2 Evaluation (rule-based, no LLM cost)

`src/report_validator.py reports/<id> [--strict] [--write]` checks:

- `08-report.md` exists, is not trivially short, has an executive summary, evidence/gaps and confidence sections, and states high, medium or low confidence
- UTC timestamps are present (warning)
- no secret patterns (Atlassian token, AWS key, private key, bearer token, `token=...` style assignments) in any `.md`, `.json` or `.jsonl` file
- `--strict`: artifacts `01`-`05` exist; `06`/`07` exist for anomalies and are absent for healthy runs
- nothing under `.claude/investigations/` or `.claude/deployment-analysis/`
- optional expectations from a case file (`status`, `rca`, `solution`, `must_contain`, `must_not_contain`)

`evals/run_evals.py` scores every `evals/cases/*.json` against the matching `reports/<target_id>/`:

```bash
python evals/run_evals.py                 # skip cases whose report folder is missing
python evals/run_evals.py --require-all   # missing folder = failure
python evals/run_evals.py --strict        # also require 01-05 (use for real agent runs)
```

A case is a small JSON file:

```json
{
  "description": "Healthy deployment: RCA and Solution must be skipped",
  "target_id": "local-server-demo",
  "expect": { "status": "HEALTHY", "rca": false, "solution": false }
}
```

Add a new case whenever you see a wrong or surprising agent output. Over time this becomes your regression suite for prompt, skill and model changes.

Unit tests: `python -m unittest tests.test_analyze tests.test_report_validator tests.test_jira_connector`.

### 5.3 Observability

Per run, in `reports/<id>/`:

- `agent-events.jsonl` - one JSON line per event: timestamp, event, tool, agent, skill, file written, `outsideReports` flag, plus Stop-gate results (validator pass/fail, Jira status).
- `run-metrics.json` - mode (`agents` or `fallback`), success, duration, turns, cost, token usage, model, session ID, and the summarised hook telemetry (agents invoked, skills invoked, writes outside `reports/`).
- "Pipeline Run" section appended to `08-report.md` with the same summary, so the report itself shows what produced it.
- `eval-result.json` - latest validator result.
- Jenkins prints one line per run: `[run-metrics] mode=agents ok=true duration=...s turns=... cost=... agents=...`.

Cost controls: `CLAUDE_MODEL` (for example a cheaper model), `CLAUDE_MAX_TURNS`, `CLAUDE_TIMEOUT_MS`.

Per-agent token and cache tracking: `run-agents.js` starts the bundled `scripts/otel-receiver.js` (Node only, no install, localhost only) and enables Claude Code OpenTelemetry for the run. `run-metrics.json` gets `tokensByAgent`, `tokenTotals` and `tokenReconciliation`, and `08-report.md` gets a per-agent table. Only token counts, model and agent name are stored in `token-usage.jsonl`. Set `CLAUDE_TOKEN_TELEMETRY=0` to disable; it is skipped if `OTEL_EXPORTER_OTLP_ENDPOINT` is already set, and the run falls back to CLI totals if no events arrive. Needs a recent Claude Code version for `agent.name`.

---

## 6. Jira integration

`src/jira_connector.py` creates or updates a Jira Cloud issue (REST v3, email + API token) only when there is an issue: `evidence.issueFound`, smoke status `FAIL`, or a report status of `DEGRADED`, `NEEDS_REVIEW`, `FAILED_SMOKE_TEST`, `FAILED`, `FAIL`, `CRITICAL` or `ERROR`.

- **De-duplication:** a label derived from the deployment ID is searched first. If a ticket exists it receives a comment, otherwise a new issue is created. Once the issue key is stored in `evidence.json` the connector skips later calls for that deployment (use `--force` to comment again).
- **Report link:** the issue URL is appended to `08-report.md` and written to `evidence.json` under `jira`.
- **Exit codes:** 0 ok/skipped, 2 missing configuration, 3 Jira API error.

Configuration precedence: process environment > `.env` > `config/pipeline.json`.

---

## 7. Configuration reference

| Setting | Where | Default / note |
|---------|-------|----------------|
| `provider` | `config/pipeline.json`, `LOG_PROVIDER` | `local`, `azure`, `aws` |
| `analysis.*_minutes_*` | `config/pipeline.json` | 30 / 30 |
| `DEPLOYMENT_ID`, `DEPLOYMENT_COMPLETED_AT` | env | set by Jenkins/wrapper |
| `CURRENT_VERSION`, `PREVIOUS_VERSION` | env | release pair |
| `SERVICE_NAME`, `ENVIRONMENT`, `APPLICATION_URL` | env | service identity; URL required for `azure`/`aws` |
| `SMOKE_ONLY` | env | `1` = stop after writing evidence |
| `PYTHON_EXECUTABLE` | env | **set to `python3` on Linux agents** (the script default is a Windows path) |
| `CLAUDE_EXECUTABLE` | env | `claude` (default) or `codemie-claude` |
| `CLAUDE_MODEL`, `CLAUDE_MAX_TURNS`, `CLAUDE_TIMEOUT_MS`, `CLAUDE_EXTRA_ARGS` | env | cost/time controls and extra CLI flags |
| `ALLOW_FALLBACK` | env | `1` = deterministic report if agents fail |
| `ANTHROPIC_API_KEY` | env / Jenkins credential | Claude authentication (API key route) |
| `JIRA_ENABLED`, `JIRA_URL`, `JIRA_PROJECT_KEY`, `JIRA_EMAIL`, `JIRA_ISSUE_TYPE`, `JIRA_RELEASE_FIELD`, `JIRA_COMPONENTS` | env / `.env` / config | Jira settings |
| `JIRA_API_TOKEN` | `.env` locally, Jenkins credential in CI | secret, never in config or reports |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | env / Jenkins credentials | Azure provider |
| `AWS_REGION` plus AWS credentials | env / Jenkins credentials | AWS provider |

---

## 8. Run it locally

**Prerequisites:** Node.js 18+, Python 3.10+, Claude Code CLI authenticated (see 8.2).

### 8.1 Setup

```powershell
npm install
npx playwright install chromium
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt   # only needed for Azure/AWS
Copy-Item .env.example .env                                      # then fill in Jira values
```

### 8.2 Authenticate Claude locally

Pick one route:

- **Anthropic API key:** `$env:ANTHROPIC_API_KEY = "<valid key>"`. An invalid key fails every agent call with `Invalid API key`. Check with `claude --print "say OK" --max-turns 1`.
- **Claude subscription login:** unset `ANTHROPIC_API_KEY` and run `claude /login`.
- **CodeMie (SSO with 2FA):** log in through the UI once, then use the wrapper: `$env:CLAUDE_EXECUTABLE = "codemie-claude"`. The wrapper passes the same arguments to Claude Code. Note that its own session hooks can return a non-zero exit code even when the run succeeded; the runner treats a parsed, non-error result as the source of truth.

### 8.3 Run

```powershell
# Full pipeline: smoke tests -> agents -> metrics -> Jira (if enabled)
.\scripts\run-pipeline.ps1 -DeploymentId test-agents-001 -CurrentVersion 1.0.1 -PreviousVersion 1.0.0

# Smoke tests + evidence only (what Jenkins does before the agent stage)
$env:SMOKE_ONLY = "1"; $env:DEPLOYMENT_ID = "test-agents-001"; npm run analyze

# Agents only, on existing evidence
node scripts/run-agents.js test-agents-001

# Validate and score
python src/report_validator.py reports/test-agents-001 --strict --write
python evals/run_evals.py

# Jira only
npm run jira:ticket -- -DeploymentId test-agents-001

# Deterministic analysis without agents
python src/analyze.py --deployment-id demo-1 --deployment-completed-at 2026-12-08T14:05:00Z --smoke-status PASS --provider local
```

### 8.4 Reading the result

1. `reports/<id>/08-report.md` - the human-readable result and the "Pipeline Run" section at its end.
2. `reports/<id>/run-metrics.json` - cost, tokens, duration, agents and skills used.
3. `reports/<id>/agent-events.jsonl` - what ran, in order.
4. `reports/<id>/eval-result.json` - did the output satisfy the contract.

---

## 9. Jenkins integration

### 9.1 Architecture in Jenkins

```mermaid
sequenceDiagram
    participant J as Jenkins job
    participant W as Workspace (checkout)
    participant C as Claude Code CLI
    participant L as Log source
    participant JR as Jira

    J->>W: checkout repo (includes .claude/, CLAUDE.md)
    J->>J: Deploy, capture ID + UTC time
    J->>W: Smoke test -> reports/ID/smoke-results.json + evidence.json
    J->>C: node scripts/run-agents.js ID (credentials injected)
    C->>W: read evidence, run orchestrator + agents + skills
    C->>L: read baseline/observation logs
    C->>W: write reports/ID/01..08 (hooks log events, Stop gate validates)
    C-->>J: JSON result (tokens, cost, turns)
    J->>W: Evaluate: validator --strict + golden evals
    J->>JR: Jira Ticket stage (token bound only here)
    J->>J: archiveArtifacts reports/**
```

### 9.2 Agent (node) prerequisites

The Jenkins agent that runs the build needs:

- Linux with `sh` (the example uses `sh` steps)
- Node.js 18+ and npm; run `npm ci`, then `npx playwright install --with-deps chromium`
- Python 3.10+ (`python3`); set `PYTHON_EXECUTABLE=python3` in the job environment, otherwise the smoke script tries a Windows path
- Claude Code CLI: `npm install -g @anthropic-ai/claude-code` (or `codemie-claude` if you use CodeMie)
- Outbound HTTPS to the Claude endpoint (or your CodeMie/LiteLLM base URL) and to Jira
- The repository checkout must contain `.claude/` and `CLAUDE.md`, because Claude Code loads agents, skills, commands, hooks and rules from the working directory

### 9.3 Authenticating Claude in Jenkins

Jenkins is headless, so any login that needs a browser or a 2FA prompt cannot run there. Use a non-interactive credential.

**Option A - Anthropic API key (recommended for CI)**

1. Create a key for a service account.
2. In Jenkins: *Manage Jenkins > Credentials > Add Credentials > Secret text*, ID `anthropic-api-key`.
3. Bind it only to the agent stage:

```groovy
stage('Agent Analysis') {
    steps {
        withCredentials([string(credentialsId: 'anthropic-api-key', variable: 'ANTHROPIC_API_KEY')]) {
            sh "node scripts/run-agents.js ${env.DEPLOYMENT_ID}"
        }
    }
}
```

Jenkins masks the value in the console. `run-agents.js` passes `--print --output-format json --permission-mode acceptEdits`, so the run is non-interactive.

**Option B - CodeMie / SSO environments (login needs 2FA in a UI)**

- The SSO login cannot be automated by Jenkins. Ask the CodeMie administrator for a non-interactive credential for CI, such as an API key or LiteLLM-style endpoint. `codemie-claude --help` lists `--provider` (`ai-run-sso`, `litellm`, `ollama`), `--base-url`, `--api-key` and `--jwt-token`.
- Store the key or token as a Jenkins *Secret text* credential, bind it in the stage, set `CLAUDE_EXECUTABLE=codemie-claude`, and pass the provider flags through `CLAUDE_EXTRA_ARGS`.
- A cached interactive SSO session on a dedicated Jenkins agent works only until the session expires, so treat it as a stop-gap.
- These CodeMie CI flags have not been verified in a Jenkins job in this project. Test with `codemie-claude --print "say OK" --max-turns 1` on the agent first.

**Security notes**

- Bind credentials only inside the stage that needs them; never `echo` them.
- Use a dedicated key with a spending limit and `CLAUDE_MAX_TURNS` as a second cap.
- `--permission-mode acceptEdits` lets the agents edit files without prompts. Run the job on a clean, ephemeral workspace.

### 9.4 Stage by stage (`examples/Jenkinsfile`)

| Stage | What it does | Fails the build when |
|-------|--------------|----------------------|
| Deploy | Placeholder for the real deploy command | deploy fails |
| Capture Deployment Details | Sets `DEPLOYMENT_COMPLETED_AT` (UTC) and `DEPLOYMENT_ID` = `<service>-<version>-<build>` | - |
| Smoke Test | `SMOKE_ONLY=1 npm run analyze`; writes smoke results and evidence | the script crashes (a failing smoke **test** does not fail the stage) |
| Agent Analysis | `node scripts/run-agents.js <id>`: runs the orchestrator, agents and skills; writes metrics | agents fail (unless `ALLOW_FALLBACK=1`) |
| Evaluate | `report_validator.py --strict --write`, then `run_evals.py` | contract violated or a golden case fails |
| Publish Report | Archives smoke/evidence JSON, `0*.md`, `run-metrics.json`, `agent-events.jsonl`, `eval-result.json` | - |
| Jira Ticket | Runs when `JIRA_ENABLED=true`; token bound from credential `jira-api-token` | Jira API error |

The example Jenkinsfile runs the agent stage without a credential binding. Add the `withCredentials` block from 9.3 and set `PYTHON_EXECUTABLE=python3` in `environment {}` for your agent.

### 9.5 Reading logs in Jenkins

There are two kinds of logs.

**Pipeline logs (what happened in the build)**

- Jenkins console output shows each stage, the agent's final message, and a `[run-metrics]` line with duration, turns, cost and agents invoked.
- Archived artifacts (build page > *Build Artifacts*): `08-report.md` first, then `run-metrics.json`, `agent-events.jsonl`, `eval-result.json`, and the numbered `01`-`07` files.
- To follow the agents' order, read `agent-events.jsonl` (each line is a tool, agent or skill event with a timestamp). `outsideReports: true` marks a write outside `reports/<id>/`.

**Application logs (what the agents analyse)**

| Provider | How the logs reach the analysis | Needed in Jenkins |
|----------|--------------------------------|-------------------|
| `local` | Reads `logs/application.jsonl` from the workspace. In the example, this is the log written by the smoke-test app instance | nothing |
| `azure` | `src/azure_collector.py` queries Log Analytics for `baseline_start .. observation_end` | Azure service principal credentials bound as `AZURE_*`, workspace ID in config, `pip install -r requirements.txt` |
| `aws` | `src/aws_collector.py` queries CloudWatch Logs for the same window | AWS credentials and `AWS_REGION`, log group in config |

For a real production service, use `azure` or `aws` so the agents read production logs rather than the smoke-test host's log. Set `provider` in `config/pipeline.json` or `LOG_PROVIDER` in the job.

### 9.6 How the whole thing works in Jenkins, in detail

1. A build starts with parameters (service, release version, previous version, environment, Jira settings).
2. **Deploy** runs. **Capture Deployment Details** records the completion time in UTC; every later window is measured from it.
3. **Smoke Test** starts the app (or targets `APPLICATION_URL`), drives it with headless Chromium, and writes `smoke-results.json` plus `evidence.json`. A failed test is recorded, not thrown.
4. **Agent Analysis** starts `claude --print` through `run-agents.js` with `DEPLOYMENT_ID` set. Claude Code loads `CLAUDE.md`, `.claude/agents`, `.claude/skills`, `.claude/commands` and `.claude/settings.json` from the workspace. The prompt invokes `/analyze-deployment <id>`.
5. The **orchestrator** runs the Deployment, Log and Change agents in order. Each reads `reports/<id>/` and writes its numbered artifact. The Log Analyzer reads the application logs for the baseline and observation windows.
6. The orchestrator applies the **routing rule**. With an anomaly, RCA and Solution run (the `rca` and `solution` skills are loaded only now). Without one, they are skipped.
7. The **Report Agent** loads `report-generator` and writes `08-report.md`.
8. Throughout, **hooks** record events. When Claude tries to finish, the **Stop hook** checks that `08-report.md` exists and runs the strict validator; if either fails, Claude is told to fix it before finishing. The hook then tries Jira (it will report `BLOCKED` in the agent stage, because the Jira token is bound only to the Jira stage, and that is expected).
9. `run-agents.js` reads Claude's JSON result (tokens, cost, turns), summarises the hook events, writes `run-metrics.json`, and appends the "Pipeline Run" section to the report.
10. **Evaluate** runs the validator and golden evals again as a build gate.
11. **Publish Report** archives the artifacts.
12. **Jira Ticket** (if enabled and an issue was found) creates or comments on exactly one ticket and links it in the report.

### 9.7 Failure behaviour

| Situation | Result |
|-----------|--------|
| Smoke tests fail | Evidence is written; agents run RCA and Solution; report status `FAILED_SMOKE_TEST`; Jira ticket created |
| Healthy release | Agents skip RCA/Solution; `06`/`07` absent; no Jira ticket; the build stays green if the validator passes |
| Claude auth invalid | Agent stage fails with `Invalid API key` or `Not logged in`; no fallback unless `ALLOW_FALLBACK=1` |
| Agent breaks the contract (missing artifact, secret in report, write outside `reports/`) | Stop hook blocks and Evaluate fails the build |
| Jira unreachable or unauthorised | Jira stage fails; the report and artifacts remain |
| Log provider unreachable | Collector raises a clear error; the Log Analyzer records the gap and confidence is lowered |

---

## 10. Troubleshooting

| Symptom | Cause and fix |
|---------|---------------|
| `Invalid API key` | `ANTHROPIC_API_KEY` is set but invalid. Replace it, or unset it and use `claude /login` |
| `Not logged in` | No credential available. Log in, or provide an API key |
| Agent run reports an error but a result was produced (CodeMie) | Wrapper hook returned non-zero. Check `run-metrics.json`; the result JSON decides success |
| Pipeline falls to `mode: fallback` | Agents failed and `ALLOW_FALLBACK=1` is set. See `fallbackReason` in `run-metrics.json` |
| Stop hook blocks: missing `08-report.md` | Report Agent did not finish. Re-run the agents on the same ID |
| Stop hook or Evaluate: `0X-... is missing` | An agent skipped its artifact. Check `agent-events.jsonl` and the agent file for that step |
| `06`/`07` exist for a healthy run, or are missing for a failure | Routing error. Check `01-investigation-status.md` for the decision |
| Jira `400: target project doesn't exist` | Wrong project key, or the account cannot see the project (often caused by failed authentication) |
| Jira `401` | Wrong email or revoked token. Regenerate the token and update `.env` / the Jenkins credential |
| Smoke stage cannot start the server on Linux | `PYTHON_EXECUTABLE` not set to `python3` |
| Playwright cannot launch Chromium on the agent | Run `npx playwright install --with-deps chromium` |

---

## 11. Concept map and known limitations

How this project maps to common agentic-engineering topics:

| Topic | Status | Where |
|-------|--------|-------|
| Agents, skills, sub-agents, hooks, rules, guardrails | Implemented | `.claude/`, `CLAUDE.md`, section 5 |
| AI in the SDLC | Partial: deploy, verify, operate | whole pipeline; no plan/design/code/review phases |
| Memory management | Not implemented | no incident history across runs; only per-run files |
| Context management | Basic | separate sub-agent contexts, artifact handoff, pre-aggregated logs; no explicit input limits or compaction |
| Token optimisation | Partial | conditional RCA/Solution, deterministic pre-analysis, `CLAUDE_MODEL`, `CLAUDE_MAX_TURNS`; agents use the inherited model |
| Evaluation | Implemented (rule-based) | validator, golden cases, unit tests; no LLM-judge scoring |
| Observability | Implemented (per run) | events, metrics, report section; no central dashboard or alerting |

Known limitations:

- The agent path (`claude --print`, hooks inside a real Claude session, Task-tool hook matching, strict validation of real agent output) has not yet been verified end to end in this repository because Claude authentication was not available during development. Run it once and adjust prompts, agents or validator rules to what you observe.
- The live Jira call has not been verified; the last attempt returned `401`.
- `serverHealth` describes the test host, not production.
- The incident pipeline (`/investigate-production`) runs as a Markdown workflow; real-time incident automation is not implemented.
- Deferred: generic HTTP log API, Prometheus/metrics integration, infrastructure collectors, Slack publishing, incident API automation.
