#!/usr/bin/env node
// Claude Code hook: append a minimal telemetry event for the current pipeline run.
// Active only when DEPLOYMENT_ID is set (pipeline runs), so interactive dev sessions are not logged.
// Writes to reports/<DEPLOYMENT_ID>/agent-events.jsonl. Never blocks: always exits 0.
// Only names and paths are recorded, never tool inputs or outputs, to keep secrets out.
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..', '..');

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function main() {
  const targetId = process.env.DEPLOYMENT_ID;
  if (!targetId || !/^[A-Za-z0-9._-]+$/.test(targetId)) return;

  let input = {};
  try {
    input = JSON.parse(readStdin() || '{}');
  } catch {
    return;
  }

  const toolInput = input.tool_input || {};
  const event = {
    ts: new Date().toISOString(),
    event: input.hook_event_name || 'unknown',
    sessionId: input.session_id || null,
    tool: input.tool_name || null,
    agent: toolInput.subagent_type || input.agent_type || null,
    skill: toolInput.skill || toolInput.command || null
  };

  if (typeof toolInput.file_path === 'string') {
    const relative = path.relative(projectRoot, path.resolve(projectRoot, toolInput.file_path)).split(path.sep).join('/');
    event.file = relative;
    event.outsideReports = !relative.startsWith(`reports/${targetId}/`);
  }
  if (input.tool_response && typeof input.tool_response.success === 'boolean') {
    event.success = input.tool_response.success;
  }

  const directory = path.join(projectRoot, 'reports', targetId);
  fs.mkdirSync(directory, { recursive: true });
  fs.appendFileSync(path.join(directory, 'agent-events.jsonl'), `${JSON.stringify(event)}\n`);
}

try {
  main();
} catch {
  // Telemetry must never break the pipeline.
}
process.exit(0);
