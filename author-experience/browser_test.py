"""Synthetic browser checks. Run using existing Playwright and Chromium; no live calls."""
from pathlib import Path
import os, re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
# Compose the exact module bytes into one document for sandboxed browser testing.
# CSP and real asset loading require a separate served-origin test.
html = (ROOT / 'index.html').read_text()
html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', '', html)
html = html.replace('<link rel="stylesheet" href="styles.css">', '<style>' + (ROOT / 'styles.css').read_text() + '</style>')
html = html.replace('<link rel="stylesheet" href="continuity.css">', '<style>' + (ROOT / 'continuity.css').read_text() + '</style>')
for name in ('fixtures.js','workflow.js','validation.js','integration.js','domain.js','app.js'):
    html = html.replace(f'<script src="{name}" defer></script>', '<script>' + (ROOT / name).read_text() + '</script>')
with sync_playwright() as w:
        browser = w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), headless=True, args=['--no-sandbox'])
        page = browser.new_page(viewport={'width':1440,'height':900}, accept_downloads=True)
        errors, external = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        def route(r):
            external.append(r.request.url); r.abort()
        page.route('http://**/*', route)
        page.route('https://**/*', route)
        page.set_content(html, wait_until='load')
        click = lambda act: page.locator(f'[data-act="{act}"]:visible').first.click()
        page.keyboard.press('Tab'); assert page.evaluate('document.activeElement.classList.contains("skip")')
        for width in [320,390,768,1024,1440]:
            page.set_viewport_size({'width':width,'height':900})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        click('begin'); click('save-project'); click('nav:release')
        assert page.get_by_text('Complete the preceding milestone first.').is_visible(); click('next')
        for i in range(6):
            if i%2==0:
                page.locator('input[name="mode"][value="voice"]').check(); click('use-voice')
                assert page.locator('audio').count()==1
            else: page.locator('input[name="mode"][value="written"]').check(); click('use-text')
            click('save-response')
        assert page.get_by_role('heading',name='What We Heard').is_visible()
        click('save-heard'); assert page.get_by_role('status').is_visible()
        for i in range(3): page.locator(f'#c{i}').check()
        click('save-heard'); page.locator('input[name="path"][value="Standard"]').check(); click('save-path')
        page.locator('#rights').check(); click('save-agreement'); click('skip-deep')
        page.locator('#source').check(); page.locator('#outline').check(); click('save-architecture'); click('make-manuscript')
        click('approve-chapter'); click('toggle-revision'); page.locator('input[name="revision-mode"][value="voice"]').check()
        click('fill-revision'); click('submit-revision'); assert page.locator('[data-act="approve-chapter"]').is_disabled()
        click('fill-edited'); click('simulate-revision'); assert page.get_by_text('On her porch',exact=False).first.is_visible(); click('approve-chapter')
        for i in [1,2]: click('chapter:'+str(i)); click('approve-chapter')
        click('finish-chapters'); assert page.locator('[data-act="approve-production"]').is_disabled()
        page.locator('#manuscript-check').check(); click('approve-manuscript'); page.locator('#prod-check').check(); click('approve-production')
        click('nav:release'); page.locator('input[name="release-dest"][value="public"]').check(); click('save-destination')
        page.locator('#release-author').check(); click('authorize-release'); assert not page.locator('[data-act="deliver"]').count()
        page.locator('#release-publisher').check(); click('authorize-release'); click('deliver')
        with page.expect_download() as d: click('download')
        assert d.value.suggested_filename=='VTL-fictional-book-sample.txt'
        click('nav:dashboard'); assert page.get_by_text('13 / 13').is_visible()
        # Unchanged agreement intent must not override the separate final release.
        click('nav:path'); assert page.locator('input[name="dest"][value="private"]').is_checked()
        click('save-path'); click('nav:release')
        assert page.locator('input[name="release-dest"][value="public"]').is_checked()
        assert page.locator('[data-act="download"]').is_visible()
        page.locator('input[name="release-dest"][value="private"]').check(); click('save-destination')
        assert not page.locator('[data-act="download"]').count()
        assert not page.locator('#release-author').is_checked()
        assert not page.locator('#release-publisher').is_checked()
        page.locator('#release-author').check(); page.locator('#release-publisher').check()
        click('authorize-release'); click('deliver')
        click('nav:reader'); click('toggle-revision'); page.locator('#revision-text').fill('Fictional change request'); click('submit-revision')
        click('nav:release'); assert page.get_by_text('Complete the preceding milestone first.').is_visible()
        click('nav:discovery'); click('prompt:0'); page.locator('#response').fill('A changed fictional source.'); click('save-response')
        click('nav:sources'); assert page.get_by_text('Current source record v2',exact=False).is_visible()
        page.get_by_text('Prior source and draft snapshots (1)').click(); assert page.get_by_text('kindness, keeping your word',exact=False).first.is_visible()
        click('nav:heard'); assert all(not page.locator(f'#c{i}').is_checked() for i in range(3))
        page.set_viewport_size({'width':390,'height':844}); click('public'); click('sample')
        page.locator('#mobile-select').select_option('reader')
        assert page.get_by_role('heading',name='Read. Review. Make it yours.').is_visible()
        for width in [320,390,768,1024,1440]:
            page.set_viewport_size({'width':width,'height':900})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert not errors, errors
        assert not external, external
        print('PASS: full synthetic journey; consent, chapter and release gates; version history; upstream invalidation; keyboard skip link; responsive 320/390/768/1024/1440; no external requests or JS errors.')
        browser.close()
