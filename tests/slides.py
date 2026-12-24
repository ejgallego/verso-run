"""Native Slides publication and real Reveal/worker behavior at root and nested URLs."""
from harness import chromium_executable, run_command, inventory, only_shown_slide_workers, serve_directory
import argparse, functools, json, shutil, subprocess, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--output', default='_out/slides-acceptance')
output = Path(parser.parse_args().output).resolve()
output.mkdir(parents=True, exist_ok=True)
checks = []
command = functools.partial(run_command, output=output, cwd=ROOT)

def record(name):
    checks.append({'test': name, 'result': 'pass'})
    print('PASS', name, flush=True)


def oracle(role, value):
    return json.loads(subprocess.check_output(
        [str(ROOT/'.lake/build/bin/lean-run-blog-oracle'), role, value], text=True))

site = output/'site'
command(['lake', 'exe', 'lean-run-slides-demo', '--output', str(site)], 'generate')
plan = json.loads((site/'lean-run/publication.json').read_text())
assert set(plan['programs']) == {'LeanRunSlides.Deck'}
assert len(plan['programs']['LeanRunSlides.Deck']) == 15
assert plan['runtimeModule'].startswith('lean-run/resources/')
assert len(list(site.rglob('runtime.js'))) == 1
assert len(list(site.rglob('bundle.json'))) == 1  # runtime
deck_packs = {entry['pack'] for entry in plan['programs']['LeanRunSlides.Deck'].values()}
controller = plan['playback']['pack']
assert len(deck_packs) == 1 and controller not in deck_packs
assert {p.relative_to(site).as_posix() for p in site.rglob('*.virres')} == deck_packs | {controller}
record('the deck and its playback controller publish separate programs with one runtime')
(output/'lean-toolchain').write_text((ROOT/'lean-toolchain').read_text())
command([str(ROOT/'.lake/build/bin/lean-run-slides-demo'), '--output', str(output/'native-only')],
        'native-only', cwd=output)
assert plan == json.loads((output/'native-only/lean-run/publication.json').read_text())
assert inventory(site/'lean-run') == inventory(output/'native-only/lean-run')
record('Slides native generator runs outside checkout with embedded code and assets')
accepted = (site/'lean-run/publication.json').read_bytes()
index = (site/'index.html').read_bytes()
for mode, reason in [('missing', 'no published program bundle'),
                     ('malformed', 'Invalid Slides Lean Run metadata'),
                     ('collision', 'Filename collision in config')]:
    for destination in [site, output/('rejected-'+mode)]:
        error = command(['lake', 'exe', 'lean-run-slides-demo', '--check', mode, '--output', str(destination)],
                        mode+'-'+destination.name, expected=1)
        assert reason in error, error
    assert (site/'lean-run/publication.json').read_bytes() == accepted
    assert (site/'index.html').read_bytes() == index
    assert not (output/('rejected-'+mode)/'index.html').exists()
    assert not (output/('rejected-'+mode)/'lean-run/publication.json').exists()
    record(mode+' fails before any fresh or accepted slide publication is overwritten')


served = output/'served'
for prefix in ['root', 'nested/prefix/slides']:
    shutil.copytree(site, served/prefix, dirs_exist_ok=True)
with serve_directory(served) as base:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium_executable(p))
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def form(name):
            return page.locator('.lean-run[data-experiment*="'+name+'"]').first

        def settle():
            # Wait until the scroll view has stopped moving for five frames.
            page.evaluate("""() => new Promise(done => {
                const viewport = document.querySelector('.reveal-viewport');
                let last = viewport.scrollTop, still = 0;
                const tick = () => {
                    const top = viewport.scrollTop;
                    still = top === last ? still + 1 : 0; last = top;
                    if (still >= 5) done(); else requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            })""")

        def slide(index):
            page.evaluate('(n) => Reveal.slide(n, 0)', index)
            if page.evaluate('Reveal.isScrollView()'):
                # A wheel scroll or snap still in flight can carry the view past
                # the requested slide, which stops its consoles; retry until the
                # view comes to rest on it.
                for _ in range(6):
                    settle()
                    current = page.evaluate('Reveal.getIndices().h')
                    if current == index: break
                    page.evaluate('Reveal.next()' if current < index else 'Reveal.prev()')
            page.wait_for_function('(n) => Reveal.getIndices().h === n', arg=index)

        def no_workers():
            only_shown_slide_workers(page)

        def call(selected, value, keyboard=False):
            selected.locator('input').fill(value)
            if keyboard: selected.locator('input').press('Enter')
            else: selected.locator('[type=submit]').click()
            page.wait_for_function('e => ["success", "failed"].includes(e.dataset.state)',
                                   arg=selected.element_handle(), timeout=30000)
            assert selected.get_attribute('data-state') == 'success', selected.inner_text()
            return selected.locator('.lean-run-output').text_content()

        for prefix in ['root', 'nested/prefix/slides']:
            page.goto(base+prefix+'/')
            page.wait_for_selector('.lean-run[data-enhanced]', state='attached')
            page.wait_for_function('Reveal.isReady()')
            no_workers()
            selected = form('LeanRunGate.Helper.twice')
            assert selected.locator('.lean-run-source .hl.lean').count() > 0
            assert selected.locator('[data-verso-hover]').count() > 0
            for value in ['0', '9007199254740993', '9'*128]:
                assert call(selected, value) == oracle('twice', value)
            selected.locator('input').press('ArrowRight')
            assert page.evaluate('Reveal.getIndices().h') == 0
            assert call(selected, '21', keyboard=True) == oracle('twice', '21')
            assert page.evaluate('Reveal.getIndices().h') == 0
            record(prefix+': native highlighting, workers only for the shown slide, exact Nat, and keyboard submission')
            # Remotes send PageDown or arrows; a focused button must not keep them from the deck.
            selected.locator('[type=submit]').focus()
            page.keyboard.press('PageDown')
            page.wait_for_function('Reveal.getIndices().h === 1')
            page.keyboard.press('PageUp')
            page.wait_for_function('Reveal.getIndices().h === 0')
            record(prefix+': deck navigation keys pass through focused buttons')
            # Reuse the actual DOM node, not a clone. Retired listeners must not
            # submit to disposed hosts or accumulate across observer refreshes.
            try:
                selected.evaluate('''async element => {
                    const {enhance} = await import(new URL('lean-run/renderer.js', location.href));
                    const {ExperimentHost} = await import(new URL('lean-run/host.js', location.href));
                    const owner = enhance(element);
                    if (enhance(element) !== owner) throw new Error('enhance lost placement identity');
                    const invoke = ExperimentHost.prototype.invoke;
                    const attempts = [];
                    globalThis.placementProbe = {ExperimentHost, invoke, attempts, retired:owner};
                    ExperimentHost.prototype.invoke = function(input) {
                        attempts.push({disposed:this.disposed});
                        return invoke.call(this,input);
                    };
                    const parent = element.parentNode;
                    const form = element.querySelector('form');
                    for (let i=0;i<3;i++) {
                        element.remove();
                        await new Promise(resolve => setTimeout(resolve,0));
                        form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
                        if (attempts.length) throw new Error('disposed form still submitted');
                        parent.append(element);
                        await new Promise(resolve => setTimeout(resolve,0));
                        const current = enhance(element);
                        if (current === owner || current.signal.aborted) throw new Error('placement was not reacquired');
                    }
                    if (!owner.signal.aborted) throw new Error('old placement was not disposed');
                }''')
                no_workers()
                assert call(selected, '21', keyboard=True) == oracle('twice', '21')
                assert page.evaluate('placementProbe.attempts') == [{'disposed': False}]
                page.evaluate('placementProbe.retired.dispose(); placementProbe.retired.stop()')
                assert selected.get_attribute('data-state') == 'success'
                assert selected.locator('.lean-run-output').text_content() == oracle('twice', '21')
            finally:
                page.evaluate('''() => {
                    if (globalThis.placementProbe) {
                        placementProbe.ExperimentHost.prototype.invoke = placementProbe.invoke;
                        delete globalThis.placementProbe;
                    }
                }''')
            record(prefix+': same-node reinsertion releases retired bindings and submits to exactly one live host')
            slide(1)
            assert selected.get_attribute('data-state') == 'stopped'
            greeting = form('LeanRunBlog.Examples.greet')
            assert greeting.locator('[type=submit]').is_disabled()
            # A hidden form cannot start a worker even through synthetic submission.
            greeting.locator('form').evaluate('(e) => e.dispatchEvent(new Event("submit", {bubbles:true,cancelable:true}))')
            assert greeting.locator('.lean-run-status').text_content().strip() == 'Ready'
            no_workers()
            page.evaluate('Reveal.nextFragment()')
            assert call(greeting, '世界 🌍 <b>&') == oracle('greet', '世界 🌍 <b>&')
            assert greeting.locator('.lean-run-output b').count() == 0
            page.evaluate('Reveal.prevFragment()')
            assert greeting.get_attribute('data-state') == 'stopped'
            assert greeting.locator('.lean-run-output').text_content() == ''
            assert greeting.locator('[type=submit]').is_disabled()
            page.evaluate('Reveal.nextFragment()')
            assert call(greeting, 'fresh fragment') == oracle('greet', 'fresh fragment')
            record(prefix+': native fragment show/hide stops its worker and supports fresh invocation')
            slide(2)
            count = form('LeanRunBlog.Examples.count')
            assert count.locator('div.lean-run-source').count() == 1
            assert call(count, '10') == oracle('count', '10')
            for stop_by_slide in [False, True]:
                count.locator('input').fill('1000000000000')
                count.locator('[type=submit]').click()
                page.wait_for_function('e => e.dataset.state === "running"', arg=count.element_handle(), timeout=30000)
                if stop_by_slide: slide(3)
                else: count.locator('.lean-run-stop').click()
                assert count.get_attribute('data-state') == 'stopped'
                slide(2)
                assert call(count, '11') == oracle('count', '11')
            record(prefix+': real synchronous Stop and slide navigation terminate work before fresh rerun')
            slide(3)
            card = form('LeanRunBlog.Examples.card')
            assert call(card, '<b>& Ada') == ''
            frame = card.locator('iframe')
            assert oracle('card', '<b>& Ada') in frame.get_attribute('srcdoc')
            assert frame.get_attribute('sandbox') == ''
            assert card.frame_locator('iframe').locator('b').count() == 0
            slide(0)
            assert frame.get_attribute('srcdoc') is None
            assert frame.is_hidden()
            no_workers()
            record(prefix+': escaped isolated HTML preview and all workers are cleared on navigation')

            life = form('LeanRunSequence.Life.lifeView')
            life_index = life.evaluate('e => Reveal.getSlides().indexOf(e.closest(".slides > section"))')
            slide(life_index)
            assert life.locator('div.lean-run-source').count() == 1
            run_box = life.locator('[type=submit]').bounding_box()
            assert run_box['y'] >= 0 and run_box['y'] + run_box['height'] <= 900
            life.locator('[type=submit]').click()
            page.wait_for_function('e => e.dataset.state === "success"',
                                   arg=life.element_handle(), timeout=30000)
            life.frame_locator('iframe[data-preview="current"]').locator('svg').wait_for()
            preview = life.locator('.lean-run-automaton-preview')
            # The slide scrolls the new board into sight without the reader scrolling.
            page.wait_for_function('e => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }',
                                   arg=preview.element_handle())
            assert life.locator('.lean-run-status').bounding_box()['y'] >= 0
            box = preview.bounding_box()
            assert box['y'] >= 0 and box['y'] + box['height'] <= 900
            # The slide scrolls; Reveal's fixed viewport must not move to reveal overflow.
            assert life.evaluate('e => e.closest(".slides > section").scrollTop') > 0
            assert page.evaluate('window.scrollY') == 0
            page.screenshot(path=str(output/f"life-{prefix.replace('/', '-')}.png"))
            slide(0)
            assert life.get_attribute('data-state') == 'stopped'
            no_workers()
            record(prefix+': expanded Life source and Run fit; Run scrolls the slide to its status and live board')

        # Failure and cancellation during acquisition use the shared host guards.
        # A shown slide opens its programs before Run: fail the program first.
        program = plan['programs']['LeanRunSlides.Deck']['LeanRunBlog.Examples.count']['pack']
        page.route('**/'+program, lambda route: route.fulfill(status=404, body='missing'))
        page.reload()
        # Reload preserves Reveal's selected slide. Initialization does not
        # require the first form to be on that slide.
        page.wait_for_selector('.lean-run[data-enhanced]', state='attached')
        page.wait_for_function('Reveal.isReady()')
        slide(2)
        count = form('LeanRunBlog.Examples.count')
        count.locator('[type=submit]').click()
        page.wait_for_function('e => e.dataset.state === "failed"', arg=count.element_handle(), timeout=30000)
        assert '404' in count.locator('.lean-run-output').text_content()
        page.unroute('**/'+program)
        assert call(count, '12') == oracle('count', '12')
        record('Slides program failure reports text and explicit retry recovers')
        # An edit keeps the idle worker for the next Run; leaving the slide
        # releases it, so this Run must acquire its program again.
        # Showing the slide opens the program again before Run, so hold it first.
        held = []
        page.route('**/'+program, lambda route: held.append(route))
        slide(0); slide(2)
        count.locator('input').fill('1000000000000')
        count.locator('[type=submit]').click()
        deadline = time.monotonic() + 5
        while not held and time.monotonic() < deadline:
            page.wait_for_timeout(50)
        assert held, 'the worker acquisition request must be held before navigation'
        assert count.get_attribute('data-state') == 'loading'
        slide(0)
        assert count.get_attribute('data-state') == 'stopped'
        for route in held:
            route.fulfill(status=404, body='late failure')
        page.unroute('**/'+program)
        page.wait_for_timeout(100)
        assert count.get_attribute('data-state') == 'stopped'
        assert count.locator('.lean-run-output').text_content() == ''
        slide(2)
        assert call(count, '13') == oracle('count', '13')
        record('navigation during invocation cannot publish a stale result; return permits a fresh call')
        slide(0)
        assert call(form('LeanRunGate.Helper.twice'), '21') == oracle('twice', '21')
        for width, height in [(1280, 900), (844, 390), (390, 900)]:
            page.set_viewport_size({'width': width, 'height': height})
            page.wait_for_function('document.documentElement.scrollWidth <= innerWidth')
            page.wait_for_function('getComputedStyle(Reveal.getRevealElement()).getPropertyValue("--lean-run-scale") === String(Reveal.getScale())')
            if width < 1280:
                # Reveal scales the canvas down; controls keep a 44 px target and text stays readable.
                selected = form('LeanRunGate.Helper.twice')
                assert selected.locator('[type=submit]').bounding_box()['height'] >= 43.5
                rendered = selected.evaluate("""e => ["button", "label", ".hl.lean.block"].map(s =>
                    parseFloat(getComputedStyle(e.querySelector(s)).fontSize) * Reveal.getScale())""")
                assert min(rendered) >= 14.5, rendered
            result = form('LeanRunGate.Helper.twice').locator('.lean-run-output')
            assert result.bounding_box()['width'] > 0.8 * form('LeanRunGate.Helper.twice').bounding_box()['width']
            # The console's result box, not Reveal's centred and shadowed pre.
            assert result.evaluate('e => getComputedStyle(e).boxShadow') == 'none'
            empty = page.evaluate('[...document.querySelectorAll(".reveal .lean-run-output:empty")].map(e => getComputedStyle(e).display)')
            assert empty and set(empty) == {'none'}, empty
            page.screenshot(path=str(output/f'slides-{width}x{height}.png'))
        record('Reveal and Run controls fit desktop, landscape phone and narrow viewports')
        page.wait_for_function('Reveal.isScrollView()')
        page.evaluate('document.fonts.ready')
        # Each slide starts at the top of its page and fills the screen-tall part
        # Reveal keeps in view (pages with fragments are taller, to scroll through
        # them), so nothing is clipped at its bottom edge: a taller slide scrolls.
        pages = page.evaluate("""() => [...document.querySelectorAll('.scroll-page')].map(p => {
            const s = p.querySelector('section'), b = s.getBoundingClientRect();
            const a = p.querySelector('.scroll-page-sticky').getBoundingClientRect();
            const scroll = s.scrollHeight > s.clientHeight;
            return {top: b.top - a.top, bottom: b.bottom - a.bottom, height: innerHeight,
                    scrollable: !scroll || getComputedStyle(s).overflowY === 'auto'};
        })""")
        assert pages and all(abs(p['top']) < 1 and abs(p['bottom']) <= 1 and p['scrollable'] for p in pages), pages
        heading = page.locator('.scroll-page').nth(0).locator('h1, h2').first.bounding_box()
        assert 0 <= heading['y'] - page.locator('.scroll-page').nth(0).bounding_box()['y'] <= 40, heading
        # Captions and positions that views add after Run stay readable too.
        rendered = form('LeanRunGate.Helper.twice').evaluate("""e => ['lean-run-sequence-position', 'lean-run-canvas-caption',
            'lean-run-scene3d-hint', 'lean-run-scene3d-caption'].map(name => {
            const probe = e.appendChild(document.createElement('span'));
            probe.className = name; probe.textContent = 'x';
            const size = parseFloat(getComputedStyle(probe).fontSize) * Reveal.getScale();
            probe.remove(); return size;
        })""")
        assert min(rendered) >= 14.5, rendered
        page.screenshot(path=str(output/'slides-scroll-view.png'))
        record('narrow scroll view starts each slide at the top of its page and keeps it unclipped')
        slide(2)
        count = form('LeanRunBlog.Examples.count')
        count.locator('input').fill('1000000000000')
        count.locator('[type=submit]').click()
        page.wait_for_function('e => e.dataset.state === "running"', arg=count.element_handle(), timeout=30000)
        page.mouse.move(200, 700)
        page.mouse.wheel(0, 1500)
        page.wait_for_function('Reveal.getIndices().h !== 2')
        assert count.get_attribute('data-state') == 'stopped'
        no_workers()
        record('mobile scroll navigation stops an actual running worker')
        slide(2)
        count.locator('input').fill('1000000000000')
        count.locator('[type=submit]').click()
        page.wait_for_function('e => e.dataset.state === "running"', arg=count.element_handle(), timeout=30000)
        before = count.get_attribute('data-instance')
        page.set_viewport_size({'width': 1280, 'height': 900})
        page.wait_for_function('!Reveal.isScrollView()')
        page.wait_for_function('(id) => [...document.querySelectorAll(".lean-run")].every(e => e.dataset.enhanced) && !document.querySelector(`[data-instance="${id}"]`)', arg=before)
        no_workers()
        slide(2)
        assert call(form('LeanRunBlog.Examples.count'), '14') == oracle('count', '14')
        record('leaving scroll view disposes detached workers and rebinds restored controls')
        plain = browser.new_context(java_script_enabled=False)
        tab = plain.new_page()
        tab.goto(base+'root/')
        tab.set_viewport_size({'width': 390, 'height': 900})
        assert tab.evaluate('document.documentElement.scrollWidth <= innerWidth')
        for name in ['LeanRunGate.Helper.twice', 'LeanRunBlog.Examples.count']:
            selected = tab.locator('.lean-run[data-experiment*="'+name+'"]').first
            assert 'public def' in selected.locator('.lean-run-source').text_content()
            assert selected.locator('.lean-run-source').is_visible()
            assert selected.locator('[type=submit]').is_disabled()
            # Without Reveal the page is not scaled, so canvas compensation must not apply.
            assert selected.locator('.hl.lean.block').evaluate('e => parseFloat(getComputedStyle(e).fontSize)') <= 21
            # No script reports state, so no status claims the console is ready.
            assert not selected.locator('.lean-run-status').is_visible()
        plain.close()
        record('Slides retain native source and disabled controls without JavaScript')
        assert not errors, errors
        record('no uncaught Slides browser errors')
        browser.close()
(output/'results.json').write_text(json.dumps({'checks': checks, 'publication': plan}, indent=2)+'\n')
print(f'{len(checks)} Slides checks passed; evidence: {output}', flush=True)
