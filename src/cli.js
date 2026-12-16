import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { checkSite, DEFAULTS } from './crawler.js';
import { formatReport, summaryLine, statusLabel, FORMATS } from './report.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const HELP = `broken-link-checker-cli ${pkg.version}

Crawl a website and report broken links, broken assets, redirect chains and
mixed content.

Usage:
  broken-link-checker-cli <url> [options]

Crawling:
  -d, --max-depth <n>      Clicks away from the start URL to crawl (default ${DEFAULTS.maxDepth})
  -p, --max-pages <n>      Maximum number of pages to crawl (default ${DEFAULTS.maxPages})
  -c, --concurrency <n>    Parallel requests (default ${DEFAULTS.concurrency})
      --delay <ms>         Wait between the start of two requests (default ${DEFAULTS.delay})
  -t, --timeout <ms>       Timeout per request (default ${DEFAULTS.timeout})
  -r, --retries <n>        Retries on network errors, 429 and 5xx (default ${DEFAULTS.retries})
      --method <m>         head (HEAD with GET fallback) or get (default head)
      --skip-external      Do not check links to other origins
  -e, --exclude <regex>    Do not check or crawl URLs matching this pattern (repeatable)
  -H, --header <h>         Extra request header, "Name: value" (repeatable)
      --user-agent <ua>    User-Agent header
      --ignore-robots      Do not read or obey robots.txt

Output:
  -f, --format <f>         ${FORMATS.join(', ')} (default table)
  -o, --output <file>      Write the report to a file instead of stdout
      --hide-redirects     Leave redirects out of the report
      --no-color           Plain table output (also honours NO_COLOR)
      --verbose            Log every request to stderr
  -h, --help               Show this help
  -v, --version            Show the version

Exit codes:
  0  no broken links
  1  broken links found
  2  invalid arguments or the report could not be written
`;

const OPTIONS = {
  'max-depth': { type: 'string', short: 'd' },
  'max-pages': { type: 'string', short: 'p' },
  concurrency: { type: 'string', short: 'c' },
  delay: { type: 'string' },
  timeout: { type: 'string', short: 't' },
  retries: { type: 'string', short: 'r' },
  method: { type: 'string' },
  'skip-external': { type: 'boolean' },
  exclude: { type: 'string', short: 'e', multiple: true },
  header: { type: 'string', short: 'H', multiple: true },
  'user-agent': { type: 'string' },
  'ignore-robots': { type: 'boolean' },
  format: { type: 'string', short: 'f' },
  output: { type: 'string', short: 'o' },
  'hide-redirects': { type: 'boolean' },
  'no-color': { type: 'boolean' },
  verbose: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

export class UsageError extends Error {}

function integer(value, name, { min = 0, fallback }) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < min) {
    throw new UsageError(`--${name} must be a whole number${min > 0 ? ` of at least ${min}` : ''}, got "${value}"`);
  }
  return Number(value);
}

function parseHeaders(list = []) {
  const headers = {};
  for (const entry of list) {
    const colon = entry.indexOf(':');
    if (colon < 1) throw new UsageError(`--header must look like "Name: value", got "${entry}"`);
    headers[entry.slice(0, colon).trim().toLowerCase()] = entry.slice(colon + 1).trim();
  }
  return headers;
}

function parsePatterns(list = []) {
  return list.map((pattern) => {
    try {
      return new RegExp(pattern);
    } catch (err) {
      throw new UsageError(`--exclude is not a valid regular expression: ${err.message}`);
    }
  });
}

export function parseCli(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    throw new UsageError(err.message);
  }
  const { values, positionals } = parsed;
  if (values.help || values.version) return { help: values.help, version: values.version };
  if (positionals.length !== 1) throw new UsageError(positionals.length ? 'Give exactly one start URL' : 'Missing start URL');

  const format = values.format ?? 'table';
  if (!FORMATS.includes(format) && format !== 'md') throw new UsageError(`--format must be one of: ${FORMATS.join(', ')}`);
  const method = (values.method ?? 'head').toLowerCase();
  if (method !== 'head' && method !== 'get') throw new UsageError('--method must be head or get');

  return {
    url: positionals[0],
    maxDepth: integer(values['max-depth'], 'max-depth', { fallback: DEFAULTS.maxDepth }),
    maxPages: integer(values['max-pages'], 'max-pages', { min: 1, fallback: DEFAULTS.maxPages }),
    concurrency: integer(values.concurrency, 'concurrency', { min: 1, fallback: DEFAULTS.concurrency }),
    delay: integer(values.delay, 'delay', { fallback: DEFAULTS.delay }),
    timeout: integer(values.timeout, 'timeout', { min: 1, fallback: DEFAULTS.timeout }),
    retries: integer(values.retries, 'retries', { fallback: DEFAULTS.retries }),
    method,
    skipExternal: Boolean(values['skip-external']),
    exclude: parsePatterns(values.exclude),
    headers: parseHeaders(values.header),
    userAgent: values['user-agent'] || DEFAULTS.userAgent,
    respectRobots: !values['ignore-robots'],
    format,
    output: values.output,
    hideRedirects: Boolean(values['hide-redirects']),
    noColor: Boolean(values['no-color']),
    verbose: Boolean(values.verbose),
  };
}

function progressLogger(stderr) {
  return (event) => {
    if (event.type === 'page' || event.type === 'checked') {
      const r = event.result;
      stderr.write(`${statusLabel(r).padEnd(4)} ${r.method.padEnd(4)} ${r.url}${r.error ? `  ${r.error}` : ''}\n`);
    } else if (event.type === 'skipped') {
      stderr.write(`SKIP      ${event.url}  (${event.reason})\n`);
    } else if (event.type === 'origin-changed') {
      stderr.write(`start URL redirects to ${event.to}, crawling that origin\n`);
    } else if (event.type === 'crawl-delay') {
      stderr.write(`robots.txt asks for a crawl delay, waiting ${event.ms} ms between requests\n`);
    }
  };
}

export async function main(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;

  let options;
  try {
    options = parseCli(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    stderr.write(`error: ${err.message}\nRun "broken-link-checker-cli --help" for usage.\n`);
    return 2;
  }
  if (options.help) {
    stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    stdout.write(`${pkg.version}\n`);
    return 0;
  }

  let report;
  try {
    report = await checkSite({ ...options, onEvent: options.verbose ? progressLogger(stderr) : undefined });
  } catch (err) {
    stderr.write(`error: ${err.message}\n`);
    return 2;
  }

  if (options.hideRedirects) {
    report = { ...report, redirects: [], stats: { ...report.stats, redirects: 0 } };
  }

  const color = options.format === 'table' && !options.output && !options.noColor && !env.NO_COLOR && Boolean(stdout.isTTY);
  const text = formatReport(report, options.format, { color });

  if (options.output) {
    try {
      writeFileSync(options.output, text);
    } catch (err) {
      stderr.write(`error: could not write ${options.output}: ${err.message}\n`);
      return 2;
    }
    stderr.write(`${summaryLine(report)}. Report written to ${options.output}\n`);
  } else {
    stdout.write(text);
  }

  return report.stats.broken > 0 ? 1 : 0;
}
