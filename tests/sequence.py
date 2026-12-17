"""Typed Lean sequences and the thin native browser player, with real worker/native agreement."""
from harness import chromium_executable, run_command, serve_directory, wait_until_still
from signatures import scalar_descriptor, type_name
import argparse, functools, json, shutil, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--output', default='_out/sequence-acceptance')
output = Path(parser.parse_args().output).resolve()
output.mkdir(parents=True, exist_ok=True)
checks = []

def record(name):
    checks.append({'test': name, 'result': 'pass'})
    print('PASS', name, flush=True)

command = functools.partial(run_command, output=output, cwd=ROOT)

def oracle(value):
    return json.loads(json.loads(subprocess.check_output(
        [str(ROOT/'.lake/build/bin/lean-run-oracle'), 'sequence', value], text=True)))

command(['lake','env','lean','tests/SequenceAdapter.lean'],'generic-author')
record('shared frame/sequence types, known stack traces and structural initial/frame-count validation')
site = output/'site'
command(['lake','exe','lean-run-demo','--output',str(site/'manual'),'--with-tex'], 'manual')
command(['lake','exe','lean-run-blog-demo','--output',str(site/'blog')], 'blog')
command(['lake','exe','lean-run-slides-demo','--output',str(site/'slides')], 'slides')
plans = {}
for genre, path in [('manual',site/'manual/html-multi'),('blog',site/'blog'),('slides',site/'slides')]:
    plan = plans[genre] = json.loads((path/'lean-run/publication.json').read_text())
    assert 'presenters' not in plan
    for owner, bindings in plan['programs'].items():
        if 'LeanRunSequence.Examples.stackView' in bindings:
            expected_export = bindings['LeanRunSequence.Examples.stackView']['expectedExport']
            assert expected_export['effect'] == 'pure'
            assert expected_export['args'] == [scalar_descriptor('String')]
            assert expected_export['result']['value']['tag'] == 'record'
            assert type_name(expected_export['result']) == 'VersoLeanRun.Sequence'
record('all genres independently classify typed rendered sequence producers without a separate DOM presenter')

served = output/'served'
for prefix in ['root','nested/prefix']:
    for genre,path in [('manual',site/'manual/html-multi'),('blog',site/'blog'),('slides',site/'slides')]:
        shutil.copytree(path,served/prefix/genre,dirs_exist_ok=True)
with serve_directory(served) as base:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium_executable(p))
        page = browser.new_page(viewport={'width':1280,'height':1000})
        # Count evaluator calls directly: consoles open and release workers by
        # themselves as they enter and leave the view.
        page.add_init_script("""globalThis.invokeRequests = 0;
          const send = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function(data, ...rest) {
            if (data?.operation === 'invoke') ++invokeRequests;
            return send.call(this, data, ...rest);
          };""")
        errors = []
        page.on('pageerror',lambda error:errors.append(str(error)))
        def form(): return page.locator('.lean-run[data-experiment*="LeanRunSequence.Examples.stackView"]')
        def visit(prefix,genre,path):
            page.goto(base+prefix+'/'+genre+'/'+path)
            page.wait_for_selector('.lean-run[data-enhanced]')
            if genre == 'slides':
                page.wait_for_function('Reveal.isReady()')
                page.evaluate('Reveal.slide(10,0)')
                page.wait_for_function('Reveal.getIndices().h === 10')
        def run(value, selected=None, *, state="success"):
            f=form() if selected is None else selected;f.locator('input[type=text]').fill(value);f.locator('[type=submit]').click()
            page.wait_for_function('e => ["success","failed","invalid input"].includes(e.dataset.state)',arg=f.element_handle(),timeout=30000)
            assert f.get_attribute('data-state') == state, f.inner_text()
            assert f.locator('.lean-run-sequence-frame').is_visible()
            wait_until_still(f)
            return oracle(value)
        def select(index, expected):
            f=form();f.locator(f'[data-step="{index}"]').click()
            frame=expected['frames'][index]
            assert f.locator('.lean-run-sequence-position').text_content() == f"Step {index+1} of {len(expected['frames'])}: {frame['label']}"
            assert frame['html'] in f.locator('iframe').get_attribute('srcdoc')
            assert f.locator('.lean-run-sequence-error').text_content() == (frame['error'] or '')
            assert f.locator('iframe').get_attribute('sandbox') == ''

        for prefix in ['root','nested/prefix']:
            for genre,path in [('manual','Stack-stepper/'),('blog','page/'),
                               ('blog','notes/2026-10-8-running-lean-in-a-post/'),('slides','')]:
                visit(prefix,genre,path)
                expected=run('6 7 * 2 +')
                calls=page.evaluate('invokeRequests'); assert calls >= 1, calls
                for index in range(len(expected['frames'])): select(index,expected)
                assert page.evaluate('invokeRequests')==calls, 'Selecting a state must not rerun the evaluator'
                pressed=form().locator('[aria-selected="true"]')
                pressed.hover()
                assert pressed.evaluate('e => getComputedStyle(e).backgroundColor') == 'rgb(30, 65, 91)', 'The hovered selected step keeps a dark fill under its white text'
                form().locator('.lean-run-sequence-prev').click()
                assert 'Step 5 of 6' in form().locator('.lean-run-sequence-position').text_content()
                # The steps are one tab stop; arrow keys, Home and End move the
                # selection and focus together.
                tabs=form().locator('[role=tab]')
                assert tabs.evaluate_all('ts => ts.map(t => t.tabIndex)') == [-1,-1,-1,-1,0,-1]
                tabs.nth(4).focus()
                page.keyboard.press('Home')
                assert 'Step 1 of 6' in form().locator('.lean-run-sequence-position').text_content()
                page.keyboard.press('ArrowRight')
                assert 'Step 2 of 6' in form().locator('.lean-run-sequence-position').text_content()
                assert page.evaluate('document.activeElement.dataset.step') == '1'
                page.keyboard.press('End')
                assert 'Step 6 of 6' in form().locator('.lean-run-sequence-position').text_content()
                page.keyboard.press('ArrowLeft'); page.keyboard.press('Home'); page.keyboard.press('ArrowLeft')
                assert 'Step 1 of 6' in form().locator('.lean-run-sequence-position').text_content()
                panel=form().locator('[role=tabpanel]')
                assert tabs.nth(0).get_attribute('aria-controls') == panel.get_attribute('id')
                assert panel.get_attribute('title') == 'Selected step'
                assert form().locator('.lean-run-sequence').get_attribute('role') == 'group'
                assert form().locator('.lean-run-sequence').get_attribute('aria-label') == 'Result of stackView'
                assert form().locator('.lean-run-output').evaluate('e => e.tagName') == 'OUTPUT'
                # The author set (height := 140); readers can resize the frame.
                assert panel.evaluate('e => [e.offsetHeight, getComputedStyle(e).resize]') == [140, 'vertical']
                if genre=='slides': assert page.evaluate('Reveal.getIndices().h')==10
                record(prefix+'/'+genre+'/'+path+': sequence tabs select every native frame and move by keyboard without another worker call')
                # An instruction may fail inside a valid trace. Input errors
                # instead leave the reader with just the diagnostic frame.
                cases = [('9007199254740993 2 *', 'success'), ('2 +', 'success'),
                         ('2 unknown', 'success'), ('', 'invalid input'),
                         (' '.join(['1'] * 33), 'invalid input')]
                for value, state in cases:
                    expected = run(value, state=state)
                    for index in range(len(expected['frames'])): select(index,expected)
                record(prefix+'/'+genre+'/'+path+': exact Nat stacks, underflow/parse errors and input bounds agree with native Lean')

        visit('root','manual','Stack-stepper/')
        expected = run('6 7 * 2 +')
        trace = form()
        calls = page.evaluate('invokeRequests')
        play = trace.locator('.lean-run-play')
        delay = trace.get_by_role('combobox', name='Delay between steps')
        slider = trace.get_by_role('slider', name='Recorded step')
        assert delay.input_value() == '1000'
        assert slider.input_value() == '0'
        delay.select_option('2000')
        play.click()
        assert play.inner_text() == 'Pause'
        assert trace.locator('.lean-run-sequence-position').get_attribute('aria-live') == 'off'
        slider.press('ArrowRight')
        assert slider.input_value() == '2'
        assert play.inner_text() == 'Play'
        assert slider.get_attribute('aria-valuetext') == trace.locator('.lean-run-sequence-position').inner_text()
        assert expected['frames'][2]['html'] in trace.locator('iframe').get_attribute('srcdoc')
        play.click()
        delay.select_option('100')
        page.wait_for_function('e => e.textContent === "Replay"', arg=play.element_handle())
        assert slider.input_value() == '5'
        assert trace.locator('.lean-run-sequence-position').get_attribute('aria-live') == 'polite'
        assert expected['frames'][-1]['html'] in trace.locator('iframe').get_attribute('srcdoc')
        delay.select_option('2000')
        play.click()
        assert slider.input_value() == '0'
        play.click()
        assert play.inner_text() == 'Play'
        assert page.evaluate('invokeRequests') == calls
        record('recorded Play, speed change, seeking, completion and Replay use the original worker result')

        play.click()
        page.evaluate('''() => {
            Object.defineProperty(document, 'hidden', { value: true, configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
        }''')
        page.wait_for_function('e => e.textContent === "Play"', arg=play.element_handle())
        page.evaluate('''() => {
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        }''')
        assert play.inner_text() == 'Play'
        play.click()
        trace.locator('.lean-run-stop').click()
        assert trace.locator('.lean-run-sequence').is_hidden()
        assert trace.get_attribute('data-state') == 'stopped'
        run('', state='invalid input')
        assert play.is_disabled() and delay.is_disabled()
        assert slider.count() == 0
        record('hiding pauses recorded playback, Stop clears it, and single-frame results cannot play')

        visit('root','blog','page/')
        page.evaluate("""async () => {
            const source=document.querySelector('.lean-run[data-experiment*="stackView"]');
            const copy=source.cloneNode(true);
            delete copy.dataset.enhanced;
            source.after(copy);
            const {enhance}=await import(new URL(source.dataset.leanRunRenderer,location.href).href);
            enhance(copy);
        }""")
        first,second=form().nth(0),form().nth(1)
        run('6 7 * 2 +',first);run('5 dup *',second)
        first.locator('.lean-run-sequence-next').click()
        assert 'Step 2 of 6' in first.locator('.lean-run-sequence-position').text_content()
        assert 'Step 1 of 4' in second.locator('.lean-run-sequence-position').text_content()
        first.locator('input[type=text]').fill('changed')
        second.locator('.lean-run-sequence-next').click()
        assert 'Step 2 of 4' in second.locator('.lean-run-sequence-position').text_content()
        assert first.get_attribute('data-stale') == '' and second.get_attribute('data-stale') is None
        assert 'Step 2 of 6' in first.locator('.lean-run-sequence-position').text_content()
        record('two placements retain independent Lean selection and runtime state; editing one preserves the other')

        visit('root','manual','Stack-stepper/')
        expected=run('1 2');select(2,expected)
        assert form().locator('.lean-run-status').text_content() == 'Trace ready'
        assert form().locator('.lean-run-sequence-error').text_content() == ''
        # An unchanged selection must preserve the frame document. aria-disabled
        # endpoints remain focusable, but their handlers must have no effect.
        form().evaluate('''e => {
            globalThis.frameWrites=0;
            globalThis.frameObserver=new MutationObserver(records =>
                frameWrites += records.filter(r => r.attributeName === 'srcdoc').length);
            frameObserver.observe(e.querySelector('iframe'), {attributes:true});
            e.querySelector('.lean-run-sequence-next').click();
            e.querySelector('[data-step="2"]').click();
            e.querySelector('[role=tablist]').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
        }''')
        page.wait_for_timeout(100)
        assert page.evaluate('frameWrites') == 0
        assert 'Step 3 of 3' in form().locator('.lean-run-sequence-position').text_content()
        page.evaluate('frameObserver.disconnect()')
        # Programmatic updates do not dispatch input. Submission still clears a
        # stale presentation when validation rejects the changed value.
        form().evaluate('''e => {
            e.querySelector('input[type=text]').value='x'.repeat(4097);
            e.querySelector('form').requestSubmit();
        }''')
        assert form().get_attribute('data-state') == 'invalid input'
        assert form().locator('.lean-run-sequence').is_hidden()
        assert form().locator('.lean-run-sequence-controls').count() == 0
        assert form().locator('[type=submit]').is_enabled()
        expected=run('', state='invalid input');select(0,expected)
        form().evaluate('''e => {
            e.querySelector('.lean-run-sequence-prev').click();
            e.querySelector('.lean-run-sequence-next').click();
        }''')
        assert 'Step 1 of 1' in form().locator('.lean-run-sequence-position').text_content()
        assert 'Enter a program' in form().locator('.lean-run-sequence-error').text_content()
        assert form().locator('.lean-run-status').text_content() == 'Invalid input'
        record('unchanged selections preserve frames; invalid submissions clear views; single-frame navigation is bounded')

        visit('root','manual','Stack-stepper/')
        expected=run('2 +');select(2,expected)
        page.evaluate('globalThis.oldStep = document.querySelector(".lean-run-sequence-next")')
        form().locator('input[type=text]').fill('5 dup *')
        # The stale trace stays navigable for comparison until Run replaces it.
        assert form().get_attribute('data-stale') == ''
        form().locator('.lean-run-sequence-prev').click()
        assert f"Step 2 of {len(oracle('2 +')['frames'])}" in form().locator('.lean-run-sequence-position').text_content()
        # Run keeps the old trace on screen, dimmed and inert, until the new one
        # replaces it, so the page does not collapse and reflow.
        form().evaluate('''e => {
            const view = e.querySelector('.lean-run-sequence');
            globalThis.viewChanges = [];
            globalThis.viewObserver = new MutationObserver(records =>
                viewChanges.push(...records.map(r => r.attributeName + ' was ' + r.oldValue)));
            viewObserver.observe(view, {attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'aria-busy']});
        }''')
        expected=run('5 dup *')
        page.evaluate('viewObserver.disconnect()')
        assert page.evaluate('viewChanges') == ['aria-busy was null', 'aria-busy was true'], page.evaluate('viewChanges')
        assert not form().locator('.lean-run-sequence').evaluate('e => e.inert')
        assert form().get_attribute('data-stale') is None
        page.evaluate('oldStep.click()')
        assert 'Step 1 of 4' in form().locator('.lean-run-sequence-position').text_content()
        select(3,expected)
        record('stale traces stay navigable until Run, which keeps them dimmed until replaced; replaced controls lose their listeners')

        # The console opens its program on load, so serve the bad plan first.
        bad=json.loads(json.dumps(plans['manual']))
        bad['programs']['LeanRunGate.Chapter']['LeanRunSequence.Examples.stackView']['expectedExport']['result']=scalar_descriptor('String')
        page.route('**/lean-run/publication.json',lambda route:route.fulfill(content_type='application/json',body=json.dumps(bad)))
        visit('root','manual','Stack-stepper/')
        form().locator('[type=submit]').click()
        page.wait_for_function('e => e.dataset.state === "failed"',arg=form().element_handle(),timeout=30000)
        message=form().locator('.lean-run-output').text_content().lower()
        assert 'signature' in message or 'mismatch' in message, message
        assert form().locator('.lean-run-sequence').is_hidden()
        page.unroute('**/lean-run/publication.json')
        visit('root','manual','Stack-stepper/')
        run('1 2 +')
        record('independent sequence signature mismatch rejects before mounting; reloading recovers')

        visit('root','slides','');run('6 7 * 2 +')
        page.evaluate('globalThis.oldStep=document.querySelector(".lean-run-sequence-next");Reveal.slide(9,0)')
        page.wait_for_function('Reveal.getIndices().h === 9')
        page.evaluate('oldStep.click()')
        assert form().locator('.lean-run-sequence').is_hidden()
        page.evaluate('Reveal.slide(10,0)')
        run('5 dup *')
        record('Slides navigation removes DOM listeners and disposes its presentation; returning permits a fresh run')

        for width in [1280,390]:
            page.set_viewport_size({'width':width,'height':1000})
            visit('root','manual','Stack-stepper/');expected=run('9007199254740993 2 *');select(3,expected)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=str(output/f'sequence-{width}.png'),full_page=True)
        record('desktop and mobile sequence controls fit; exact state values remain readable')

        run(' '.join(['1'] * 16))
        slider.press('End')
        assert slider.input_value() == '16'
        assert form().locator('[role=tablist]').evaluate('''strip => {
            const tab = strip.querySelector('[aria-selected=true]');
            return strip.scrollLeft > 0 && tab.offsetLeft >= strip.scrollLeft &&
                tab.offsetLeft + tab.offsetWidth <= strip.scrollLeft + strip.clientWidth + 1;
        }''')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        slider.press('Home')
        assert form().locator('[role=tablist]').evaluate('strip => strip.scrollLeft') == 0
        record('the step strip follows the slider in both directions on a narrow screen')

        context=browser.new_context(java_script_enabled=False)
        plain=context.new_page()
        for genre,path in [('manual','Stack-stepper/'),('blog','page/'),('slides','')]:
            plain.goto(base+'root/'+genre+'/'+path)
            f=plain.locator('.lean-run[data-experiment*="stackView"]')
            assert 'SequenceView' in f.locator('.lean-run-source').text_content()
            assert f.locator('[type=submit]').is_disabled()
        context.close()
        assert 'stackView' in (site/'manual/tex/main.tex').read_text()
        record('all genres retain static source; Manual TeX retains the typed sequence entry')
        assert not errors, errors
        record('no uncaught sequence browser errors')
        browser.close()
(output/'results.json').write_text(json.dumps({'checks':checks,'publication':plans},indent=2)+'\n')
print(f'{len(checks)} sequence checks passed; evidence: {output}',flush=True)
