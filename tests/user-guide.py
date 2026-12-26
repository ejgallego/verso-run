"""Verso guide links, checked content, publication and real workers after relocation."""
import argparse
import functools
import json
from html.parser import HTMLParser
from pathlib import Path
import shutil
from urllib.parse import unquote, urljoin, urlsplit

from playwright.sync_api import expect, sync_playwright
from harness import delayed_renderer, run_command, serve_directory

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--site', help='combined site containing guide/ and api/')
parser.add_argument('--output', default='_out/user-guide-acceptance')
args = parser.parse_args()
output = Path(args.output).resolve()
output.mkdir(parents=True, exist_ok=True)
command = functools.partial(run_command, output=output, cwd=ROOT)
checks = []


def record(name):
    checks.append({'test': name, 'result': 'pass'})
    print('PASS', name, flush=True)


if args.site:
    site = (ROOT / args.site).resolve()
else:
    command(['python3', 'scripts/build-user-guide.py'], 'generate')
    command(['python3', 'scripts/build-api-reference.py'], 'reference')
    site = output / 'site'
    if site.exists():
        shutil.rmtree(site)
    for source, target in [(ROOT / '_out/guide/html-multi', site / 'guide'),
                           (ROOT / '.lake/build/literate-html', site / 'api')]:
        shutil.copytree(source, target)

guide = site / 'guide'
expected = {'index.html', 'find/index.html', 'search/index.html', *[
    name + '/index.html' for name in ['reference', 'authoring', 'blog', 'slides', 'hosting', 'troubleshooting']]}
assert {str(p.relative_to(guide)) for p in guide.rglob('index.html')} == expected
plan = json.loads((guide / 'lean-run/publication.json').read_text())
assert set(plan['programs']) == {'VersoRunGuide.Authoring'}
assert set(plan['programs']['VersoRunGuide.Authoring']) == {'Demo.greet', 'Demo.card', 'Demo.approach'}
record('dedicated Verso manual publishes six guide chapters and its own example programs')


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.base = ''
        self.links = []
        self.ids = set()
        self.feed(path.read_text())

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        if tag == 'base': self.base = attributes.get('href', '')
        if tag == 'a' and 'href' in attributes: self.links.append(attributes['href'])
        if 'id' in attributes: self.ids.add(attributes['id'])


parsed = {}
for path in [*guide.rglob('*.html'), *(site / 'api').rglob('*.html')]:
    parsed[path] = Page(path)
for path, page in parsed.items():
    current = 'https://guide.invalid/' + str(path.relative_to(site))
    base = urljoin(current, page.base)
    for link in page.links:
        target = urlsplit(urljoin(base, link))
        if target.netloc != 'guide.invalid': continue
        relative = unquote(target.path).lstrip('/')
        # Standalone output contains only the guide and API. The packaged-site
        # invocation also checks links to runnable demo pages.
        if not args.site and not relative.startswith(('guide/', 'api/')): continue
        file = site / relative
        if file.is_dir() or target.path.endswith('/'): file /= 'index.html'
        assert file.is_relative_to(site) and file.is_file(), (path, link, file)
        if target.fragment and file in parsed and 'find/' not in str(file.relative_to(site)):
            assert unquote(target.fragment) in parsed[file].ids, (path, link)
record('guide and API navigation links resolve across both sites, including section and declaration anchors')

served = output / 'served'
if served.exists():
    shutil.rmtree(served)
for prefix in ['root', 'nested/prefix']:
    shutil.copytree(site, served / prefix)
with serve_directory(served) as base, sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=shutil.which('google-chrome'))
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    with delayed_renderer(page, base + 'root/guide/authoring/'):
        greeting = page.locator('.lean-run[data-experiment*="Demo.greet"]').first
        field = greeting.locator('input')
        field.focus()
        field.evaluate("e => e.setSelectionRange(1, 3, 'backward')")
    greeting.locator('.lean-run-mount input').wait_for()
    selection = field.evaluate('''e => [
        e === document.activeElement, e.selectionStart, e.selectionEnd, e.selectionDirection
    ]''')
    assert selection == [True, 1, 3, 'backward'], selection
    page.keyboard.insert_text('Eve')
    assert field.input_value() == 'AEve'
    record('enhancement preserves focus and a partial backward selection while typing')

    for prefix in ['root', 'nested/prefix']:
        page.set_viewport_size({'width': 1280, 'height': 900})
        home = base + prefix + '/guide/'
        response = page.goto(home)
        assert response.status == 200
        page.get_by_role('link', name='a runnable block', exact=True).click()
        page.wait_for_url('**/authoring/**')
        for declaration, value in [('Demo.greet', 'Ada'), ('Demo.card', '<b>& Ada')]:
            form = page.locator('.lean-run[data-experiment*="' + declaration + '"]').first
            displayed = form.locator('.lean-run-source').inner_text()
            assert 'public def ' + declaration in displayed, displayed
            assert '#check' not in displayed, displayed
            form.locator('input').fill(value)
            form.locator('[type=submit]').click()
            page.wait_for_function('e => ["success","failed"].includes(e.dataset.state)', arg=form.element_handle())
            assert form.get_attribute('data-state') == 'success', form.inner_text()
            if declaration == 'Demo.greet':
                assert form.locator('.lean-run-output').text_content() == 'Hello, Ada'
            else:
                preview = form.frame_locator('iframe')
                assert preview.locator('h2').inner_text() == 'Hello, <b>& Ada!'
                assert preview.locator('b').count() == 0
        counter = page.locator('.lean-run[data-experiment*="Demo.approach"]')
        run = counter.locator('[type=submit]')
        target = counter.get_by_role('slider', name='Target')
        label = counter.locator('.lean-run-sequence-position')
        count = counter.frame_locator('iframe[data-preview="current"]').locator('body')
        step = counter.locator('.lean-run-step')
        play = counter.locator('.lean-run-play')
        delay = counter.get_by_label('Delay between steps')
        run.click()
        expect(label).to_have_text('Counting up', timeout=30000)
        step.click()
        expect(count).to_have_text('1')
        # Play advances immediately. Leave time to edit before the following tick.
        delay.select_option('2000')
        play.click()
        expect(play).to_have_text('Pause')
        expect(count).to_have_text('2')
        target.press('ArrowRight')
        expect(target).to_have_value('6')
        expect(play).to_have_text('Play')
        expect(count).to_have_text('2')
        step.click()
        expect(count).to_have_text('3')
        target.press('Home')
        expect(label).to_have_text('Counting down')
        step.click()
        expect(count).to_have_text('2')
        delay.select_option('100')
        play.click()
        expect(count).to_have_text('0')
        expect(label).to_have_text('At target')
        expect(step).to_have_count(0)
        expect(play).to_have_count(0)
        target.press('ArrowRight')
        expect(step).to_be_enabled()
        step.click()
        expect(count).to_have_text('1')
        expect(run).to_have_text('Restart')
        run.click()
        expect(label).to_have_text('Counting up')
        expect(target).to_have_value('5')
        expect(count).to_have_text('0')
        counter.locator('.lean-run-stop').click()
        expect(target).to_have_count(0)
        record(f'live counter pauses on input, reverses, idles, restarts and stops under {prefix}')
        # Follow both sides of the guide/reference boundary after relocation.
        page.get_by_role('link', name='Live automata reference', exact=True).click()
        page.wait_for_url(base + prefix + '/api/VersoLeanRun/Automaton/')
        page.get_by_role('link', name="authoring guide's playback table", exact=True).click()
        page.wait_for_url(home + 'authoring/#guide-authoring-automata')
        assert page.locator('[id="guide-authoring-automata"]').is_visible()
        search = page.get_by_role('searchbox', name='Search', exact=True)
        page.wait_for_load_state('networkidle')
        search.press_sequentially('Project setup and publication')
        result = page.locator('#cb1-listbox').get_by_role('option').filter(has_text='Project setup and publication').first
        result.click()
        page.wait_for_url('**/*guide-authoring-setup*')
        page.wait_for_function('document.getElementById("guide-authoring-setup") !== null')
        for chapter in ['reference', 'authoring', 'blog', 'slides', 'hosting', 'troubleshooting']:
            page.goto(home + chapter + '/')
            for width in [1280, 390]:
                page.set_viewport_size({'width': width, 'height': 900})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (prefix, chapter, width)
            if prefix == 'root':
                page.screenshot(path=str(output / (chapter + '-390.png')))
        record(prefix + ': navigation/search and compiled greeting/escaped Html work; all chapters fit desktop/phone')
    static = browser.new_context(java_script_enabled=False)
    static_page = static.new_page()
    static_page.goto(base + 'root/guide/authoring/')
    source = static_page.locator('main').inner_text()
    for declaration in ('Demo.greet', 'Demo.card', 'Demo.approach'):
        assert 'public def ' + declaration in source
    for button in static_page.locator('.lean-run [type=submit]').all():
        assert button.is_disabled()
    static.close()
    record('guide source remains readable with disabled Run controls when JavaScript is off')
    assert not errors, errors
    browser.close()
record('no uncaught guide browser errors')
(output / 'results.json').write_text(json.dumps({'checks': checks, 'publication': plan}, indent=2) + '\n')
print(f'{len(checks)} user guide checks passed; evidence: {output}', flush=True)
