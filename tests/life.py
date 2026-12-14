"""Known Life rules and real worker/native generation views in all genres."""
import argparse, functools, json, shutil, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
from harness import chromium_executable, run_command, serve_directory, wait_until_still

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--output', default='_out/life-acceptance')
parser.add_argument('--site', help='reuse the sequence campaign native output')
args = parser.parse_args()
output = Path(args.output).resolve(); output.mkdir(parents=True, exist_ok=True)
checks = []

def record(name):
    checks.append({'test': name, 'result': 'pass'})
    print('PASS', name, flush=True)

command = functools.partial(run_command, output=output, cwd=ROOT)

def oracle(seed):
    return json.loads(json.loads(subprocess.check_output(
        [str(ROOT/'.lake/build/bin/lean-run-oracle'), 'life', seed], text=True)))

command(['lake','env','lean','tests/Life.lean'], 'rules')
record('Lean rules: block, blinker, extinction, translated glider, dead boundaries, parsing and output budget')
site = Path(args.site).resolve() if args.site else output/'site'
if not args.site:
    command(['lake','exe','lean-run-demo','--output',str(site/'manual'),'--with-tex'],'manual')
    command(['lake','exe','lean-run-blog-demo','--output',str(site/'blog')],'blog')
    command(['lake','exe','lean-run-slides-demo','--output',str(site/'slides')],'slides')
served = output/'served'
for prefix in ['root','nested/prefix']:
    for genre, source in [('manual',site/'manual/html-multi'),('blog',site/'blog'),('slides',site/'slides')]:
        shutil.copytree(source,served/prefix/genre,dirs_exist_ok=True)

with serve_directory(served) as base:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium_executable(p))
        page = browser.new_page(viewport={'width':1280,'height':1000})
        errors = []; page.on('pageerror',lambda error: errors.append(str(error)))
        page.add_init_script("""globalThis.advanceRequests = 0;
          globalThis.invokeRequests = 0;
          globalThis.terminatedWorkers = 0;
          globalThis.openRequests = 0;
          const terminate = Worker.prototype.terminate;
          Worker.prototype.terminate = function() {
            ++terminatedWorkers;
            return terminate.call(this);
          };
          const send = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function(data, ...rest) {
            if (data.operation === 'advance') ++advanceRequests;
            if (data.operation === 'invoke') ++invokeRequests;
            if (data.operation === 'open') ++openRequests;
            return send.call(this, data, ...rest);
          };""")
        def form(): return page.locator('.lean-run[data-experiment*="LeanRunSequence.Life.lifeView"]').first
        def visit(prefix,genre,path):
            page.goto(base+prefix+'/'+genre+'/'+path)
            page.wait_for_selector('.lean-run[data-enhanced]', state='attached')
            if genre=='slides':
                page.wait_for_function('Reveal.isReady()')
                form().evaluate('e => {const sections=[...document.querySelectorAll(".reveal .slides > section")];Reveal.slide(sections.indexOf(e.closest(".reveal .slides > section")),0);}')
                form().wait_for(state='visible')
        def current(frame):
            assert frame['html'] in form().locator('iframe[data-preview="current"]').get_attribute('srcdoc')
            assert form().locator('iframe[data-preview="current"]').get_attribute('sandbox') == ''
            assert form().locator('.lean-run-sequence-error').text_content() == (frame['error'] or '')
            assert form().locator('.lean-run-sequence-position').text_content() == frame['label']
        def step(frame):
            form().locator('.lean-run-step').click()
            page.wait_for_function('e => ["success","failed"].includes(e.dataset.state)',arg=form().element_handle())
            assert form().get_attribute('data-state') == 'success', form().inner_text()
            current(frame)
        def run(seed, count=12):
            form().locator('textarea').fill(seed)
            form().locator('[type=submit]').click()
            page.wait_for_function('e => ["success","failed","invalid input"].includes(e.dataset.state)',arg=form().element_handle(),timeout=30000)
            wait_until_still(form())
            expected = oracle(seed)
            # A seed that cannot start a session reports invalid input, not success.
            assert form().get_attribute('data-state')==('invalid input' if expected[0]['error'] else 'success'),form().inner_text()
            current(expected[0])
            if expected[0]['error']:
                assert form().locator('.lean-run-status').inner_text().strip() == 'Invalid input'
                # The message is at the seed field, in the status's error colour.
                message = form().locator('.lean-run-input-error')
                assert message.is_visible() and message.text_content() == expected[0]['error']
                assert form().locator('textarea').get_attribute('aria-invalid') == 'true'
                assert message.get_attribute('id') in form().locator('textarea').get_attribute('aria-describedby').split()
                assert form().evaluate('e => getComputedStyle(e.querySelector(".lean-run-status")).color === getComputedStyle(e.querySelector(".lean-run-input-error")).color')
                assert form().locator('.lean-run-automaton').is_hidden()
                assert form().locator('.lean-run-automaton-preview').is_hidden()
                assert form().frame_locator('iframe[data-preview="current"]').locator('svg').count() == 0
                assert form().locator('.lean-run-play').is_disabled()
                assert form().locator('.lean-run-step').is_disabled()
            else:
                for frame in expected[1:count+1]: step(frame)
                assert form().frame_locator('iframe[data-preview="current"]').locator('svg').get_attribute('aria-label').startswith('Game of Life generation')
            return expected
        for prefix in ['root','nested/prefix']:
            for genre,path in [('manual','Game-of-Life/'),('blog','page/'),
                               ('blog','notes/2026-10-8-running-lean-in-a-post/'),('slides','')]:
                visit(prefix,genre,path)
                page.wait_for_timeout(250)
                assert form().locator('.lean-run-status').inner_text().strip() == 'Ready'
                assert form().locator('.lean-run-automaton').is_hidden()
                assert page.evaluate('invokeRequests') == 0
                expected=run('.#.\n..#\n###')
                assert len(expected)==141 and all(f['error'] is None for f in expected)
                assert '5 living cells' in expected[12]['html']
                record(prefix+'/'+genre+'/'+path+': editable glider and every Lean generation agree with native execution')
        visit('root','manual','Game-of-Life/')
        # The console opens its program once it settles in view. The first Run
        # uses that worker; Restart ends the session and opens a fresh one.
        page.wait_for_function('() => openRequests === 1')
        terminated = page.evaluate('terminatedWorkers')
        run('.#.\n..#\n###', count=1)
        assert page.evaluate('[openRequests, terminatedWorkers]') == [1, terminated]
        run('...\n###\n...', count=1)
        assert page.evaluate('[openRequests, terminatedWorkers]') == [2, terminated + 1]
        record('first Run uses the worker prepared in view; Restart opens a fresh session worker')
        for seed in ['.##.\n.##.','...\n###\n...','#', '\n'.join(['########']*8)]:
            expected=run(seed)
            assert len(expected)==141 and all(f['error'] is None for f in expected)
        record('still life, blinker, extinction and dense boards execute and render within the worker budget')
        for seed in ['', '#\n..', '#########', '\n'.join(['.']*9), '<script>']:
            expected=run(seed)
            assert expected[0]['error']
            assert form().locator('.lean-run-stop').is_enabled()
            terminated = page.evaluate('terminatedWorkers')
            form().locator('.lean-run-stop').click()
            assert page.evaluate('terminatedWorkers') == terminated + 1
        expected=run('.#.\n..#\n###')
        record('Lean error frames remain stoppable and release their worker; a valid seed recovers')
        form().locator('textarea').fill('#')
        assert form().locator('.lean-run-automaton').is_visible()
        assert 'Restart' in form().locator('.lean-run-input-note').inner_text()
        expected=run('...\n###\n...', count=130)
        record('forward execution passes generations 12 and 128 with exact native agreement')
        assert form().locator('[data-step], input[type=range]').count() == 0
        delay = form().get_by_role('combobox', name='Delay between steps')
        assert delay.input_value() == '200'
        delay.select_option('500')
        assert form().locator('.lean-run-sequence-position').text_content() == 'Generation 130'
        before = form().locator('.lean-run-automaton *').count()
        step(expected[131])
        assert form().locator('.lean-run-automaton *').count() == before
        form().evaluate('e => { e.statusWrites = 0; new MutationObserver(() => ++e.statusWrites).observe(e.querySelector(".lean-run-status"), {childList: true, characterData: true, subtree: true}); }')
        form().locator('.lean-run-play').click()
        page.wait_for_function('e => e.querySelector(".lean-run-sequence-position").textContent === "Generation 134"',arg=form().element_handle())
        assert delay.input_value() == '500'
        delay.select_option('200')
        # Live regions announce each write: playback writes "Playing" once and
        # silences the generation line until it pauses.
        assert form().evaluate('e => e.statusWrites') == 1
        assert form().locator('.lean-run-sequence-position').get_attribute('aria-live') == 'off'
        form().locator('.lean-run-play').click()
        page.wait_for_function('e => e.querySelector(".lean-run-status").textContent === "Paused"',arg=form().element_handle())
        label = form().locator('.lean-run-sequence-position').text_content()
        index = int(label.split()[-1]); current(expected[index])
        page.wait_for_timeout(500)
        assert form().locator('.lean-run-sequence-position').text_content() == label
        step(expected[index+1])
        form().locator('.lean-run-play').click()
        page.wait_for_function('(e) => e.querySelector(".lean-run-sequence-position").textContent !== "Generation '+str(index+1)+'"',arg=form().element_handle())
        form().locator('.lean-run-stop').click()
        assert form().get_attribute('data-state') == 'stopped'
        assert form().locator('.lean-run-automaton').is_hidden()
        page.wait_for_timeout(500)
        assert form().get_attribute('data-state') == 'stopped'
        run('...\n###\n...', count=1)
        record('Play advances continuously, Pause preserves the model, Step advances once and Stop prevents late updates; Run restarts')
        # A second placement uses its own worker/model, while sharing resources.
        page.evaluate("""async url => {
            const original = document.querySelector('.lean-run[data-experiment*="LeanRunSequence.Life.lifeView"]');
            const copy = original.cloneNode(true);
            copy.id = 'independent-life';
            original.after(copy);
            const {enhance} = await import(url);
            enhance(copy);
        }""", base+'root/manual/lean-run/renderer.js')
        other = page.locator('#independent-life')
        other.locator('textarea').fill('.##.\n.##.')
        other.locator('[type=submit]').click()
        page.wait_for_function('e => e.dataset.state === "success"', arg=other.element_handle())
        run('...\n###\n...', count=2)
        expected_other = oracle('.##.\n.##.')
        assert expected_other[0]['html'] in other.locator('iframe[data-preview="current"]').get_attribute('srcdoc')
        other.locator('.lean-run-step').click()
        page.wait_for_function('e => e.dataset.state === "success"', arg=other.element_handle())
        assert expected_other[1]['html'] in other.locator('iframe[data-preview="current"]').get_attribute('srcdoc')
        assert oracle('...\n###\n...')[2]['html'] in form().locator('iframe[data-preview="current"]').get_attribute('srcdoc')
        other.evaluate('e => {e.dispatchEvent(new Event("lean-run-dispose")); e.remove();}')
        record('simultaneous live placements have independent models and can be disposed independently')
        # Editing is a draft even while playback or a transition is active.
        expected = run('...\n###\n...', count=0)
        # Play is the main action while the session plays its seed.
        primary = lambda: form().evaluate('e => [...e.querySelectorAll("[data-primary]")].map(b => b.className || b.type)')
        assert primary() == ['lean-run-play'], primary()
        assert form().locator('.lean-run-play').get_attribute('aria-pressed') is None
        assert form().locator('.lean-run-automaton').get_attribute('role') == 'group'
        assert form().locator('.lean-run-automaton').get_attribute('aria-label') == 'Result of lifeView'
        assert form().locator('.lean-run-view-toolbar').get_attribute('role') == 'group'
        form().locator('.lean-run-play').click()
        # The note's line is reserved while a board is shown: editing moves nothing.
        layout = lambda: form().evaluate('''e => [".lean-run-input-note", ".lean-run-automaton-preview"].map(s => {
            const r = e.querySelector(s).getBoundingClientRect(), o = e.getBoundingClientRect();
            return [r.top - o.top, r.height];
        })''')
        before_edit = layout()
        form().locator('textarea').fill('.##.\n.##.')
        assert primary() == ['submit'], primary()
        after_edit = layout()
        # Font metrics may round the note's line box by a fraction of a pixel.
        assert all(abs(a - b) < .5 for x, y in zip(before_edit, after_edit) for a, b in zip(x, y)), (before_edit, after_edit)
        page.wait_for_function('e => e.querySelector(".lean-run-sequence-position").textContent === "Generation 3"',arg=form().element_handle())
        assert form().locator('.lean-run-status').inner_text() == 'Playing'
        assert expected[3]['html'] in form().locator('iframe[data-preview="current"]').get_attribute('srcdoc')
        assert 'Restart' in form().locator('.lean-run-input-note').inner_text()
        # Restart keeps the old board, dimmed and inert, until the new seed's
        # first frame commits in its place.
        form().evaluate('''e => {
            const view = e.querySelector('.lean-run-automaton');
            globalThis.boardChanges = [];
            globalThis.boardObserver = new MutationObserver(records =>
                boardChanges.push(...records.map(r => r.attributeName + ' was ' + r.oldValue)));
            boardObserver.observe(view, {attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'aria-busy']});
        }''')
        form().locator('[type=submit]').click()
        page.wait_for_function('e => e.querySelector(".lean-run-status").textContent === "Playing" && e.querySelector(".lean-run-sequence-position").textContent === "Generation 2"',arg=form().element_handle())
        page.evaluate('boardObserver.disconnect()')
        assert page.evaluate('boardChanges') == ['aria-busy was null', 'aria-busy was true'], page.evaluate('boardChanges')
        form().locator('.lean-run-play').click()
        page.wait_for_function('e => e.querySelector(".lean-run-status").textContent === "Paused"',arg=form().element_handle())
        index = int(form().locator('.lean-run-sequence-position').text_content().split()[-1])
        assert oracle('.##.\n.##.')[index]['html'] in form().locator('iframe[data-preview="current"]').get_attribute('srcdoc')
        assert form().locator('.lean-run-input-note').inner_text() == ''
        record('seed edits preserve active playback and Restart applies the draft while resuming playback')
        expected = run('...\n###\n...', count=0)
        def hold_preview():
            page.evaluate("""() => {
                const root = document.querySelector('.lean-run-automaton');
                const next = root.querySelector('[data-preview="next"]');
                globalThis.visibleBeforeSwap = root.querySelector('[data-preview="current"]');
                globalThis.loadsHeld = 0;
                const hold = event => { ++loadsHeld; event.stopImmediatePropagation(); };
                next.addEventListener('load', hold);
                globalThis.releasePreview = () => {
                    next.removeEventListener('load', hold);
                    next.dispatchEvent(new Event('load'));
                };
            }""")
        hold_preview()
        count = page.evaluate('advanceRequests')
        form().locator('.lean-run-play').click()
        page.wait_for_function('() => loadsHeld > 0')
        current(expected[0])
        assert page.evaluate('visibleBeforeSwap === document.querySelector(".lean-run-automaton [data-preview=current]")')
        page.wait_for_timeout(400)
        assert page.evaluate('advanceRequests') == count + 1
        current(expected[0])
        form().locator('.lean-run-play').click()  # Pause with a presentation in flight.
        page.evaluate('releasePreview()')
        page.wait_for_function('e => e.dataset.state === "success"',arg=form().element_handle())
        current(expected[1])
        assert not page.evaluate('visibleBeforeSwap === document.querySelector(".lean-run-automaton [data-preview=current]")')
        hold_preview()
        form().locator('.lean-run-step').click()
        page.wait_for_function('() => loadsHeld > 0')
        current(expected[1])
        form().locator('.lean-run-stop').click()
        assert form().get_attribute('data-state') == 'stopped'
        page.evaluate('releasePreview()')
        page.wait_for_timeout(100)
        assert form().get_attribute('data-state') == 'stopped'
        assert form().locator('.lean-run-automaton').is_hidden()
        record('staging retains the visible frame and label, applies paint backpressure, swaps after load, and cannot commit after Stop')

        # A real loaded iframe may stop receiving RAF callbacks on tab hide.
        # Hold only paint scheduling, then dispatch visibility after load has
        # finished, exercising both the presenter and placement pause policy.
        for painted in [0, 1]:
            expected = run('...\n###\n...', count=0)
            count = page.evaluate('advanceRequests')
            page.wait_for_timeout(300)
            assert page.evaluate('advanceRequests') == count  # Run stays paused.
            page.evaluate("""painted => {
                globalThis.heldPaints = new Map();
                let id = 0;
                const raf = requestAnimationFrame, cancel = cancelAnimationFrame;
                globalThis.requestAnimationFrame = callback => {
                    heldPaints.set(++id, callback); return id;
                };
                globalThis.cancelAnimationFrame = id => heldPaints.delete(id);
                globalThis.setHidden = hidden => {
                    Object.defineProperty(document, 'hidden', {configurable:true, value:hidden});
                    document.dispatchEvent(new Event('visibilitychange', {bubbles:true}));
                };
                globalThis.restorePaints = () => {
                    globalThis.requestAnimationFrame = raf;
                    globalThis.cancelAnimationFrame = cancel;
                    delete document.hidden;
                };
                const next = document.querySelector('.lean-run-automaton [data-preview=next]');
                next.addEventListener('load', () => setTimeout(() => {
                    // All load handlers have now run; the host is waiting for paint.
                    if (painted) {
                        const [id, callback] = heldPaints.entries().next().value;
                        heldPaints.delete(id); callback(performance.now());
                    }
                    setHidden(true);
                }, 0), {once:true});
            }""", painted)
            form().locator('.lean-run-play').evaluate('e => e.click()')
            page.wait_for_function('e => document.hidden && e.dataset.state === "success" && e.querySelector(".lean-run-status").textContent === "Paused"', arg=form().element_handle(), polling=100)
            current(expected[1])
            assert page.evaluate('heldPaints.size') == 0
            assert page.evaluate('advanceRequests') == count + 1
            terminated = page.evaluate('terminatedWorkers')
            page.evaluate('setHidden(false); restorePaints()')
            page.wait_for_timeout(300)
            assert page.evaluate('advanceRequests') == count + 1
            step(expected[2])
            assert page.evaluate('terminatedWorkers') == terminated
        record('hiding after iframe load before either paint commits once, pauses without losing the model, and never auto-resumes')

        def hold_new_preview():
            page.evaluate("""() => {
                globalThis.loadsHeld = 0;
                let frame;
                const hold = event => {
                    if (!event.target.matches?.('.lean-run-automaton [data-preview=next]') ||
                        event.target.closest('.lean-run').dataset.state !== 'loading view') return;
                    frame = event.target;
                    ++loadsHeld; event.stopImmediatePropagation();
                };
                document.addEventListener('load', hold, true);
                globalThis.releasePreview = () => {
                    document.removeEventListener('load', hold, true);
                    frame.dispatchEvent(new Event('load'));
                };
            }""")

        run('...\n###\n...', count=0)
        page.evaluate("""globalThis.retiredControls = [...document.querySelectorAll(
            '.lean-run-automaton .lean-run-play, .lean-run-automaton .lean-run-step')];""")
        form().locator('.lean-run-play').click()
        hold_new_preview()
        form().locator('[type=submit]').click()
        page.wait_for_function('() => loadsHeld > 0')
        page.evaluate("""() => {
            Object.defineProperty(document, 'hidden', {configurable:true, value:true});
            document.dispatchEvent(new Event('visibilitychange', {bubbles:true}));
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange', {bubbles:true}));
            releasePreview();
        }""")
        page.wait_for_function('e => e.dataset.state === "success"', arg=form().element_handle())
        assert form().locator('.lean-run-status').inner_text() == 'Paused'
        count = page.evaluate('advanceRequests')
        page.wait_for_timeout(300)
        assert form().locator('.lean-run-sequence-position').inner_text() == 'Generation 0'
        assert page.evaluate('advanceRequests') == count
        # Restart keeps the board and its buttons; the old session's listeners
        # are gone, so one Step makes exactly one advance request.
        assert page.evaluate('retiredControls.every(e => e.isConnected)')
        step(oracle('...\n###\n...')[1])
        page.wait_for_timeout(300)
        assert page.evaluate('advanceRequests') == count + 1
        record('hiding during Restart cancels resume intent even after visibility returns; the old session\'s listeners cannot advance the new one')

        form().locator('.lean-run-play').click()
        hold_new_preview()
        form().locator('[type=submit]').click()
        page.wait_for_function('() => loadsHeld > 0')
        form().locator('.lean-run-stop').click()
        page.evaluate('releasePreview()')
        page.wait_for_timeout(300)
        assert form().get_attribute('data-state') == 'stopped'
        assert form().locator('.lean-run-automaton').is_hidden()
        record('Stop cancels a pending Restart and its playback intent before a late preview load')

        visit('root', 'slides', '')
        run('...\n###\n...', count=1)
        form().locator('.lean-run-play').click()
        page.evaluate('Reveal.slide(0,0)')
        page.wait_for_function('e => ["idle","stopped"].includes(e.dataset.state)',arg=form().element_handle())
        assert form().locator('.lean-run-automaton').is_hidden()
        visit('root', 'manual', 'Game-of-Life/')
        run('...\n###\n...', count=1)
        form().locator('.lean-run-play').click()
        page.evaluate('dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}))')
        assert form().get_attribute('data-state') == 'idle'
        assert form().locator('.lean-run-automaton').is_hidden()
        run('...\n###\n...', count=1)
        record('leaving an active slide stops playback; cached-page lifetime discards the session and permits restart')


        for width in [1280,390]:
            page.set_viewport_size({'width':width,'height':1000})
            run('.#.\n..#\n###')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert form().frame_locator('iframe[data-preview="current"]').locator('svg').bounding_box()['width']<=176
            page.screenshot(path=str(output/f'life-{width}.png'),full_page=True)
        record('desktop/mobile seed and controls fit, with the full SVG board visible')
        context=browser.new_context(java_script_enabled=False);plain=context.new_page()
        for genre,path in [('manual','Game-of-Life/'),('blog','page/')]:
            plain.goto(base+'root/'+genre+'/'+path)
            static=plain.locator('.lean-run[data-experiment*="LeanRunSequence.Life.lifeView"]')
            assert 'lifeView' in static.locator('.lean-run-source').text_content()
            assert static.locator('details.lean-run-source').count() == 0
            assert 'Board.neighbours' in plain.locator('body').inner_text()
            assert 'renderState' in plain.locator('body').inner_text()
            assert static.locator('[type=submit]').is_disabled()
        assert 'lifeView' in (site/'manual/tex/main.tex').read_text()
        context.close()
        assert not errors,errors
        record('all genres retain static source, Manual TeX, and no uncaught browser errors')
        browser.close()
(output/'results.json').write_text(json.dumps({'checks':checks},indent=2)+'\n')
print(f'{len(checks)} Life checks passed; evidence: {output}',flush=True)
