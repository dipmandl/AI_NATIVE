// Runs the Claude agent pipeline for one deployment and records run metrics.
// Importable (run-deployment-analysis.js) and runnable (Jenkins): node scripts/run-agents.js <deployment-id>
//
// Env: CLAUDE_EXECUTABLE (default "claude"), CLAUDE_MODEL, CLAUDE_MAX_TURNS, CLAUDE_TIMEOUT_MS.
// Output: reports/<deployment-id>/run-metrics.json, the "Pipeline Run" section in 08-report.md,
// and a standalone 08-report.html generated from the finalized Markdown report.
//
// Per-agent token/cache tracking: a bundled zero-dependency receiver (scripts/otel-receiver.js) collects Claude Code's
// OpenTelemetry api_request events on 127.0.0.1 while the run executes. Disable with CLAUDE_TOKEN_TELEMETRY=0.
// It is skipped when OTEL_EXPORTER_OTLP_ENDPOINT is already set (own collector) and never fails the run.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { convert: convertMarkdownReport } = require('./markdown-to-html');

const projectRoot = path.resolve(__dirname, '..');

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function startUsageReceiver(directory) {
  if (process.env.CLAUDE_TOKEN_TELEMETRY === '0') return null;
  if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT) return null;
  try {
    fs.mkdirSync(directory, { recursive: true });
    const usageFile = path.join(directory, 'token-usage.jsonl');
    const portFile = path.join(directory, '.otel-port');
    fs.rmSync(usageFile, { force: true });
    fs.rmSync(portFile, { force: true });
    const child = spawn(process.execPath, [path.join(__dirname, 'otel-receiver.js'), usageFile, portFile], { stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    for (let waited = 0; waited < 5000; waited += 50) {
      if (fs.existsSync(portFile)) {
        const port = fs.readFileSync(portFile, 'utf8').trim();
        if (/^\d+$/.test(port)) return { child, usageFile, portFile, port };
      }
      sleepSync(50);
    }
    child.kill();
  } catch {
    // fall through: run without per-agent telemetry
  }
  return null;
}

function stopUsageReceiver(receiver) {
  if (!receiver) return;
  sleepSync(2000); // let the final OTel batch flush after claude exits
  try { receiver.child.kill(); } catch { /* already stopped */ }
  fs.rmSync(receiver.portFile, { force: true });
}

function summarizeUsage(file) {
  if (!file || !fs.existsSync(file)) return null;
  const byAgent = {};
  const totals = { requests: 0, input: 0, output: 0, cacheRead: 0, cacheCreation: 0 };
  const models = new Set();
  const seen = new Set();
  for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const key = row.requestId || (row.seq != null && row.session ? `${row.session}:${row.seq}` : null);
    if (key) {
      if (seen.has(key)) continue; // exporter retries can resend a batch
      seen.add(key);
    }
    const agent = row.agent || 'main';
    const bucket = byAgent[agent] || (byAgent[agent] = { requests: 0, input: 0, output: 0, cacheRead: 0, cacheCreation: 0 });
    for (const target of [bucket, totals]) {
      target.requests += 1;
      target.input += row.input || 0;
      target.output += row.output || 0;
      target.cacheRead += row.cacheRead || 0;
      target.cacheCreation += row.cacheCreation || 0;
    }
    if (row.model) models.add(row.model);
  }
  return totals.requests ? { byAgent, totals, models: [...models] } : null;
}

function reconcileUsage(totals, usage) {
  if (!totals || !usage) return null;
  const fields = { input: 'input_tokens', output: 'output_tokens', cacheRead: 'cache_read_input_tokens', cacheCreation: 'cache_creation_input_tokens' };
  const deltas = {};
  let match = true;
  for (const [key, field] of Object.entries(fields)) {
    deltas[key] = totals[key] - (usage[field] || 0);
    if (deltas[key] !== 0) match = false;
  }
  return { match, deltas };
}

function readEvents(directory) {
  const file = path.join(directory, 'agent-events.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  }).filter(Boolean);
}

function summarizeEvents(events) {
  const agents = {};
  const skills = {};
  const outsideReports = [];
  for (const event of events) {
    if (event.event === 'PostToolUse' && event.tool === 'Task' && event.agent) {
      agents[event.agent] = (agents[event.agent] || 0) + 1;
    }
    if (event.event === 'PostToolUse' && event.tool === 'Skill' && event.skill) {
      skills[event.skill] = (skills[event.skill] || 0) + 1;
    }
    if (event.outsideReports && event.file) outsideReports.push(event.file);
  }
  return { agents, skills, outsideReports: [...new Set(outsideReports)], eventCount: events.length };
}

function writeMetrics(deploymentId, metrics) {
  const directory = path.join(projectRoot, 'reports', deploymentId);
  fs.mkdirSync(directory, { recursive: true });
  const summary = summarizeEvents(readEvents(directory));
  const full = { deploymentId, finishedAt: new Date().toISOString(), ...metrics, telemetry: summary };
  fs.writeFileSync(path.join(directory, 'run-metrics.json'), JSON.stringify(full, null, 2));
  appendRunSection(directory, full);
  return full;
}

function appendRunSection(directory, metrics) {
  const reportPath = path.join(directory, '08-report.md');
  if (!fs.existsSync(reportPath)) return;
  const list = (value) => Object.entries(value).map(([name, count]) => `${name} (${count})`).join(', ') || 'none recorded';
  const usage = metrics.usage || {};
  const num = (value) => (typeof value === 'number' ? value : 0);
  const totalInput = num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens);
  const hitRate = totalInput ? `${((num(usage.cache_read_input_tokens) / totalInput) * 100).toFixed(1)}%` : 'n/a';
  const tokenLine = metrics.usage
    ? `- Tokens: input ${num(usage.input_tokens)}, cache write ${num(usage.cache_creation_input_tokens)}, cache read ${num(usage.cache_read_input_tokens)}, output ${num(usage.output_tokens)} (total input ${totalInput}, cache hit rate ${hitRate})`
    : '- Tokens: n/a';
  const perAgent = metrics.tokensByAgent
    ? [
      '',
      '| Agent | Requests | Input | Cache write | Cache read | Output | Cache hit |',
      '|---|---|---|---|---|---|---|',
      ...Object.entries(metrics.tokensByAgent).map(([name, row]) => {
        const total = row.input + row.cacheCreation + row.cacheRead;
        const rate = total ? `${((row.cacheRead / total) * 100).toFixed(1)}%` : 'n/a';
        return `| ${name} | ${row.requests} | ${row.input} | ${row.cacheCreation} | ${row.cacheRead} | ${row.output} | ${rate} |`;
      }),
      '',
      metrics.tokenReconciliation
        ? `- Per-agent totals vs CLI totals: ${metrics.tokenReconciliation.match ? 'match' : `differ (${JSON.stringify(metrics.tokenReconciliation.deltas)})`}`
        : '- Per-agent totals vs CLI totals: not compared',
      ''
    ]
    : ['- Per-agent tokens: not available (telemetry disabled or no events received)'];
  const section = [
    '## Pipeline Run',
    `- Mode: ${metrics.mode}`,
    `- Duration: ${metrics.durationMs != null ? `${(metrics.durationMs / 1000).toFixed(1)}s` : 'unknown'}`,
    `- Agent turns: ${metrics.numTurns ?? 'unknown'}`,
    tokenLine,
    ...perAgent,
    `- Cost (USD): ${metrics.costUsd ?? 'n/a'}`,
    `- Agents invoked: ${list(metrics.telemetry.agents)}`,
    `- Skills invoked: ${list(metrics.telemetry.skills)}`,
    `- Writes outside reports/${metrics.deploymentId}/: ${metrics.telemetry.outsideReports.length ? metrics.telemetry.outsideReports.join(', ') : 'none'}`,
    ''
  ].join('\n');
  const existing = fs.readFileSync(reportPath, 'utf8');
  const marker = existing.indexOf('\n## Pipeline Run');
  const base = marker === -1 ? existing : existing.slice(0, marker + 1);
  const next = base.replace(/\n*$/, '\n\n') + section;
  fs.writeFileSync(reportPath, next);

  convertMarkdownReport(reportPath, path.join(directory, '08-report.html'));

}

function parseResult(stdout) {
  if (!stdout) return null;
  const candidates = [stdout.trim(), ...stdout.split('\n').reverse().map((line) => line.trim()).filter((line) => line.startsWith('{'))];
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object') return value;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

function runAgents({ deploymentId, evidencePath }) {
  const evidenceFile = evidencePath || path.join('reports', deploymentId, 'evidence.json');
  const prompt = `/analyze-deployment ${deploymentId}\n` +
    `Evidence package: ${evidenceFile}\n` +
    'Write every artifact only under reports/<deployment-id>/ using the stable filenames.\n' +
    'Follow the orchestrator routing: always run Deployment, Log and Change analysis and the Report; run RCA and Solution only when an anomaly exists.';

  const args = ['--print', '--permission-mode', 'acceptEdits', '--output-format', 'json'];
  if (process.env.CLAUDE_MODEL) args.push('--model', process.env.CLAUDE_MODEL);
  if (process.env.CLAUDE_MAX_TURNS) args.push('--max-turns', process.env.CLAUDE_MAX_TURNS);
  if (process.env.CLAUDE_EXTRA_ARGS) args.push(...process.env.CLAUDE_EXTRA_ARGS.split(/\s+/).filter(Boolean));

  const receiver = startUsageReceiver(path.join(projectRoot, 'reports', deploymentId));
  const telemetryEnv = receiver ? {
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_METRICS_EXPORTER: 'none',
    OTEL_TRACES_EXPORTER: 'none',
    OTEL_LOGS_EXPORTER: 'otlp',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
    OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${receiver.port}`,
    OTEL_LOGS_EXPORT_INTERVAL: '1000',
    OTEL_LOG_TOOL_DETAILS: '1'
  } : {};

  const started = Date.now();
  // CLAUDE_EXECUTABLE can be `claude` (default) or `codemie-claude`. On Windows npm shims are .cmd files,
  // which need a shell; the prompt goes through stdin so no quoting is required.
  const result = spawnSync(process.env.CLAUDE_EXECUTABLE || 'claude', args, {
    cwd: projectRoot,
    encoding: 'utf8',
    input: prompt,
    shell: process.platform === 'win32',
    maxBuffer: 64 * 1024 * 1024,
    timeout: Number(process.env.CLAUDE_TIMEOUT_MS || 600000),
    env: { ...process.env, ...telemetryEnv, DEPLOYMENT_ID: deploymentId }
  });
  const wallMs = Date.now() - started;
  stopUsageReceiver(receiver);
  const tokenSummary = receiver ? summarizeUsage(receiver.usageFile) : null;

  const parsed = parseResult(result.stdout);
  if (parsed && parsed.result) process.stdout.write(`${parsed.result}\n`);
  else if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);

  // Wrapper CLIs can return a non-zero exit code from their own session hooks even when the run succeeded,
  // so a parsed, non-error result is the source of truth.
  const failed = parsed ? parsed.is_error === true : (Boolean(result.error) || result.status !== 0);
  const metrics = {
    mode: 'agents',
    ok: !failed,
    exitCode: result.status,
    error: result.error ? result.error.message : null,
    durationMs: parsed && parsed.duration_ms != null ? parsed.duration_ms : wallMs,
    wallMs,
    numTurns: parsed ? parsed.num_turns : null,
    costUsd: parsed ? parsed.total_cost_usd : null,
    usage: parsed ? parsed.usage : null,
    sessionId: parsed ? parsed.session_id : null,
    model: process.env.CLAUDE_MODEL || (tokenSummary && tokenSummary.models.join(',')) || 'default',
    tokensByAgent: tokenSummary ? tokenSummary.byAgent : null,
    tokenTotals: tokenSummary ? tokenSummary.totals : null,
    tokenReconciliation: tokenSummary ? reconcileUsage(tokenSummary.totals, parsed && parsed.usage) : null
  };
  const written = writeMetrics(deploymentId, metrics);
  console.log(
    `[run-metrics] mode=agents ok=${metrics.ok} duration=${(wallMs / 1000).toFixed(1)}s turns=${metrics.numTurns ?? 'n/a'} ` +
    `cost=${metrics.costUsd ?? 'n/a'} agents=${Object.keys(written.telemetry.agents).join(',') || 'none'}`
  );
  return { ok: !failed, status: result.status, error: metrics.error, metrics: written };
}

module.exports = { runAgents, writeMetrics, summarizeEvents, summarizeUsage, reconcileUsage };

if (require.main === module) {
  const deploymentId = process.argv[2] || process.env.DEPLOYMENT_ID;
  if (!deploymentId) {
    console.error('Usage: node scripts/run-agents.js <deployment-id>');
    process.exit(2);
  }
  const outcome = runAgents({ deploymentId });
  process.exit(outcome.ok ? 0 : outcome.status || 1);
}
