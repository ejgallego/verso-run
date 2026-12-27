"""Build and exercise an isolated, direct VIR client for structured Display targets."""
import argparse
from math import cos, gcd, hypot, sin, tau
from pathlib import Path
import shutil
import subprocess

from playwright.sync_api import expect, sync_playwright
from harness import chromium_executable, serve_directory
from mandelbrot import canvas_digest, digest, escape_counts

root = Path(__file__).resolve().parents[1]
fixture = root / 'tests/viewport'
parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, default=root / '_out/viewport')
args = parser.parse_args()
site = args.output.resolve()
subprocess.run(['lake', 'build', '+Viewport:virResourcePack', '+Curve:virResourcePack',
                'VersoLeanRun.PlaybackAssets'], cwd=root, check=True)
subprocess.run(['lake', 'env', 'lean', '--run', str(fixture / 'Publish.lean'), str(site)], cwd=root, check=True)
for name in ['host.js', 'pan.js', 'worker.js', 'index.html']:
    shutil.copy2(fixture / name, site / name)
for name in ['backend.js', 'contract.js', 'live.js', 'canvas.js', 'canvas-contract.js', 'lifetime.js', 'presenter.js']:
    shutil.copy2(root / 'web' / name, site / name)


with serve_directory(site) as url, sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=chromium_executable(p))
    page = browser.new_page(viewport={'width': 1000, 'height': 750})
    errors = []
    workers = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('worker', workers.append)
    page.goto(url)
    status = page.locator('footer [role=status]')
    canvas = page.locator('canvas')
    limit = page.locator('#limit')

    def check(counts, n, depth):
        expect(status).to_have_text(f'Showing {n} · cached through {depth}', timeout=30000)
        actual = canvas_digest(canvas)
        assert actual == digest(counts, n), (n, depth, actual)
        return page.locator('#work').inner_text()

    initial = escape_counts()
    first = check(initial, 16, 16)
    limit.fill('64')
    full = check(initial, 64, 64)
    limit.fill('32')
    assert check(initial, 32, 64) == full

    # Dispatch 128, then change two controls and pan twice in the same task.
    # Only the complete final target may follow the in-flight request.
    page.evaluate("""() => {
      const post = Worker.prototype.postMessage;
      window.sent = [];
      window.shown = [];
      const status = document.querySelector('footer [role=status]');
      new MutationObserver(() => shown.push(status.textContent))
        .observe(status, {childList:true, characterData:true, subtree:true});
      const range = (id, value) => {
        const input = document.getElementById(id);
        input.value = value;
        input.dispatchEvent(new Event('input'));
      };
      Worker.prototype.postMessage = function(target) {
        post.call(this, target);
        sent.push(target);
        if (sent.length !== 1) return;
        range('zoom', 1);
        for (let i=0; i<2; ++i) {
          document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
        }
        range('limit', 50);
      };
      range('limit', 128);
    }""")
    shifted = escape_counts(136, 96, 2)
    check(shifted, 50, 50)
    assert page.evaluate('sent') == [
        {'kind': 'dispatch', 'value': {'window': {'x': 32768, 'y': 24576, 'zoom': 0}, 'limit': 128}},
        {'kind': 'dispatch', 'value': {'window': {'x': 34816, 'y': 24576, 'zoom': 1}, 'limit': 50}},
        *[{'kind': 'advance'}] * 3]
    assert page.evaluate('shown') == [f'Showing {n} · cached through {n}' for n in (16, 32, 48, 50)]
    assert len(workers) == 1

    # A CSS-scaled drag by a quarter width moves the center by 32 base pixels.
    box = canvas.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - box['width']/4, y)
    page.mouse.up()
    page.wait_for_function('sent.length >= 9')
    assert page.evaluate('sent[5].value.window.x') == 43008
    check(escape_counts(168, 96, 2), 50, 50)

    page.evaluate('''() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(target) {
        post.call(this, target);
        Worker.prototype.postMessage = post;
        document.getElementById('toggle').click();
      };
    }''')
    limit.fill('128')
    expect(status).to_have_text('Stopped')
    assert canvas.evaluate('c => c.width === 0 && c.height === 0')
    page.get_by_role('button', name='Reset').click()
    page.get_by_role('button', name='Run').click()
    assert check(initial, 16, 16) == first
    assert len(workers) == 2 and not errors, errors
    page.set_viewport_size({'width': 380, 'height': 780})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    # The second session uses the same worker and host code but no bitmap or pan adapter.
    # Inspect the coordinates actually sent by the worker. A dot in the
    # correct position alone does not establish that the path is accurate.
    page.add_init_script("""window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({data}) => {
          window.pathCommand = data.frame?.content.commands.find(c => c.kind === "polyline")?.fields;
        });
      }
    }""")
    page.goto(url + '?curve')
    horizontal = page.get_by_role('slider', name='Horizontal cycles')
    vertical = page.get_by_role('slider', name='Vertical cycles')
    play = page.locator('#play')
    step = page.locator('#step')

    def check_curve(x, y, tick):
        expect(horizontal).to_have_value(str(x))
        expect(vertical).to_have_value(str(y))
        expect(page.locator('#work')).to_have_text(f'Frequency ratio {x} ∶ {y}', timeout=15000)
        expect(status).to_have_text(f'Step {tick}', timeout=15000)
        path = page.evaluate('pathCommand')
        pts = path['points']
        periods = gcd(x, y)
        cycles = max(x, y) // periods
        assert path['closed'] and len(pts) == min(96 * cycles, 480)
        tolerance = 0.2 if cycles <= 5 else 0.5
        # Check the chords, including the segment closing the first period.
        for i, start in enumerate(pts):
            end = pts[(i + 1) % len(pts)]
            angle = tau * (i + 0.5) / (len(pts) * periods)
            dx = (start['x'] + end['x']) / 2 - (360 + 295*cos(x*angle))
            dy = (start['y'] + end['y']) / 2 - (270 - 215*sin(y*angle))
            assert hypot(dx, dy) < tolerance, (x, y, i, dx, dy)
        phase = tau * tick / 180
        marker = [round(360 + 295*cos(x*phase)), round(270 - 215*sin(y*phase))]
        color = canvas.evaluate("""(c, [x, y]) =>
          [...c.getContext("2d").getImageData(x, y, 1, 1).data]""", marker)
        assert color == [255, 191, 105, 255], (marker, color)

    check_curve(3, 2, 0)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    step.evaluate('button => { for (let i = 0; i < 9; i++) button.click(); }')
    check_curve(3, 2, 9)
    # While the first playback tick is in flight, replace two edits with
    # their complete target. The tick counts once and playback pauses.
    page.evaluate("""() => {
      const post = Worker.prototype.postMessage;
      window.sent = [];
      Worker.prototype.postMessage = function(target) {
        post.call(this, target);
        sent.push(target);
        if (sent.length !== 1) return;
        for (const [key, n] of [['horizontal', 5], ['vertical', 4]]) {
          const input = document.getElementById(key);
          input.value = n;
          input.dispatchEvent(new Event('input'));
        }
      };
    }""")
    play.click()
    check_curve(5, 4, 10)
    expect(play).to_have_text('Play')
    assert page.evaluate('sent') == [
        {'kind': 'advance'}, {'kind': 'dispatch', 'value': {'horizontal': 5, 'vertical': 4}}]
    # At a nonzero tick, check a repeated path and two capped paths.
    # The marker must keep its original phase even when the path repeats.
    for x, y in [(6, 4), (8, 7), (8, 1)]:
        horizontal.fill(str(x))
        vertical.fill(str(y))
        check_curve(x, y, 10)
    page.get_by_role('button', name='Reset').click()
    check_curve(3, 2, 10)
    vertical.press('ArrowRight')
    check_curve(3, 3, 10)
    play.click()
    page.wait_for_function('Number(document.querySelector("footer [role=status]").textContent.split(" ")[1]) >= 13')
    play.click()
    expect(play).to_have_text('Play')
    page.get_by_role('button', name='Stop').click()
    expect(status).to_have_text('Stopped')
    assert canvas.evaluate('c => c.width === 0 && c.height === 0')
    page.get_by_role('button', name='Run').click()
    check_curve(3, 3, 0)
    assert len(workers) == 4 and not errors, errors
    browser.close()
print('PASS typed curve controls, ordered ticks, phase preservation and vector-only frames')
print('PASS viewport pixels, reuse, coalesced pan and zoom, scaled drag, Stop and fresh Run')
