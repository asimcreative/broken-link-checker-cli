# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed

- robots.txt: a rule containing an emoji or another character outside the Basic Multilingual Plane made parsing fail, and the whole file was then ignored, so disallowed URLs were requested. Rules written with lowercase percent-escapes, such as `/caf%c3%a9`, also did not match.

## 1.1.1 - 2026-12-31

Published from GitHub Actions with npm provenance, so npm shows where and how this version was built.

## 1.1.0 - 2026-12-21

Published to npm as `@asimcreative/broken-link-checker-cli`.

### Added

- Link extraction now covers `<iframe src>`, `<video src/poster>`, `<audio src>`, `<track src>` and `<embed src>`, so broken embeds and media files are reported, and `http://` ones on `https://` pages show up as mixed content.

### Fixed

- Mixed content: an `http://` image, script or icon used several times on the same page was listed, and counted in the summary, once per use. It is now reported once per page and element type, like broken links.

### Security

- Headers given with `--header` (such as `Authorization` for a staging site, or a session `Cookie`) were sent to every external host the site links to. They now go only to the site being checked: the start URL's origin, plus its `www`/non-`www` and `http` to `https` variants, so a redirecting start URL keeps working. A custom `User-Agent` is still sent everywhere.

## 1.0.1 - 2026-12-16

### Security

- CSV reports: a test now checks that every formula trigger (`=`, `+`, `-`, `@`, tab, carriage return) is defused with a leading `'` in every column, not only `=` in the error column. The guard itself was already in place; the README now says exactly what it does.

### Changed

- README: the static "tests" badge is replaced by a plain note on how to run the tests.

## 1.0.0 - 2026-12-16

First public release.

### Added

- CLI `broken-link-checker-cli <url>` that crawls a site from a start URL on the same origin, with `--max-depth` and `--max-pages` limits. A start URL that redirects to another origin (http to https, bare domain to `www`) is followed.
- Link extraction from `<a href>`, `<area href>`, `<img src/srcset>`, `<source src/srcset>`, `<link href/imagesrcset>` and `<script src>`, with `<base href>`, entity decoding and a spec-compliant `srcset` parser. `preconnect`/`dns-prefetch` hints, `mailto:`, `tel:`, `javascript:` and fragment-only links are skipped.
- Each unique URL is checked once: HEAD with a GET fallback (or GET only with `--method get`), a per-request timeout, retries with backoff for network errors, `429` and `5xx` (honouring `Retry-After`).
- Redirects are followed by hand and reported hop by hop. Redirect loops and chains longer than 10 hops are reported as broken.
- Broken links (4xx, 5xx, DNS, connection, TLS, timeout, invalid URL) are listed with every page that references them.
- Mixed content detection: `http://` assets loaded by `https://` pages.
- robots.txt support per RFC 9309 (user-agent groups, Allow/Disallow, `*` and `$` patterns, longest match, Allow on ties), on by default, plus `Crawl-delay` for the start site. `--ignore-robots` turns it off.
- Polite crawling: concurrency limit, `--delay` between requests and the User-Agent `broken-link-checker-cli/1.0 (+https://github.com/asimcreative/broken-link-checker-cli)`.
- `--skip-external`, repeatable `--exclude <regex>` and `--header` options.
- Reports as table, JSON, CSV and Markdown, to stdout or `--output <file>`.
- Exit codes: `0` nothing broken, `1` broken links found, `2` usage error.
- Library API: `checkSite`, `extractLinks`, `RobotsTxt`, `formatReport` and friends.
