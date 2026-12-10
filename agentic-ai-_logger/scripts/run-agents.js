// Runs the Claude agent pipeline for one deployment and records run metrics.
// Importable (run-deployment-analysis.js) and runnable (Jenkins): node scripts/run-agents.js <deployment-id>
//
// Env: CLAUDE_EXECUTABLE (default "claude"), CLAUDE_MODEL, CLAUDE_MAX_TURNS, CLAUDE_TIMEOUT_MS.
// Output: reports/<deployment-id>/run-metrics.json and a "Pipeline Run" section in 08-report.md.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');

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
  const section = [
    '## Pipeline Run',
    `- Mode: ${metrics.mode}`,
    `- Duration: ${metrics.durationMs != null ? `${(metrics.durationMs / 1000).toFixed(1)}s` : 'unknown'}`,
    `- Agent turns: ${metrics.numTurns ?? 'unknown'}`,
    `- Tokens: input ${usage.input_tokens ?? 'n/a'}, output ${usage.output_tokens ?? 'n/a'}, cache read ${usage.cache_read_input_tokens ?? 'n/a'}`,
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
    env: { ...process.env, DEPLOYMENT_ID: deploymentId }
  });
  const wallMs = Date.now() - started;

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
    model: process.env.CLAUDE_MODEL || 'default'
  };
  const written = writeMetrics(deploymentId, metrics);
  console.log(
    `[run-metrics] mode=agents ok=${metrics.ok} duration=${(wallMs / 1000).toFixed(1)}s turns=${metrics.numTurns ?? 'n/a'} ` +
    `cost=${metrics.costUsd ?? 'n/a'} agents=${Object.keys(written.telemetry.agents).join(',') || 'none'}`
  );
  return { ok: !failed, status: result.status, error: metrics.error, metrics: written };
}

module.exports = { runAgents, writeMetrics, summarizeEvents };

if (require.main === module) {
  const deploymentId = process.argv[2] || process.env.DEPLOYMENT_ID;
  if (!deploymentId) {
    console.error('Usage: node scripts/run-agents.js <deployment-id>');
    process.exit(2);
  }
  const outcome = runAgents({ deploymentId });
  process.exit(outcome.ok ? 0 : outcome.status || 1);
}
