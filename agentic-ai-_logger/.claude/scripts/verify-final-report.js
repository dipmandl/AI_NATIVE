#!/usr/bin/env node
// Claude Code Stop hook (cross-platform).
// 1. Blocks completion when evidence exists without reports/<id>/08-report.md.
// 2. Validates the current target with src/report_validator.py --strict and blocks on contract violations.
// 3. Runs the idempotent Jira connector for the current target and logs the outcome to agent-events.jsonl.
// 4. Generates 08-report.html as a standalone copy of the finalized Markdown report.
// Current target = DEPLOYMENT_ID, else the most recently modified report directory (last 60 minutes).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { convert: convertMarkdownReport } = require(path.resolve(__dirname, '..', '..', 'scripts', 'markdown-to-html'));

const projectRoot = path.resolve(__dirname, '..', '..');
const reportsDirectory = path.join(projectRoot, 'reports');

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function allow() {
  process.stdout.write('{"continue":true}');
  process.exit(0);
}

function block(reason) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }));
  process.exit(0);
}

function listTargets() {
  if (!fs.existsSync(reportsDirectory)) return [];
  return fs.readdirSync(reportsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => path.join(reportsDirectory, entry.name));
}

function hasEvidence(directory) {
  return fs.existsSync(path.join(directory, 'evidence.json')) ||
    fs.existsSync(path.join(directory, 'smoke-results.json'));
}

function currentTarget(targets) {
  const requested = process.env.DEPLOYMENT_ID;
  if (requested) {
    const directory = path.join(reportsDirectory, requested);
    return fs.existsSync(directory) ? directory : null;
  }
  const recent = targets
    .filter(hasEvidence)
    .map((directory) => ({ directory, mtime: fs.statSync(directory).mtimeMs }))
    .filter((item) => Date.now() - item.mtime < 60 * 60 * 1000)
    .sort((a, b) => b.mtime - a.mtime);
  return recent.length ? recent[0].directory : null;
}

function resolvePython() {
  const candidates = [
    process.env.PYTHON_EXECUTABLE,
    path.join(projectRoot, '.venv', 'Scripts', 'python.exe'),
    path.join(projectRoot, '.venv', 'bin', 'python'),
    'python3',
    'python',
    'py'
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return null;
}

function logEvent(directory, event) {
  try {
    fs.appendFileSync(
      path.join(directory, 'agent-events.jsonl'),
      `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`
    );
  } catch {
    // Telemetry must not break the gate.
  }
}

function main() {
  let input = {};
  try {
    input = JSON.parse(readStdin() || '{}');
  } catch {
    input = {};
  }
  if (input.stop_hook_active === true) return allow();

  const targets = listTargets();
  const missing = targets.filter((d) => hasEvidence(d) && !fs.existsSync(path.join(d, '08-report.md')));
  if (missing.length) {
    const names = missing.map((d) => path.basename(d)).join(', ');
    return block(`Report generation is incomplete. Missing reports/<target-id>/08-report.md for: ${names}`);
  }

  const target = currentTarget(targets);
  if (!target) return allow();

  const targetId = path.basename(target);
  const markdownPath = path.join(target, '08-report.md');
  const htmlPath = path.join(target, '08-report.html');
  try {
    convertMarkdownReport(markdownPath, htmlPath);
    logEvent(target, { event: 'StopGate', check: 'html_report', status: 'GENERATED', file: 'reports/' + targetId + '/08-report.html' });
  } catch (error) {
    logEvent(target, { event: 'StopGate', check: 'html_report', status: 'FAILED', reason: error.message });
    return block(`HTML report generation failed for reports/${targetId}: ${error.message}`);
  }

  const python = resolvePython();
  if (!python) {
    logEvent(target, { event: 'StopGate', status: 'SKIPPED', reason: 'python not found' });
    return allow();
  }

  const validation = spawnSync(python, ['src/report_validator.py', path.join('reports', targetId), '--strict', '--write'], {
    cwd: projectRoot, encoding: 'utf8'
  });
  let result = null;
  try {
    result = JSON.parse(validation.stdout);
  } catch {
    result = null;
  }
  logEvent(target, {
    event: 'StopGate',
    check: 'report_validator',
    passed: result ? result.passed : null,
    errors: result ? result.errors.length : null
  });
  if (result && !result.passed) {
    return block(`Report validation failed for reports/${targetId}: ${result.errors.join('; ')}`);
  }

  const jira = spawnSync(python, [
    'src/jira_connector.py',
    '--deployment-id', targetId,
    '--report-path', path.join('reports', targetId, '08-report.md'),
    '--evidence-path', path.join('reports', targetId, 'evidence.json')
  ], { cwd: projectRoot, encoding: 'utf8', env: process.env });
  let jiraStatus = null;
  try {
    jiraStatus = JSON.parse(jira.stdout).status || null;
  } catch {
    jiraStatus = null;
  }
  logEvent(target, { event: 'StopGate', check: 'jira_connector', exitCode: jira.status, status: jiraStatus });

  return allow();
}

main();
