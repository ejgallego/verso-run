"""Check incremental Wasm frames against a full escape-time calculation."""
from hashlib import sha256
from math import cos
from playwright.sync_api import expect


def escape_counts(center_x=128, center_y=96, scale=1):
    # Compute every orbit from z=0, including the cardioid and period-two bulb.
    counts = []
    for row in range(192):
        cy = -1.2 + 2.4 * ((center_y + (row - 96) / scale) / 192)
        for col in range(256):
            cx = -2.2 + 3.2 * ((center_x + (col - 128) / scale) / 256)
            x = y = 0.0
            i = 0
            while x*x + y*y <= 4 and i < 128:
                x, y = x*x - y*y + cx, 2*x*y + cy
                i += 1
            counts.append(i)
    return counts


def digest(counts, limit):
    colors = [bytes([int(127.5 + 127.5 * cos(6.28318 * (i / limit * 2.5 + phase)))
                     for phase in (0, 0.18, 0.42)] + [255]) for i in range(limit)]
    colors.append(bytes([12, 16, 28, 255]))
    return sha256(b''.join(colors[min(i, limit)] for i in counts)).hexdigest()


def canvas_digest(image):
    return image.evaluate("""async canvas => {
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      const hash = await crypto.subtle.digest("SHA-256", pixels.data);
      return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, "0")).join("");
    }""")


def check_mandelbrot(browser, url, output):
    counts = escape_counts()
    page = browser.new_page(viewport={'width': 960, 'height': 850})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url)
    block = page.locator('.lean-run[data-experiment*="LeanRunGate.explore"]')
    run = block.locator('[type="submit"]')
    slider = block.get_by_role('slider', name='Iterations')
    image = block.locator('canvas[data-preview=current]')
    label = block.locator('.lean-run-sequence-position')

    def check_frame(limit, depth):
        expect(label).to_have_text(f'Showing {limit} · cached through {depth}', timeout=30000)
        actual = canvas_digest(image)
        assert actual == digest(counts, limit), (limit, depth, actual)
        return int(block.locator('figcaption').inner_text().split(' · ')[1].split()[0])

    run.click()
    first = check_frame(16, 16)
    # Interior points skipped up front save one update at every depth.
    saved, remainder = divmod(sum(min(i, 16) for i in counts) - first, 16)
    assert saved > 0 and remainder == 0
    for limit, depth in [(64, 64), (32, 64), (128, 128), (8, 128), (103, 128)]:
        slider.fill(str(limit))
        work = check_frame(limit, depth)
        expected = sum(min(i, depth) for i in counts) - saved * depth
        assert work == expected, (limit, depth, work, expected)
        if limit == 64:
            block.screenshot(path=output/'mandelbrot.png')
    run.click()
    assert check_frame(16, 16) == first
    # Retarget before the worker can answer the first batch. Keep that batch
    # in the cache, suppress its obsolete frame and skip further refinement.
    committed = label.evaluate_handle("""label => {
      const seen = [];
      const observer = new MutationObserver(() => seen.push(label.textContent));
      observer.observe(label, { childList: true, characterData: true, subtree: true });
      return seen;
    }""")
    slider.evaluate("""slider => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(data, ...args) {
        post.call(this, data, ...args);
        if (data.operation !== "dispatch" || data.description?.declaration !== "LeanRunGate.explore") return;
        Worker.prototype.postMessage = post;
        slider.value = 8;
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      };
      slider.value = 128;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    }""")
    interrupted = check_frame(8, 32)
    assert committed.json_value() == ['Showing 8 · cached through 32']
    assert interrupted == sum(min(i, 32) for i in counts) - saved * 32
    assert not errors, errors
    page.close()
