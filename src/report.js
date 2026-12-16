// Report formatters: table (terminal), JSON, CSV and Markdown.

export const FORMATS = ['table', 'json', 'csv', 'markdown'];

const MAX_REFERRERS_IN_TABLE = 5;

function paint(enabled) {
  const wrap = (code) => (text) => (enabled ? `\u001b[${code}m${text}\u001b[0m` : String(text));
  return { red: wrap(31), yellow: wrap(33), green: wrap(32), dim: wrap(2), bold: wrap(1) };
}

export function statusLabel(item) {
  return item.status === null || item.status === undefined ? 'ERR' : String(item.status);
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function chainText(item) {
  const hops = item.chain.map((hop) => `${hop.status} ${hop.url}`);
  hops.push(`${statusLabel(item)} ${item.finalUrl}`);
  return hops.join(' -> ');
}

function refText(ref) {
  return `${ref.page} (${ref.tag} ${ref.attr})`;
}

export function summaryLine(report) {
  const s = report.stats;
  return [
    plural(s.broken, 'broken link'),
    plural(s.redirects, 'redirect'),
    `${s.mixedContent} mixed content`,
    `${s.skipped} skipped`,
  ].join(', ');
}

export function formatTable(report, { color = false } = {}) {
  const c = paint(color);
  const out = [];
  const s = report.stats;
  out.push(`Checked ${report.startUrl} in ${seconds(report.durationMs)}: ${plural(s.pagesCrawled, 'page')} crawled, ${plural(s.urlsChecked, 'URL')} checked`);

  const referrerLines = (refs) => {
    if (refs.length === 0) return [];
    const shown = refs.slice(0, MAX_REFERRERS_IN_TABLE);
    const lines = shown.map((ref, i) => `       ${i === 0 ? 'found on' : '        '} ${refText(ref)}`);
    if (refs.length > shown.length) lines.push(`                ...and ${refs.length - shown.length} more`);
    return lines.map((l) => c.dim(l));
  };

  if (report.broken.length) {
    out.push('', c.bold(c.red(`BROKEN (${report.broken.length})`)));
    for (const item of report.broken) {
      const detail = item.error ? `  ${item.error}` : '';
      out.push(`  ${c.red(statusLabel(item).padEnd(4))} ${item.url}${detail}`);
      if (item.chain && item.chain.length) out.push(c.dim(`       via ${chainText(item)}`));
      out.push(...referrerLines(item.referrers));
    }
  }

  if (report.redirects.length) {
    out.push('', c.bold(c.yellow(`REDIRECTS (${report.redirects.length})`)));
    for (const item of report.redirects) {
      const first = item.chain[0].status;
      out.push(`  ${c.yellow(String(first).padEnd(4))} ${item.url} -> ${item.finalUrl}`);
      if (item.chain.length > 1) out.push(c.dim(`       chain ${chainText(item)}`));
      out.push(...referrerLines(item.referrers));
    }
  }

  if (report.mixedContent.length) {
    out.push('', c.bold(c.yellow(`MIXED CONTENT (${report.mixedContent.length})`)));
    for (const item of report.mixedContent) {
      out.push(`  ${item.page}`, c.dim(`       loads ${item.url} (${item.tag} ${item.attr})`));
    }
  }

  if (report.skipped.length) {
    out.push('', c.bold(`SKIPPED BY ROBOTS.TXT (${report.skipped.length})`));
    for (const item of report.skipped) out.push(`  ${item.url}`);
  }

  out.push('', (s.broken ? c.red : c.green)(summaryLine(report)));
  return `${out.join('\n')}\n`;
}

export function formatJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  // Keep spreadsheet apps from running a cell as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function formatCsv(report) {
  const rows = [['type', 'status', 'url', 'final_url', 'error', 'found_on', 'tag', 'attr']];
  const push = (type, item, ref) =>
    rows.push([type, item.status ?? '', item.url, item.finalUrl ?? '', item.error ?? '', ref?.page ?? '', ref?.tag ?? '', ref?.attr ?? '']);
  const each = (type, list) => {
    for (const item of list) {
      if (item.referrers && item.referrers.length) for (const ref of item.referrers) push(type, item, ref);
      else push(type, item, null);
    }
  };
  each('broken', report.broken);
  each('redirect', report.redirects);
  for (const m of report.mixedContent) {
    rows.push(['mixed_content', '', m.url, '', 'http resource on https page', m.page, m.tag, m.attr]);
  }
  for (const item of report.skipped) push('skipped', { ...item, status: '', error: item.reason }, item.referrers?.[0]);
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function md(text) {
  return String(text ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function mdRefs(refs) {
  if (!refs || refs.length === 0) return '';
  return refs.map((r) => md(refText(r))).join('<br>');
}

export function formatMarkdown(report) {
  const s = report.stats;
  const out = [
    '# Link check report',
    '',
    `- **Start URL:** ${report.startUrl}`,
    `- **Checked at:** ${report.startedAt}`,
    `- **Duration:** ${seconds(report.durationMs)}`,
    '',
    '| Pages crawled | URLs checked | Broken | Redirects | Mixed content | Skipped |',
    '| ---: | ---: | ---: | ---: | ---: | ---: |',
    `| ${s.pagesCrawled} | ${s.urlsChecked} | ${s.broken} | ${s.redirects} | ${s.mixedContent} | ${s.skipped} |`,
  ];

  out.push('', `## Broken links (${report.broken.length})`, '');
  if (report.broken.length === 0) out.push('No broken links found.');
  else {
    out.push('| Status | URL | Error | Found on |', '| --- | --- | --- | --- |');
    for (const b of report.broken) out.push(`| ${statusLabel(b)} | ${md(b.url)} | ${md(b.error)} | ${mdRefs(b.referrers)} |`);
  }

  if (report.redirects.length) {
    out.push('', `## Redirects (${report.redirects.length})`, '', '| URL | Final URL | Chain | Found on |', '| --- | --- | --- | --- |');
    for (const r of report.redirects) {
      out.push(`| ${md(r.url)} | ${md(r.finalUrl)} | ${md(r.chain.map((h) => h.status).concat(r.status).join(' → '))} | ${mdRefs(r.referrers)} |`);
    }
  }

  if (report.mixedContent.length) {
    out.push('', `## Mixed content (${report.mixedContent.length})`, '', '| Page | Insecure resource | Element |', '| --- | --- | --- |');
    for (const m of report.mixedContent) out.push(`| ${md(m.page)} | ${md(m.url)} | ${m.tag} ${m.attr} |`);
  }

  if (report.skipped.length) {
    out.push('', `## Skipped by robots.txt (${report.skipped.length})`, '');
    for (const k of report.skipped) out.push(`- ${md(k.url)}`);
  }

  return `${out.join('\n')}\n`;
}

export function formatReport(report, format = 'table', options = {}) {
  switch (format) {
    case 'json':
      return formatJson(report);
    case 'csv':
      return formatCsv(report);
    case 'markdown':
    case 'md':
      return formatMarkdown(report);
    case 'table':
      return formatTable(report, options);
    default:
      throw new Error(`Unknown format "${format}". Use one of: ${FORMATS.join(', ')}`);
  }
}
