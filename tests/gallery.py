"""Run every published example in the browser and compare it with native Lean."""
import argparse
import json
from pathlib import Path
import shutil

from playwright.sync_api import TimeoutError as PlaywrightTimeout, expect, sync_playwright
from harness import run_command, serve_directory

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--site', help='generated Examples document; built when omitted')
parser.add_argument('--output', default='_out/gallery')
args = parser.parse_args()
output = Path(args.output).resolve()
output.mkdir(parents=True, exist_ok=True)
checks = []
OVERFLOW = '''() => [innerWidth, document.documentElement.scrollWidth,
    ...[...document.querySelectorAll("body *")]
        .map(e => [e, Math.round(e.getBoundingClientRect().right)])
        .filter(([, right]) => right > innerWidth)
        .map(([e, right]) => `${e.tagName}.${e.className} ${right}`).slice(0, 20)]'''


def record(name):
    checks.append(name)
    print('PASS', name, flush=True)


native = json.loads(run_command(['lake', 'exe', '-q', 'lean-run-gallery-oracle'], 'oracle',
                                output=output, cwd=ROOT).splitlines()[-1])
record('Life agrees with an independent count and every queens board from 4 to 12 is solved')
if args.site:
    site = Path(args.site).resolve()
else:
    run_command(['lake', 'exe', 'lean-run-gallery', '--output', str(output / 'site'), '--depth', '2'],
                'generate', output=output, cwd=ROOT)
    site = output / 'site/html-multi'
plan = json.loads((site / 'lean-run/publication.json').read_text())
entries = {
    'Rules.explore', 'Life.life', 'Queens.solve', 'Sorting.watch', 'Mandelbrot.explore',
    'Lorenz.butterfly', 'Lissajous.trace', 'Stack.run'}
assert set(plan['programs']['LeanRunGallery.Examples']) == {'LeanRunGallery.' + e for e in entries}

with serve_directory(site) as base, sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=shutil.which('google-chrome'),
                                args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1360, 'height': 1000})
    page.set_default_timeout(30000)
    expect.set_options(timeout=30000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def visit(path):
        page.goto(base + path + '/')
        assert page.locator('.lean-run').count() == 1
        return page.locator('.lean-run')

    def run(block):
        block.locator('[type=submit]').click()

    def shows(block, frame):
        expect(block.locator('.lean-run-sequence-position')).to_have_text(frame['label'])
        expect(block.locator('figcaption')).to_have_text(frame['caption'])

    def play(block, frames):
        shows(block, frames[0])
        for frame in frames[1:]:
            block.locator('.lean-run-step').click()
            shows(block, frame)

    def fits(name):
        """Code sits beside its result on a wide page and above it on a phone."""
        block = page.locator('.lean-run')
        block.screenshot(path=output / (name + '.png'))
        for width in (1360, 390):
            page.set_viewport_size({'width': width, 'height': 1000})
            # Resizing is asynchronous. A page that stays too wide names what sticks out.
            try:
                page.wait_for_function('() => document.documentElement.scrollWidth <= innerWidth', timeout=5000)
            except PlaywrightTimeout:
                raise AssertionError((name, width, page.evaluate(OVERFLOW))) from None
            source = block.locator('.lean-run-source').bounding_box()
            console = block.locator('.lean-run-console').bounding_box()
            if width == 390: assert console['y'] >= source['y'] + source['height'], name
            else: assert console['x'] >= source['x'] + source['width'], name
        page.set_viewport_size({'width': 1360, 'height': 1000})

    block = visit('Cellular-automata')
    run(block)
    play(block, native['rules'])
    block.get_by_role('slider', name='Rule').fill('90')
    play(block, native['rules90'])
    fits('rules')
    record('cellular automata: both rules agree with native Lean')

    block = visit('Game-of-Life')
    run(block)
    play(block, native['life'])
    fits('life')
    block.locator('textarea').fill('#x')
    run(block)
    expect(block.locator('.lean-run-input-error')).to_contain_text(native['lifeError'])
    record('Game of Life: each generation agrees with native Lean and a bad pattern is explained')

    block = visit('Eight-queens')
    run(block)
    play(block, native['queens'])
    fits('queens')
    slider = block.get_by_role('slider', name='Board size')
    slider.fill('4')
    for _ in range(12):
        expect(block.locator('.lean-run-status')).to_have_text('Paused')
        before = block.locator('.lean-run-sequence-position').inner_text()
        block.locator('.lean-run-step').click()
        expect(block.locator('.lean-run-sequence-position')).not_to_have_text(before)
    expect(block.locator('figcaption')).to_contain_text('solved')
    expect(block.locator('.lean-run-step')).to_have_count(0)
    record('eight queens: the search state agrees with native Lean and playback ends when solved')

    block = visit('Mandelbrot-set')
    run(block)
    play(block, native['mandelbrot'])
    block.get_by_role('slider', name='Move c left or right').fill('200')
    play(block, native['mandelbrotMoved'])
    fits('mandelbrot')
    record('Mandelbrot set: both orbits agree with native Lean')

    block = visit('Lissajous-curves')
    run(block)
    play(block, native['lissajous'])
    block.get_by_role('slider', name='a', exact=True).fill('5')
    play(block, native['lissajousTuned'])
    fits('lissajous')
    record('Lissajous curves: the displayed point agrees with native Lean')

    block = visit('Lorenz-attractor')
    for steps, role in [('4000', 'lorenz'), ('100', 'lorenzShort')]:
        block.locator('input[type=text]').fill(steps)
        run(block)
        expect(block.locator('.lean-run-scene3d')).to_contain_text(native[role])
    fits('lorenz')
    record('Lorenz attractor: the end points agree with native Lean')

    for path, program, role in [('Proved-sorting', None, 'sorting'), ('Stack-machine', None, 'stack'),
                                ('Stack-machine', '1 +', 'stackShort')]:
        block = visit(path)
        if program: block.locator('input[type=text]').fill(program)
        run(block)
        for index, frame in enumerate(native[role]):
            block.locator(f'[data-step="{index}"]').click()
            expect(block.locator('.lean-run-sequence-position')).to_have_text(
                f"Step {index + 1} of {len(native[role])}: {frame['label']}")
            assert frame['html'] in block.locator('iframe').get_attribute('srcdoc')
            assert block.locator('.lean-run-sequence-error').text_content() == frame['error']
        fits(role)
        record(f'{role}: every recorded frame agrees with native Lean')
    assert not errors, errors
    browser.close()
(output / 'results.json').write_text(json.dumps(checks, indent=2) + '\n')
print(f'{len(checks)} example checks passed; evidence: {output}')
