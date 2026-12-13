"""Typed inputs, worker-rendered view payloads, and the unified native presenters."""
import argparse, functools, json, shutil, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
from harness import chromium_executable, run_command, serve_directory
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
    browser = p.chromium.launch(headless=True, executable_path=chromium_executable(p))
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    for genre, root, path in paths:
        plan = json.loads((root/'lean-run/publication.json').read_text())
        assert 'presenters' not in plan
        owner = 'LeanRunGate.Chapter' if genre == 'manual' else ('LeanRunBlog.Page' if genre == 'blog' else ('LeanRunBlog.Post' if genre == 'post' else 'LeanRunSlides.Deck'))
        bindings = plan['programs'][owner]
        assert bindings['LeanRunRendered.Examples.badge']['expectedExport']['effect'] == 'pure'
        assert type_name(bindings['LeanRunRendered.Examples.badge']['expectedExport']['result']) == 'VersoLeanRun.Preview.RenderedHtml'
        assert bindings['LeanRunRendered.Examples.wordSteps']['expectedExport']['effect'] == 'pure'
        assert type_name(bindings['LeanRunRendered.Examples.wordSteps']['expectedExport']['result']) == 'VersoLeanRun.Sequence'
        assert native_field(bindings['LeanRunRendered.Examples.wordSteps']['expectedExport']['result'], 'initial')['metadata']['declaration'] == 'VersoLeanRun.Frame'
        assert bindings['LeanRunRendered.Examples.gradientCanvas']['expectedExport']['effect'] == 'pure'
        assert type_name(bindings['LeanRunRendered.Examples.gradientCanvas']['expectedExport']['result']) == 'VersoLeanRun.CanvasView'
        assert bindings['LeanRunRendered.Examples.torusScene']['expectedExport']['effect'] == 'pure'
        assert type_name(bindings['LeanRunRendered.Examples.torusScene']['expectedExport']['result']) == 'VersoLeanRun.Scene3DView'
        assert bindings['LeanRunSequence.Life.lifeView']['expectedExport']['effect'] == 'runtime'
        assert type_name(bindings['LeanRunSequence.Life.lifeView']['expectedExport']['result']) == 'VersoLeanRun.AutomatonSession'
        prefix = 'blog' if genre == 'post' else genre
        if genre == 'manual': prefix += '/html-multi'
        page.goto(base+prefix+'/'+path)
        page.wait_for_selector('.lean-run[data-enhanced]')
        def form(entry): return page.locator('.lean-run[data-experiment*="LeanRunRendered.Examples.'+entry+'"]')
        def show(selected, value):
            if genre == 'slides':
                selected.evaluate('e => {const sections=[...document.querySelectorAll(".reveal .slides > section")];Reveal.slide(sections.indexOf(e.closest(".reveal .slides > section")),0);}')
            field = selected.locator('form').locator('input[type=text], select')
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
        scene_block = form('torusScene')
        assert json.loads(scene_block.get_attribute('data-experiment'))['form'] == {
            'input': {'kind': 'nat'}, 'presentation': {'kind': 'scene3d'}}
        show(scene_block, '16')
        surface3d = scene_block.locator('canvas.lean-run-scene3d-surface')
        assert surface3d.is_visible()
        stats3d = surface3d.evaluate("""c => {
            const gl = c.getContext('webgl2');
            if (!gl) return { gl: false };
            const buf = new Uint8Array(c.width * c.height * 4);
            gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            let nonBg = 0;
            for (let i = 0; i < buf.length; i += 4) {
                if (Math.abs(buf[i] - 18) > 8 || Math.abs(buf[i+1] - 24) > 8 || Math.abs(buf[i+2] - 34) > 8) ++nonBg;
            }
            const before = new Uint8Array(buf);
            c.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
            gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            let changed = 0;
            for (let i = 0; i < buf.length; i += 4) {
                if (buf[i] !== before[i] || buf[i+1] !== before[i+1] || buf[i+2] !== before[i+2]) ++changed;
            }
            return { gl: true, w: c.width, h: c.height, nonBg, changed };
        }""")
        assert stats3d['gl'] and stats3d['w'] == 360 and stats3d['h'] == 240, stats3d
        assert stats3d['nonBg'] > 2000, stats3d
        assert stats3d['changed'] > 500, stats3d
        assert scene_block.locator('.lean-run-scene3d-caption').inner_text() == '16x16 parametric torus'
        record(genre+': Nat -> Scene3DView renders shaded 3D WebGL2 torus and orbits interactively')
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
