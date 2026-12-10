# VTL-UX-BR-01 — Author experience foundation

Founder review only. This directory is additive and is not the production entrypoint.

Baseline: feature/cf-vtl-vs-003-dev-environment at e11b6f15d0fef0cc1e3622cf7b40dee5b79bdaed.

The approved VTL-UX-001 prototype is separated into HTML, CSS, workflow configuration, fictional fixtures, and browser UI logic. Existing public assets are referenced by relative path. Existing discovery recorder, written intake, published work, legal pages, migrations and bridge remain unchanged. The studio uses browser memory only, no network submission, credentials, microphone, provider, or live integration. Earlier reviewed source and draft snapshots are preserved in memory when upstream material changes; dependent approvals are invalidated. Reload resets all demo data.

## Review locally

From the repository root with existing Python:
```sh
python -m http.server 8000 --bind 127.0.0.1
```
Open http://127.0.0.1:8000/author-experience/ in the local browser. In an existing Codespace, use only a private forwarded port, with 0.0.0.0 binding if required for forwarding. Do not change GitHub Pages, DNS, public port visibility, or hosting configuration. This repository is public; the development branch itself is not confidential.

## Tests

```sh
node --check author-experience/app.js
node --check author-experience/workflow.js
node --check author-experience/fixtures.js
python author-experience/browser_test.py
```
The Python test requires pre-existing Playwright and Chromium (CHROMIUM_PATH can override the executable). No dependency installation is authorized. It composes the exact modules into a browser document and blocks network requests. Normal served-origin navigation was blocked in the build environment; this test does not validate served CSP, approved asset rendering or full WCAG compliance. Verify those on a private review before production work.

No contract, publication, source transfer, payment or actual publisher approval occurs here. CanonForge's protected integration contract is unchanged. No BR-03, deployment or live connection is authorized.
