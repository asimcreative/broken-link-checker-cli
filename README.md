# Broken Link Checker CLI: find broken links, 404s and mixed content on any website

broken-link-checker-cli is a free, open-source command-line broken link checker for web developers, agencies and site owners that crawls a website and reports every broken link, missing image, dead script or stylesheet, redirect chain and mixed-content warning, with the exact pages that reference them. Built by [Muhammad Asim Saleem](https://www.asimsaleem.dev).

Run it without installing: `npx @asimcreative/broken-link-checker-cli https://example.com`

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen)
[![CI](https://github.com/asimcreative/broken-link-checker-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/asimcreative/broken-link-checker-cli/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@asimcreative/broken-link-checker-cli.svg)](https://www.npmjs.com/package/@asimcreative/broken-link-checker-cli)

## Sample output

```text
$ broken-link-checker-cli https://localhost:8443/
Checked https://localhost:8443/ in 1.5s: 7 pages crawled, 16 URLs checked

BROKEN (3)
  500  http://localhost:8081/old-docs
       via 302 http://localhost:8081/old-docs -> 500 http://localhost:8081/docs/v2/
       found on https://localhost:8443/blog/hello-world (a href)
  404  https://localhost:8443/img/office.jpg
       found on https://localhost:8443/about/ (img src)
  404  https://localhost:8443/pricing-2024
       found on https://localhost:8443/blog/hello-world (a href)
                https://localhost:8443/services/ (a href)

REDIRECTS (1)
  301  https://localhost:8443/services -> https://localhost:8443/services/
       found on https://localhost:8443/ (a href)

MIXED CONTENT (2)
  https://localhost:8443/
       loads http://localhost:8081/widget.js (script src)
  https://localhost:8443/blog/
       loads http://localhost:8081/banner.jpg (img src)

SKIPPED BY ROBOTS.TXT (1)
  https://localhost:8443/wp-admin/

3 broken links, 1 redirect, 2 mixed content, 1 skipped
```

(Real output from a small demo site served on localhost, exit code `1`.)

## Why

Links rot quietly. A page is renamed, a partner site shuts down, an image is deleted from the media library, a CDN URL changes, or a site moves to HTTPS and one hard-coded `http://` script starts triggering browser warnings. An agency looking after dozens of client sites finds out from the client, or from a search console email weeks later.

This tool crawls a site the way a visitor would, checks every URL it finds exactly once, and tells you what is broken **and where it is linked from**, so the fix takes minutes. It is a single command with no dependencies, so it runs the same on a laptop, a cron job on a cPanel server or a CI pipeline.

## Features

- **Crawls one site** from a start URL, staying on the same origin, with limits on depth (`--max-depth`) and number of pages (`--max-pages`). If the start URL redirects (http to https, bare domain to `www`), the crawl follows.
- **Extracts** `<a href>`, `<area href>`, `<img src>`, `<img srcset>`, `<source src/srcset>`, `<link href>` (plus `imagesrcset`), `<script src>`, `<iframe src>`, `<video src/poster>`, `<audio src>`, `<track src>` and `<embed src>`. Honours `<base href>`, decodes HTML entities, ignores comments and markup inside `<script>`/`<style>`, and skips `mailto:`, `tel:`, `javascript:` and fragment-only links.
- **Checks each unique URL once**, internal and external: `HEAD` first, then a `GET` fallback for servers that reject `HEAD` (common with 403, 404 and 405 answers that are not real).
- **Redirects** are followed by hand and every hop is reported, so you can update links that go through `301 -> 302 -> 200` chains. Redirect loops and chains longer than 10 hops are reported as broken.
- **Broken** means a 4xx/5xx status, a DNS failure, a refused or reset connection, a TLS error, a timeout or an href that is not a valid URL.
- **Mixed content**: `http://` images, scripts, stylesheets and icons loaded by `https://` pages.
- **Polite**: concurrency limit, optional delay between requests, retries with backoff that honour `Retry-After`, a descriptive User-Agent, and **robots.txt is obeyed by default**, including `Crawl-delay`.
- **Reports** as a terminal table, JSON, CSV (one row per referring page) or Markdown (paste into a ticket or a client email).
- **Exit code 1 when anything is broken**, so cron and CI can act on it.
- **Zero dependencies**: Node.js 20+ built-ins only (`fetch`, `util.parseArgs`, `node:test`).

## Install

Run it once without installing:

```bash
npx @asimcreative/broken-link-checker-cli https://example.com
```

Install the command globally:

```bash
npm install -g @asimcreative/broken-link-checker-cli
broken-link-checker-cli https://example.com
```

Or clone it:

```bash
git clone https://github.com/asimcreative/broken-link-checker-cli.git
cd broken-link-checker-cli
node bin/broken-link-checker-cli.js https://example.com
```

Requires Node.js 20 or newer. There is nothing else to install.

## Usage

```bash
broken-link-checker-cli <url> [options]
```

`<url>` may omit the scheme: `example.com` is read as `https://example.com/`.

```bash
# Default crawl: 3 clicks deep, up to 500 pages, 4 requests at a time
broken-link-checker-cli https://example.com

# Big site, gentle crawl: 2 parallel requests, 250 ms apart
broken-link-checker-cli https://example.com -c 2 --delay 250 -p 5000 -d 10

# Only internal links, and ignore the shop and tag archives
broken-link-checker-cli https://example.com --skip-external -e '/shop/' -e '/tag/'

# Markdown report for the client
broken-link-checker-cli https://example.com -f markdown -o links-report.md

# See every request as it happens
broken-link-checker-cli https://example.com --verbose
```

With `--verbose`, each request is logged to stderr:

```text
200  GET  https://localhost:8443/
SKIP      https://localhost:8443/wp-admin/  (robots.txt)
200  HEAD https://localhost:8443/css/site.css
200  GET  https://localhost:8443/blog/
200  GET  https://localhost:8443/about/
200  HEAD https://localhost:8443/img/logo.png
```

`GET` rows are crawled pages (their HTML is parsed for more links). `HEAD` rows are URLs that were only checked.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `-d, --max-depth <n>` | `3` | How many clicks away from the start URL pages are crawled. Links found on the last level are still checked. `0` checks the start page and its links only. |
| `-p, --max-pages <n>` | `500` | Maximum pages to crawl. Internal links beyond the cap are still checked, just not parsed. |
| `-c, --concurrency <n>` | `4` | Requests in flight at the same time (across all hosts). |
| `--delay <ms>` | `0` | Minimum time between the start of two requests. A robots.txt `Crawl-delay` for the start site raises this (capped at 10 s). |
| `-t, --timeout <ms>` | `10000` | Timeout per request. |
| `-r, --retries <n>` | `1` | Retries for network errors, timeouts, `429` and `5xx`, with backoff. DNS failures and refused connections are not retried. |
| `--method <m>` | `head` | `head` sends HEAD and falls back to GET on an error. `get` always uses GET, for servers that answer HEAD wrongly with 200. |
| `--skip-external` | off | Do not check links that leave the site's origin. |
| `-e, --exclude <regex>` | none | Do not check or crawl URLs matching the JavaScript regular expression. Repeatable. |
| `-H, --header <h>` | none | Extra header, `"Name: value"`. Repeatable. Useful for staging sites behind basic auth. Sent only to the site being checked, never to external hosts. |
| `--user-agent <ua>` | `broken-link-checker-cli/1.1 (+https://github.com/asimcreative/broken-link-checker-cli)` | User-Agent header. robots.txt rules are matched against the name before the `/`. |
| `--ignore-robots` | off | Do not fetch or obey robots.txt. Only use this on sites you own. |
| `-f, --format <f>` | `table` | `table`, `json`, `csv` or `markdown`. |
| `-o, --output <file>` | stdout | Write the report to a file. A one-line summary still goes to stderr. |
| `--hide-redirects` | off | Leave working redirects out of the report. |
| `--no-color` | off | Plain table. Colour is also off when stdout is not a terminal or `NO_COLOR` is set. |
| `--verbose` | off | Log every request to stderr. |
| `-h, --help` | | Show help. |
| `-v, --version` | | Show the version. |

## Output formats

**table** (default) is shown at the top of this page. Up to five referring pages are listed per URL.

**json** is the full report, ready for `jq` or a dashboard:

```json
{
  "startUrl": "https://localhost:8443/",
  "startedAt": "2026-12-16T06:41:05.850Z",
  "finishedAt": "2026-12-16T06:41:06.838Z",
  "durationMs": 988,
  "stats": {
    "pagesCrawled": 7,
    "urlsChecked": 16,
    "broken": 3,
    "redirects": 1,
    "mixedContent": 2,
    "skipped": 1
  },
  "broken": [
    {
      "url": "http://localhost:8081/old-docs",
      "status": 500,
      "error": null,
      "finalUrl": "http://localhost:8081/docs/v2/",
      "chain": [
        { "url": "http://localhost:8081/old-docs", "status": 302, "location": "http://localhost:8081/docs/v2/" }
      ],
      "referrers": [
        { "page": "https://localhost:8443/blog/hello-world", "tag": "a", "attr": "href" }
      ]
    }
  ],
  "redirects": [],
  "mixedContent": [],
  "skipped": []
}
```

`status` is `null` when no HTTP response arrived; `error` then says why (`Timeout after 10000 ms`, `DNS lookup failed (host)`, `Connection refused`, `Redirect loop`, `Invalid URL`, ...).

**csv** has one row per broken URL and referring page, so it can be sorted and filtered in a spreadsheet. Cells that start with `=`, `+`, `-`, `@`, a tab or a carriage return get a leading `'`, so Excel, LibreOffice and Google Sheets show them as text instead of running them as formulas (a crawled page controls its own URLs and link text).

```text
type,status,url,final_url,error,found_on,tag,attr
broken,500,http://localhost:8081/old-docs,http://localhost:8081/docs/v2/,,https://localhost:8443/blog/hello-world,a,href
broken,404,https://localhost:8443/img/office.jpg,https://localhost:8443/img/office.jpg,,https://localhost:8443/about/,img,src
broken,404,https://localhost:8443/pricing-2024,https://localhost:8443/pricing-2024,,https://localhost:8443/blog/hello-world,a,href
broken,404,https://localhost:8443/pricing-2024,https://localhost:8443/pricing-2024,,https://localhost:8443/services/,a,href
```

**markdown** renders a summary table and one section per finding type:

```markdown
| Pages crawled | URLs checked | Broken | Redirects | Mixed content | Skipped |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 7 | 16 | 3 | 1 | 2 | 1 |

## Broken links (3)

| Status | URL | Error | Found on |
| --- | --- | --- | --- |
| 404 | https://localhost:8443/pricing-2024 |  | https://localhost:8443/blog/hello-world (a href)<br>https://localhost:8443/services/ (a href) |
```

## Recipes

### Weekly check from cron, email only when something is broken

```cron
# Mondays at 07:00. cron mails any output, and the command prints nothing when all links work.
0 7 * * 1  cd /home/user && npx -y @asimcreative/broken-link-checker-cli https://client-site.com -f markdown -o /tmp/links.md 2>/dev/null || cat /tmp/links.md
```

### Many client sites in one go

```bash
#!/usr/bin/env bash
# sites.txt: one URL per line
mkdir -p reports
while read -r site; do
  name=$(echo "$site" | sed -E 's#https?://##; s#/.*##')
  broken-link-checker-cli "$site" -c 2 --delay 200 -f csv -o "reports/$name.csv" \
    || echo "$site has broken links (see reports/$name.csv)"
done < sites.txt
```

### CI: fail the pipeline after a deploy

GitHub Actions step:

```yaml
- name: Check links on staging
  run: npx -y @asimcreative/broken-link-checker-cli https://staging.example.com --skip-external -f markdown -o links.md
- name: Keep the report
  if: always()
  uses: actions/upload-artifact@v4
  with:
    name: link-report
    path: links.md
```

GitLab CI job:

```yaml
links:
  image: node:22-alpine
  script:
    - npx -y @asimcreative/broken-link-checker-cli "$STAGING_URL" -f json -o links.json
  artifacts:
    when: always
    paths: [links.json]
```

The non-zero exit code fails the job when a link is broken.

### Staging site behind basic auth

```bash
broken-link-checker-cli https://staging.example.com \
  -H "Authorization: Basic $(printf 'user:password' | base64)"
```

### Only the broken URLs, with jq

```bash
broken-link-checker-cli https://example.com -f json | jq -r '.broken[] | "\(.status // "ERR") \(.url)"'
```

### Use it as a library

```js
import { checkSite, formatReport } from '@asimcreative/broken-link-checker-cli';

const report = await checkSite({ url: 'https://example.com', maxDepth: 2, concurrency: 2 });
console.log(report.stats);
console.log(formatReport(report, 'markdown'));
```

## How it works

1. robots.txt for the start origin is fetched. Rules are matched per [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309): the group for this tool's product token (`broken-link-checker-cli`) wins over `*`, `*` and `$` patterns are supported, and the longest matching rule decides (Allow wins a tie). robots.txt of every external host is read the same way before its links are checked. Disallowed URLs are listed as skipped, not as broken.
2. The start page is fetched with GET. Every page on the same origin that is linked with `<a>`/`<area>` (or `<link rel=canonical/alternate>`) is crawled the same way, in the order links are found, until `--max-depth` or `--max-pages` is reached.
3. Every other URL (images, scripts, stylesheets, external pages, pages past the limits) is checked once with HEAD, then GET if HEAD fails.
4. All requests share one queue with the concurrency limit and delay.

If robots.txt answers with a 4xx status, there are no restrictions. If it times out or answers with a 5xx status, the links are still checked so an outage is not hidden; this deviates from RFC 9309, which tells crawlers to assume a full disallow.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | No broken links (redirects, mixed content and skipped URLs do not fail the run). |
| `1` | At least one broken link, asset or invalid URL was found. |
| `2` | Invalid arguments, an invalid start URL, or the report file could not be written. |

## Troubleshooting

**External sites show 403 or 999 (LinkedIn, some Cloudflare sites).** They block automated clients, so the link works in a browser but not here. Exclude them: `-e 'linkedin\.com' -e 'facebook\.com'`, or use `--skip-external` and check internal links only.

**A server answers HEAD with 200 for pages that are really gone.** Use `--method get`.

**Many timeouts on a slow shared host.** Lower the pressure and raise the timeout: `-c 1 --delay 500 -t 30000`.

**The crawl stops early.** Check `--max-depth` and `--max-pages`, and whether robots.txt disallows the paths (`--verbose` shows `SKIP` lines). Links that are only added by JavaScript are not seen, because pages are not rendered.

**Self-signed certificate on a local or staging site.** Node rejects it as a TLS error. For a trusted internal CA, point Node at it with `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`.

**Pages behind a login.** Pass a session cookie with `-H "Cookie: name=value"`. Be careful not to let the crawler follow logout or delete links: exclude them with `-e`.

## Limits

- Pages are parsed as HTML text and not rendered, so links built by JavaScript, CSS `url()` references and inline `style` backgrounds are not checked.
- `#fragment` anchors are not verified against element ids.
- The page body read for link extraction is capped at 5 MB per page.

## FAQ

### Is broken-link-checker-cli free?

Yes. It is open source under the MIT licence, and it has no paid tier, account or API key.

### Does it need anything besides Node.js?

No. It needs Node.js 20 or newer and has zero npm dependencies; it uses only Node built-ins such as `fetch` and `util.parseArgs`.

### Does it respect robots.txt?

Yes, by default. It reads robots.txt for the site and for every external host it checks, honours `Crawl-delay` for the start site, and lists disallowed URLs as skipped instead of broken. `--ignore-robots` turns this off for sites you own.

### Can I use it in cron or CI to fail a build?

Yes. It exits with code `1` when at least one broken link or asset is found, `0` when none is found and `2` for invalid arguments, so cron, GitHub Actions and GitLab CI can act on the result. The Recipes section has ready examples.

### Does it find links added by JavaScript?

No. Pages are parsed as HTML and not rendered, so links built by JavaScript, CSS `url()` references and `#fragment` anchors are not checked.

### Which report formats are there?

A terminal table (default), JSON, CSV with one row per referring page, and Markdown for tickets or client emails, chosen with `-f` and written to a file with `-o`.

## License

[MIT](LICENSE) © 2026 Muhammad Asim Saleem. Made in Karachi by [asimsaleem.dev](https://www.asimsaleem.dev).
