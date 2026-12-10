// Minimal local OTLP/HTTP (JSON) log receiver for Claude Code telemetry. No dependencies.
// Usage (started by run-agents.js): node scripts/otel-receiver.js <usage-file> <port-file>
//
// Listens on 127.0.0.1 on a free port, writes the port to <port-file>, and appends one JSON line per
// claude_code.api_request event to <usage-file>. Only numeric usage fields, model and agent name are kept;
// prompts, tool inputs and any other event content are discarded so nothing sensitive reaches reports/.
const fs = require('fs');
const http = require('http');
const zlib = require('zlib');

const [usageFile, portFile] = process.argv.slice(2);
if (!usageFile || !portFile) {
  console.error('Usage: node scripts/otel-receiver.js <usage-file> <port-file>');
  process.exit(2);
}

function attributeValue(value) {
  if (!value) return undefined;
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.intValue !== undefined) return Number(value.intValue);
  if (value.doubleValue !== undefined) return Number(value.doubleValue);
  if (value.boolValue !== undefined) return value.boolValue;
  return undefined;
}

function toAttributes(list) {
  const attributes = {};
  for (const item of list || []) attributes[item.key] = attributeValue(item.value);
  return attributes;
}

function extractApiRequests(payload) {
  const rows = [];
  for (const resourceLog of payload.resourceLogs || []) {
    for (const scopeLog of resourceLog.scopeLogs || []) {
      for (const record of scopeLog.logRecords || []) {
        const attributes = toAttributes(record.attributes);
        const name = attributes['event.name'] || attributeValue(record.body) || '';
        if (!String(name).endsWith('api_request')) continue;
        const querySource = attributes.query_source;
        rows.push({
          session: attributes['session.id'] || null,
          seq: attributes['event.sequence'] ?? null,
          requestId: attributes.request_id || null,
          agent: attributes['agent.name'] || (querySource && querySource !== 'repl_main_thread' && querySource !== 'main' ? querySource : 'main'),
          model: attributes.model || null,
          input: Number(attributes.input_tokens) || 0,
          output: Number(attributes.output_tokens) || 0,
          cacheRead: Number(attributes.cache_read_tokens) || 0,
          cacheCreation: Number(attributes.cache_creation_tokens) || 0
        });
      }
    }
  }
  return rows;
}

const server = http.createServer((request, response) => {
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    try {
      if (request.method === 'POST' && String(request.url).endsWith('/v1/logs')) {
        let body = Buffer.concat(chunks);
        if (request.headers['content-encoding'] === 'gzip') body = zlib.gunzipSync(body);
        const rows = extractApiRequests(JSON.parse(body.toString('utf8')));
        if (rows.length) fs.appendFileSync(usageFile, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
      }
    } catch {
      // Telemetry must never break the pipeline; drop malformed payloads.
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{}');
  });
});

server.listen(0, '127.0.0.1', () => {
  fs.writeFileSync(portFile, String(server.address().port));
});
