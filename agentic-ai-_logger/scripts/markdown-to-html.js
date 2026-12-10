#!/usr/bin/env node
// Convert an investigation Markdown report to a styled, standalone HTML report.
// Zero external dependencies: designed for local runs and Jenkins/Windows environments.

const fs = require('fs');
const path = require('path');

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inlineMarkdown(value) {
  let result = escapeHtml(value);
  result = result.replace(/`([^`]+)`/g, '<code>$1</code>');
  result = result.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, url) => {
    const safeUrl = /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('/') || url.startsWith('#') ? url : '#';
    return `<a href="${escapeHtml(safeUrl)}">${label}</a>`;
  });
  result = result.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  result = result.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  result = result.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return result;
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(line);
}

function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}

function markdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      blocks.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push('<hr>');
      index += 1;
      continue;
    }

    if (line.trim().startsWith('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const headers = tableCells(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(tableCells(lines[index]).map(cell => inlineMarkdown(cell)));
        index += 1;
      }
      blocks.push('<div class="table-wrap"><table><thead><tr>' +
        headers.map(cell => `<th>${inlineMarkdown(cell)}</th>`).join('') +
        '</tr></thead><tbody>' +
        rows.map(row => '<tr>' + row.map(cell => `<td>${cell}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>');
      continue;
    }

    const listItem = line.match(/^\s*[-*+]\s+(.+)$/);
    if (listItem) {
      const items = [];
      while (index < lines.length) {
        const match = lines[index].match(/^\s*[-*+]\s+(.+)$/);
        if (!match) break;
        items.push(`<li>${inlineMarkdown(match[1])}</li>`);
        index += 1;
      }
      blocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    const orderedItem = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (orderedItem) {
      const items = [];
      while (index < lines.length) {
        const match = lines[index].match(/^\s*\d+[.)]\s+(.+)$/);
        if (!match) break;
        items.push(`<li>${inlineMarkdown(match[1])}</li>`);
        index += 1;
      }
      blocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    if (line.trim().startsWith('>')) {
      const quotes = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        quotes.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(`<blockquote>${inlineMarkdown(quotes.join(' '))}</blockquote>`);
      continue;
    }

    const paragraph = [line.trim()];
    index += 1;
    while (index < lines.length) {
      const next = lines[index];
      if (!next.trim() || /^(#{1,6})\s/.test(next) || /^\s*[-*+]\s/.test(next) || /^\s*\d+[.)]\s/.test(next) || /^\|/.test(next) || /^\s*>/.test(next)) break;
      paragraph.push(next.trim());
      index += 1;
    }
    blocks.push(`<p>${inlineMarkdown(paragraph.join(' '))}</p>`);
  }

  return blocks.join('\n');
}

function convert(markdownPath, htmlPath) {
  if (!fs.existsSync(markdownPath)) throw new Error(`Markdown report not found: ${markdownPath}`);
  const markdown = fs.readFileSync(markdownPath, 'utf8');
  const titleMatch = markdown.match(/^#\s+(.+)$/m);
  const title = titleMatch ? titleMatch[1].replace(/[*_`]/g, '') : path.basename(htmlPath);
  const body = markdownToHtml(markdown);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light; --ink:#172033; --muted:#5d6678; --line:#dfe4ec; --navy:#172b4d; --blue:#2d67c9; --paper:#ffffff; --wash:#f4f7fb; }
    * { box-sizing:border-box; }
    body { margin:0; background:var(--wash); color:var(--ink); font-family:Segoe UI,Arial,sans-serif; line-height:1.55; }
    main { max-width:1120px; margin:32px auto; padding:40px 48px; background:var(--paper); border:1px solid var(--line); border-radius:10px; box-shadow:0 8px 28px rgba(23,43,77,.08); }
    h1 { color:var(--navy); border-bottom:3px solid var(--blue); padding-bottom:12px; margin-top:0; }
    h2 { color:var(--navy); margin-top:32px; border-bottom:1px solid var(--line); padding-bottom:8px; }
    h3 { color:#293b63; }
    p { margin:10px 0; }
    strong { color:#111827; }
    a { color:var(--blue); }
    code { background:#edf1f7; border-radius:4px; padding:2px 5px; font-family:Consolas,monospace; }
    hr { border:0; border-top:1px solid var(--line); margin:24px 0; }
    blockquote { border-left:4px solid var(--blue); margin:16px 0; padding:8px 16px; background:#f7f9fc; }
    .table-wrap { overflow-x:auto; margin:14px 0; }
    table { width:100%; border-collapse:collapse; font-size:15px; }
    th { background:var(--navy); color:white; text-align:left; }
    th, td { border:1px solid var(--line); padding:9px 11px; vertical-align:top; }
    tbody tr:nth-child(even) { background:#f8fafc; }
    ul, ol { padding-left:24px; }
    @media (max-width:700px) { main { margin:0; padding:24px 18px; border-radius:0; } table { font-size:13px; } }
    @media print { body { background:white; } main { max-width:none; margin:0; padding:20px; border:0; box-shadow:none; } }
  </style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
  fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
  fs.writeFileSync(htmlPath, html, 'utf8');
  return htmlPath;
}

if (require.main === module) {
  const projectRoot = path.resolve(__dirname, '..');
  const input = process.argv[2] ? path.resolve(process.argv[2]) : path.join(projectRoot, 'reports', process.env.DEPLOYMENT_ID || '', '08-report.md');
  const output = process.argv[3] ? path.resolve(process.argv[3]) : path.join(path.dirname(input), '08-report.html');
  try {
    convert(input, output);
    process.stdout.write(`${output}\n`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { convert, markdownToHtml };
