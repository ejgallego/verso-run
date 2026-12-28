"""Landing and Manual/Blog native agreement on an actual HTTP deployment."""
from contextlib import ExitStack
from harness import serve_directory
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
# Feature pages once published at the site root; each address must keep working.
MOVED = ['Anchored-source/', 'Color-sampler/', 'Exact-natural-numbers/',
         'Exact-natural-numbers/Another-independent-greeting/', 'Greeting/', 'HTML-greeting/',
         'Illuminate-diagrams/', 'Mandelbrot-explorer/', 'Multiline-text/', 'Ordinary-Lean/',
         'Pascal___s-triangle/', 'Stack-calculator/', 'Stack-stepper/', 'Try-Stop/',
         'Typed-inputs/', 'Typed-rendering/']


def check_lean(code, keyword='def'):
    """Verso supplies hover information and the theme distinguishes token kinds."""
    assert code.locator('.keyword.token').first.text_content() == keyword
    assert code.evaluate("""block => {
        const name = block.querySelector('.const.token[data-verso-hover]');
        return name && getComputedStyle(name).color !==
            getComputedStyle(block.querySelector('.keyword.token')).color;
    }"""), code.text_content()


def check_moved(browser, base):
    """Old addresses reach their page, with and without JavaScript, at phone width."""
    for script in [True, False]:
        with browser.new_context(java_script_enabled=script,
                                 viewport={'width': 390, 'height': 900}) as context:
            page = context.new_page()
            for old in MOVED:
                suffix = '?from=old#section' if script else ''
                page.goto(base + old + suffix, wait_until='commit')
                page.wait_for_url(base + 'checks/' + old + suffix)
                assert page.locator('main h1').count() == 1, old
                if script:
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), old


parser = argparse.ArgumentParser()
parser.add_argument('--url', default='https://ejgallego.github.io/verso-run/')
parser.add_argument('--revision', help='require the immutable deployed source revision and a clean build')
parser.add_argument('--site', help='serve a local generated site instead of the hosted URL')
parser.add_argument('--output', default='_out/pages-smoke.json')
args = parser.parse_args()
base = args.url.rstrip('/') + '/'
with ExitStack() as servers:
    if args.site:
        base = servers.enter_context(serve_directory((root / args.site).resolve()))
    with urlopen(base + 'verso-run-build.json') as response:
        build_identity = json.load(response)
    if args.revision:
        assert build_identity['source'] == args.revision, build_identity
        assert build_identity['dirty'] is False, build_identity
    local_manifest = json.loads((root / 'lake-manifest.json').read_text())
    assert build_identity['dependencies'] == {p['name']: p['rev'] for p in local_manifest['packages']}
    plans = {}
    for genre, path in [('Examples', ''), ('Manual', 'checks/'), ('Blog', 'blog/'), ('Slides', 'slides/')]:
        with urlopen(base + path + 'lean-run/publication.json') as response:
            plans[genre] = json.load(response)
        assert plans[genre] == json.loads((root / '_out/html-multi' / path / 'lean-run/publication.json').read_text())
    shared_hashes = {}
    for genre, path in [('Examples', ''), ('Manual', 'checks/'), ('Blog', 'blog/'), ('Slides', 'slides/')]:
        shared_hashes[genre] = {}
        assert plans[genre]['playback'] == plans['Manual']['playback']
        pack = plans[genre]['playback']['pack']
        with urlopen(base + path + pack) as response:
            assert response.read() == (root / '_out/html-multi' / path / pack).read_bytes(), genre
        for name in ['host.js', 'worker.js', 'contract.js', 'canvas-contract.js', 'scene3d-contract.js', 'renderer.js', 'ui.js', 'execution.js', 'vendor/preact.js', 'presenter.js', 'live.js', 'playback.js', 'temporal.js', 'canvas.js', 'scene3d.js']:
            with urlopen(base + path + 'lean-run/' + name) as response:
                contents = response.read()
            assert contents == (root / '_out/html-multi' / path / 'lean-run' / name).read_bytes(), (genre, name)
            shared_hashes[genre][name] = hashlib.sha256(contents).hexdigest()
    plan = plans['Manual']
    runtime_path = 'checks/' + plan['runtimeManifest']
    local_runtime = json.loads((root / '_out/html-multi' / runtime_path).read_text())
    with urlopen(base + runtime_path) as response:
        assert json.load(response) == local_runtime
    assert build_identity['runtime'] == local_runtime['contentId']
    checks = ['all four publications match validated local programs and runtime',
              'all four publications serve the same Lean playback program and the accepted browser assets']

    def oracle(role, value, genre):
        executable = 'lean-run-blog-oracle' if genre in ['Blog', 'Slides'] else 'lean-run-oracle'
        return json.loads(subprocess.check_output(
            [str(root / '.lake/build/bin' / executable), role, value], text=True))

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=shutil.which('google-chrome'))
        page = browser.new_page()
        errors = []
        runtime_responses = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('response', lambda response: runtime_responses.append({
            'url': response.url, 'contentType': response.headers.get('content-type', ''),
            'status': response.status}) if any(
                p['runtimeModule'].rsplit('/', 1)[0] in response.url for p in plans.values()) else None)
        response = page.goto(base)
        assert response.status == 200
        for label, path in [
            ('How the rules work', 'Cellular-automata/'),
            ('leanRun reference', 'guide/reference/'),
            ('user guide', 'guide/'),
            ('view API', 'api/'),
            ('examples', 'Cellular-automata/'),
            ('blog page', 'blog/page/'),
            ('post', 'blog/notes/2026-10-8-running-lean-in-a-post/'),
            ('slide deck', 'slides/'),
        ]:
            link = page.get_by_role('link', name=label, exact=True)
            assert link.evaluate('(e) => e.href') == base + path
        infoview = page.get_by_role('link', name='Lean infoview demo', exact=True)
        assert infoview.get_attribute('href') == 'https://github.com/ejgallego/verso-run/tree/main/demo/infoview#readme'
        sections = page.evaluate('''() => [...document.querySelectorAll("article.landing > section > h2")]
            .map(h => h.textContent.trim())''')
        assert sections == ['More examples', 'Write your own example', 'Where can I use it?'], sections
        # Every card opens an existing page and shows a picture drawn by its example.
        cards = page.locator('.gallery > li')
        assert cards.count() == 7
        for card in cards.all():
            assert card.locator('.plate svg, .plate span').count()
            assert page.request.get(card.locator(':scope > a').evaluate('a => a.href')).status == 200
            check_lean(card.locator('code.hl.lean.block').first)
        check_lean(cards.last.locator('code.hl.lean.block').last, 'theorem')
        # At full width the large card and the sort leave no gap in the grid.
        page.set_viewport_size({'width': 1280, 'height': 900})
        boxes = page.evaluate('''() => [...document.querySelectorAll(".gallery > li")]
            .map(card => card.getBoundingClientRect()).map(r => [r.left, r.right].map(Math.round))''')
        assert boxes[1][1] == boxes[2][1] == boxes[5][1] == boxes[6][1] and boxes[0][0] == boxes[6][0], boxes
        # The opening example replaces its picture with a live canvas.
        stage = page.locator('.stage')
        check_lean(stage.locator('code.hl.lean.block'))
        assert stage.locator(':scope > svg').is_visible()
        stage.locator('[type=submit]').click()
        stage.locator('canvas[data-preview=current]').wait_for(timeout=30000)
        stage.get_by_role('slider', name='Rule').fill('90')
        stage.get_by_text('Rule 90, 84 rows').wait_for(timeout=30000)
        assert not stage.locator(':scope > svg').is_visible()
        for width in [1280, 390]:
            page.goto(base)
            page.set_viewport_size({'width': width, 'height': 900})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=str(root / f'_out/landing-{width}.png'), full_page=True)
            assert page.locator('.gallery code').evaluate_all(
                'blocks => blocks.every(e => e.scrollWidth <= e.clientWidth)'), width
            # The sorting card must remain a real tab stop even in the desktop grid.
            page.locator('.gallery li > a').nth(-2).focus()
            last_link = page.locator('.gallery .full > a:focus-visible')
            page.keyboard.press('Tab')
            assert last_link.count() == 1, width
            page.keyboard.press('Enter')
            page.wait_for_url(base + 'Proved-sorting/')
            check_lean(page.locator('.lean-run-source code.hl.lean.block').first)
        # Only the home page is laid out as cards; other Blog pages keep one column.
        for path in ['blog/', 'blog/page/', 'blog/notes/2026-10-8-running-lean-in-a-post/']:
            page.goto(base + path)
            assert page.locator('article.landing').count() == (1 if path == 'blog/' else 0), path
        check_moved(browser, base)
        if args.site:
            # GitHub Pages serves the site below the host root.
            directory = (root / args.site).resolve()
            with serve_directory(directory.parent) as parent:
                check_moved(browser, parent + directory.name + '/')
        checks.append('former page addresses reach their page at the host root and below it'
                      if args.site else 'former page addresses reach their page')
        page.goto(base)
        checks.append('landing and Manual highlight Lean; sorting opens by keyboard at both widths; the opening example runs')
        for path, declaration, role, value, genre in [
            ('checks/Greeting/', 'LeanRunGate.greet', 'greet', '世界 🌍', 'Manual'),
            ('checks/Exact-natural-numbers/', 'LeanRunGate.double', 'double', '9007199254740993', 'Manual'),
            ('checks/HTML-greeting/', 'LeanRunGate.htmlGreeting', 'htmlGreeting', '<b>& Ada', 'Manual'),
            ('checks/Illuminate-diagrams/', 'LeanRunGate.diagram', 'diagram', '6', 'Manual'),
            ('blog/page/', 'LeanRunGate.Helper.twice', 'twice', '9007199254740993', 'Blog'),
            ('blog/notes/2026-10-8-running-lean-in-a-post/', 'LeanRunBlog.Examples.greet', 'greet', '世界 🌍', 'Blog'),
            ('blog/notes/2026-10-8-running-lean-in-a-post/', 'LeanRunBlog.Examples.card', 'card', '<b>& Ada', 'Blog'),
            ('blog/notes/2026-10-8-running-lean-in-a-post/', 'LeanRunBlog.Examples.count', 'count', '11', 'Blog'),
            ('slides/', 'LeanRunGate.Helper.twice', 'twice', '9007199254740993', 'Slides'),
            ('slides/', 'LeanRunBlog.Examples.greet', 'greet', '世界 🌍', 'Slides'),
            ('slides/', 'LeanRunBlog.Examples.card', 'card', '<b>& Ada', 'Slides'),
            ('slides/', 'LeanRunBlog.Examples.count', 'count', '11', 'Slides'),
        ]:
            print(f'CHECK {genre} {path} {role}', flush=True)
            response = page.goto(base + path)
            assert response.status == 200, (path, response.status)
            page.wait_for_selector('.lean-run[data-enhanced]')
            if genre == 'Slides':
                page.wait_for_function('globalThis.Reveal?.isReady()')
                page.evaluate('document.fonts.ready')
                page.wait_for_function('!Reveal.getViewportElement().classList.contains("loading-scroll-mode")')
                index = {'twice': 0, 'greet': 1, 'count': 2, 'card': 3}[role]
                page.evaluate('(n) => Reveal.slide(n, 0)', index)
                if page.evaluate('Reveal.isScrollView()'):
                    # Scroll-mode slide() can stop at the preceding snap boundary.
                    # Advance with the public navigation API, as a reader would.
                    for _ in range(6):
                        page.wait_for_timeout(100)
                        current = page.evaluate('Reveal.getIndices().h')
                        if current == index: break
                        page.evaluate('Reveal.next()' if current < index else 'Reveal.prev()')
                page.wait_for_function('(n) => Reveal.getIndices().h === n', arg=index)
                if role == 'greet':
                    page.evaluate('Reveal.nextFragment()')
            form = page.locator('.lean-run[data-experiment*="' + declaration + '"]').first
            form.locator('input').fill(value)
            form.locator('[type=submit]').click()
            page.wait_for_function("e => ['success', 'failed'].includes(e.dataset.state)",
                                   arg=form.element_handle(), timeout=60000)
            assert form.get_attribute('data-state') == 'success', form.inner_text()
            expected = oracle(role, value, genre)
            if role not in ['htmlGreeting', 'diagram', 'card']:
                assert form.locator('.lean-run-output').text_content() == expected
            else:
                frame = form.locator('iframe')
                assert expected in frame.get_attribute('srcdoc')
                assert frame.get_attribute('sandbox') == ''
                if role == 'diagram':
                    assert form.frame_locator('iframe').locator('svg text').count() == 6
                else:
                    assert '&lt;b&gt;&amp; Ada' in frame.get_attribute('srcdoc')
                    assert form.frame_locator('iframe').locator('b').count() == 0
            checks.append(f'{path}: edited input executes through the hosted worker and matches native Lean')
        # Qualify the new bounded controls and inline functions on the actual deployment.
        page.set_viewport_size({'width': 1280, 'height': 1000})
        for genre, path, owner in [
            ('Manual', 'checks/', 'LeanRunGate.Chapter'),
            ('Blog', 'blog/page/', 'LeanRunBlog.Page'),
            ('Slides', 'slides/', 'LeanRunSlides.Deck')]:
            for role, values in [('flip', ['false', 'true']),
                                 ('increment', ['9007199254740993', '18446744073709551615']),
                                 ('lines', [' a \n世界 🌍\n\n<b>&\n'])]:
                location = path if genre != 'Manual' else path + ('Multiline-text/' if role == 'lines' else 'Typed-inputs/')
                page.goto(base + location)
                page.wait_for_selector('.lean-run[data-enhanced]')
                if genre == 'Slides':
                    page.wait_for_function('Reveal.isReady()')
                    index = {'flip': 4, 'increment': 5, 'lines': 6}[role]
                    page.evaluate('(n) => Reveal.slide(n, 0)', index)
                    page.wait_for_function('(n) => Reveal.getIndices().h === n', arg=index)
                form = page.locator('.lean-run[data-experiment*="LeanRunTyped.Examples.' + role + '"]').first
                for value in values:
                    field = form.locator('input, select, textarea')
                    if role == 'flip': field.select_option(value)
                    else: field.fill(value)
                    form.locator('[type=submit]').click()
                    page.wait_for_function("e => ['success', 'failed'].includes(e.dataset.state)",
                                           arg=form.element_handle(), timeout=60000)
                    assert form.get_attribute('data-state') == 'success', form.inner_text()
                    expected = json.loads(subprocess.check_output(
                        [str(root / '.lake/build/bin/lean-run-typed-oracle'), role, value], text=True))
                    assert form.locator('.lean-run-output').text_content() == expected
                checks.append(genre + ': hosted ' + role + ' control agrees with native Lean')
        for path, owner, role in [
            ('blog/page/', 'LeanRunBlog.Page', 'page'),
            ('blog/notes/2026-10-8-running-lean-in-a-post/', 'LeanRunBlog.Post', 'post'),
            ('slides/', 'LeanRunSlides.Deck', 'slide')]:
            for function in ['greet', 'card']:
                page.goto(base + path)
                page.wait_for_selector('.lean-run[data-enhanced]')
                if role == 'slide':
                    page.wait_for_function('Reveal.isReady()')
                    index = 7 if function == 'greet' else 9
                    page.evaluate('(n) => Reveal.slide(n, 0)', index)
                    page.wait_for_function('(n) => Reveal.getIndices().h === n', arg=index)
                    if function == 'greet': page.evaluate('Reveal.nextFragment()')
                form = page.locator('.lean-run[data-experiment*="' + owner + '.Inline.' + function + '"]').first
                value = '世界 🌍 <b>&'
                form.locator('input').fill(value)
                form.locator('[type=submit]').click()
                page.wait_for_function("e => ['success', 'failed'].includes(e.dataset.state)",
                                       arg=form.element_handle(), timeout=60000)
                assert form.get_attribute('data-state') == 'success', form.inner_text()
                expected = oracle(role + ('InlineGreet' if function == 'greet' else 'InlineCard'), value, 'Blog')
                if function == 'greet':
                    assert form.locator('.lean-run-output').text_content() == expected
                else:
                    assert expected in form.locator('iframe').get_attribute('srcdoc')
                    assert form.locator('iframe').get_attribute('sandbox') == ''
                    assert form.frame_locator('iframe').locator('b').count() == 0
                checks.append(path + ': hosted inline ' + function + ' agrees with native Lean')
        # Frames are rendered by Lean in the worker and mounted by the native
        # browser presenter. Compare every displayed frame to Lean.
        for genre, path in [('Manual', 'checks/Stack-stepper/'), ('Blog', 'blog/page/'),
                            ('Blog', 'blog/notes/2026-10-8-running-lean-in-a-post/'),
                            ('Slides', 'slides/')]:
            page.goto(base + path)
            page.wait_for_selector('.lean-run[data-enhanced]')
            if genre == 'Slides':
                page.wait_for_function('Reveal.isReady()')
                page.evaluate('Reveal.slide(10, 0)')
                page.wait_for_function('Reveal.getIndices().h === 10')
            form = page.locator('.lean-run[data-experiment*="LeanRunSequence.Examples.stackView"]')
            value = '9007199254740993 2 *'
            form.locator('input[type=text]').fill(value)
            form.locator('[type=submit]').click()
            page.wait_for_function("e => ['success', 'failed'].includes(e.dataset.state)",
                                   arg=form.element_handle(), timeout=60000)
            assert form.get_attribute('data-state') == 'success', form.inner_text()
            expected = json.loads(oracle('sequence', value, 'Manual'))
            for index, frame in enumerate(expected['frames']):
                form.locator(f'[data-step="{index}"]').click()
                assert frame['html'] in form.locator('iframe').get_attribute('srcdoc')
                assert form.locator('iframe').get_attribute('sandbox') == ''
                assert form.locator('.lean-run-sequence-error').text_content() == (frame['error'] or '')
                assert form.locator('.lean-run-sequence-position').text_content() == (
                    f"Step {index + 1} of {len(expected['frames'])}: {frame['label']}")
            checks.append(path + ': Lean DOM selection displays every exact native sequence frame')
        for genre, path in [('Manual', 'checks/Game-of-Life/'), ('Blog', 'blog/page/'),
                            ('Blog', 'blog/notes/2026-10-8-running-lean-in-a-post/'),
                            ('Slides', 'slides/')]:
            page.goto(base + path)
            page.wait_for_selector('.lean-run[data-enhanced]')
            if genre == 'Slides':
                page.wait_for_function('Reveal.isReady()')
            form = page.locator('.lean-run[data-experiment*="LeanRunSequence.Life.lifeView"]')
            if genre == 'Slides':
                form.evaluate('e => {const sections=[...document.querySelectorAll(".reveal .slides > section")];Reveal.slide(sections.indexOf(e.closest(".reveal .slides > section")),0);}')
                form.wait_for(state='visible')
            seed = '.#.\n..#\n###'
            form.locator('textarea').fill(seed)
            form.locator('[type=submit]').click()
            page.wait_for_function("e => ['success', 'failed'].includes(e.dataset.state)",
                                   arg=form.element_handle(), timeout=60000)
            assert form.get_attribute('data-state') == 'success', form.inner_text()
            expected = json.loads(oracle('life', seed, 'Manual'))
            assert len(expected) == 141
            for index, frame in enumerate(expected[:14]):
                if index:
                    form.locator('.lean-run-step').click()
                    page.wait_for_function("e => ['success', 'failed'].includes(e.dataset.state)",
                                           arg=form.element_handle(), timeout=60000)
                    assert form.get_attribute('data-state') == 'success', form.inner_text()
                assert frame['html'] in form.locator('iframe[data-preview="current"]').get_attribute('srcdoc')
                assert form.locator('.lean-run-sequence-error').text_content() == ''
            checks.append(path + ': Life advances beyond its former limit and agrees with native Lean')
        assert not errors, errors
        checks.append('no uncaught browser errors')
        browser.close()

    result = {'sharedHostHashes': shared_hashes, 'build': build_identity, 'url': base, 'checks': checks, 'publication': plan, 'blogPublication': plans['Blog'],
              'slidesPublication': plans['Slides'], 'runtimeResponses': runtime_responses}
    (root / args.output).write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps({'url': base, 'checks': checks}, indent=2, ensure_ascii=False))
