"""Typed inputs, native view payloads and the shared compiled DOM presenter."""
import argparse, functools, json, shutil, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
from harness import run_command, serve_directory
from signatures import native_field, type_name

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--output', default='_out/rendered-acceptance')
output = Path(parser.parse_args().output).resolve()
output.mkdir(parents=True, exist_ok=True)
command = functools.partial(run_command, output=output, cwd=ROOT)
checks = []
def record(name):
    checks.append({'test': name, 'result': 'pass'})
    print('PASS', name, flush=True)
def oracle(role, value):
    return json.loads(subprocess.check_output([str(ROOT/'.lake/build/bin/lean-run-oracle'), role, value], text=True))

site = output/'site'
for executable, genre in [('lean-run-demo','manual'),('lean-run-blog-demo','blog'),('lean-run-slides-demo','slides')]:
    command(['lake','exe',executable,'--output',str(site/genre)], genre)
paths = [('manual',site/'manual/html-multi','Typed-rendering/'),
         ('blog',site/'blog','page/'),
         ('post',site/'blog','notes/2026-10-8-running-lean-in-a-post/'),
         ('slides',site/'slides','')]
with serve_directory(site) as base, sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=shutil.which('google-chrome'))
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    for genre, root, path in paths:
        plan = json.loads((root/'lean-run/publication.json').read_text())
        assert set(plan['presenters']) == {'html','sequence','automaton'}
        assert plan['presenters']['automaton']['commit']['expectedExport']['effect'] == 'dom'
        assert plan['presenters']['automaton']['expectedExport']['effect'] == 'dom'
        assert plan['presenters']['automaton']['expectedExport']['result']['value']['tag'] == 'unit'
        assert type_name(plan['presenters']['automaton']['expectedExport']['args'][1]) == 'VersoLeanRun.Frame'
        assert type_name(plan['presenters']['html']['expectedExport']['args'][1]) == 'Lean.Html'
        frame_type = plan['presenters']['automaton']['expectedExport']['args'][1]
        assert native_field(frame_type, 'content')['metadata']['declaration'] == 'Lean.Html'
        commit_args = plan['presenters']['automaton']['commit']['expectedExport']['args']
        assert len(commit_args) == 3 and type_name(commit_args[1]) == 'String'
        assert type_name(commit_args[2]) == 'Option' and commit_args[2]['value'] == {
            'tag': 'variant', 'cases': [{'kind': 'none', 'payload': 'none'},
                {'kind': 'some', 'payload': 'value', 'value': {'tag': 'string'}}]}
        assert plan['presenters']['html']['expectedExport']['effect'] == 'dom'
        assert plan['presenters']['html']['expectedExport']['result']['value']['tag'] == 'unit'
        assert plan['presenters']['sequence']['expectedExport']['args'][1]['value']['tag'] == 'record'
        prefix = 'blog' if genre == 'post' else genre
        if genre == 'manual': prefix += '/html-multi'
        page.goto(base+prefix+'/'+path)
        page.wait_for_selector('.lean-run[data-enhanced]')
        def form(entry): return page.locator('.lean-run[data-experiment*="LeanRunRendered.Examples.'+entry+'"]')
        def show(selected, value):
            if genre == 'slides':
                selected.evaluate('e => {const sections=[...document.querySelectorAll(".reveal .slides > section")];Reveal.slide(sections.indexOf(e.closest(".reveal .slides > section")),0);}')
            field = selected.locator('input[type=text], select')
            if field.evaluate('e => e.tagName') == 'SELECT': field.select_option(value)
            else: field.fill(value)
            selected.locator('[type=submit]').click()
            page.wait_for_function('e => ["success","failed"].includes(e.dataset.state)',arg=selected.element_handle(),timeout=30000)
            assert selected.get_attribute('data-state') == 'success', selected.inner_text()
        badge = form('badge')
        assert json.loads(badge.get_attribute('data-experiment'))['form'] == {
            'input': {'kind': 'bool'}, 'presentation': {'kind': 'html'}}
        for value in ['true','false']:
            show(badge,value)
            assert oracle('badge',value) in badge.locator('iframe').get_attribute('srcdoc')
            assert badge.locator('iframe').get_attribute('sandbox') == ''
            assert badge.frame_locator('iframe').locator('strong').inner_text() == ('Enabled' if value=='true' else 'Disabled')
        record(genre+': Bool input and compiled Html presentation agree with native Lean')
        steps = form('wordSteps')
        assert json.loads(steps.get_attribute('data-experiment'))['form'] == {
            'input': {'kind': 'uint64'}, 'presentation': {'kind': 'sequence'}}
        for value in ['9007199254740993','18446744073709551615']:
            show(steps,value)
            expected = json.loads(oracle('wordSteps',value))
            for i, frame in enumerate(expected['frames']):
                steps.locator(f'[data-step="{i}"]').click()
                assert frame['html'] in steps.locator('iframe').get_attribute('srcdoc')
        assert 'Exact word: 0' in steps.frame_locator('iframe').locator('p').inner_text()
        record(genre+': UInt64 input survives typed worker transfer with exact values and wraparound')
        steps.locator('input[type=text]').fill('18446744073709551616')
        steps.locator('[type=submit]').click()
        assert steps.get_attribute('data-state') == 'invalid input'
        assert steps.locator('.lean-run-sequence').is_hidden()
        assert steps.locator('[type=submit]').is_enabled()
        record(genre+': invalid typed input clears its old presentation before invoking')
        canvas_block = form('gradientCanvas')
        assert json.loads(canvas_block.get_attribute('data-experiment'))['form'] == {
            'input': {'kind': 'nat'}, 'presentation': {'kind': 'canvas'}}
        show(canvas_block, '64')
        surface = canvas_block.locator('canvas.lean-run-canvas-surface')
        assert surface.is_visible()
        metrics = surface.evaluate("""c => {
            const ctx = c.getContext('2d');
            return {
                w: c.width, h: c.height,
                corner: Array.from(ctx.getImageData(0, 0, 1, 1).data),
                center: Array.from(ctx.getImageData(c.width >> 1, c.height >> 1, 1, 1).data),
            };
        }""")
        assert metrics['w'] == 64 and metrics['h'] == 64, metrics
        assert metrics['corner'] == [0, 0, 180, 255], metrics
        assert metrics['center'] == [245, 180, 40, 255], metrics
        assert canvas_block.locator('.lean-run-canvas-caption').inner_text() == '64x64 RGB gradient with vector overlay'
        record(genre+': Nat -> CanvasView transfers pixels zero-copy and draws 2D vector overlay')
    page.goto(base+'manual/html-multi/Typed-rendering/')
    page.wait_for_selector('.lean-run[data-enhanced]')
    replay = page.locator('.lean-run[data-experiment*="LeanRunRendered.Examples.wordCycle"]')
    assert json.loads(replay.get_attribute('data-experiment'))['form'] == {
        'input': {'kind': 'uint64'}, 'presentation': {'kind': 'automaton'}}
    expected = json.loads(oracle('wordCycle', '18446744073709551615'))
    replay.locator('[type=submit]').click()
    page.wait_for_function('e => e.dataset.state === "success"', arg=replay.element_handle(), timeout=30000)
    for index, frame in enumerate(expected):
        if index:
            replay.locator('.lean-run-step').click()
            page.wait_for_function('e => e.dataset.state === "success" && !e.querySelector(".lean-run-step").disabled', arg=replay.element_handle())
        assert replay.locator('.lean-run-sequence-position').inner_text() == frame['label']
        assert frame['html'] in replay.locator('iframe[data-preview="current"]').get_attribute('srcdoc')
    assert [frame['label'] for frame in expected] == ['Start', 'Increment'] * 3
    replay.locator('.lean-run-stop').click()
    assert replay.locator('.lean-run-automaton').is_hidden()
    record('finite UInt64 trace replays cyclically through an independent live worker with original labels and exact wraparound')
    page.goto(base+'manual/html-multi/Illuminate-diagrams/')
    page.wait_for_selector('.lean-run[data-enhanced]')
    diagram = page.locator('.lean-run[data-experiment*="LeanRunGate.diagram"]')
    assert json.loads(diagram.get_attribute('data-experiment'))['form'] == {
        'input': {'kind': 'nat'}, 'presentation': {'kind': 'html'}}
    diagram.locator('input').fill('4'); diagram.locator('[type=submit]').click()
    page.wait_for_function('e => e.dataset.state==="success"',arg=diagram.element_handle(),timeout=30000)
    assert oracle('diagram','4') in diagram.locator('iframe').get_attribute('srcdoc')
    assert diagram.frame_locator('iframe').locator('svg text').all_text_contents() == ['1','2','3','4']
    record('Nat → Html uses the qualified Illuminate drawing/SVG path without String parsing')
    assert not errors, errors
    record('no uncaught typed rendering errors')
    browser.close()
(output/'results.json').write_text(json.dumps({'checks':checks},indent=2)+'\n')
print(f'{len(checks)} rendered checks passed', flush=True)
