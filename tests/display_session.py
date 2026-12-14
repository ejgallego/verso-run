"""Exercise a retained Lean model through the published worker and controls."""
from playwright.sync_api import expect


def check_display(browser, url, output):
    page = browser.new_page(viewport={'width': 960, 'height': 850})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    # Record real messages. Inject user input synchronously after a post to
    # cover a pending request without relying on the speed of the worker.
    page.add_init_script("""
        window.requests = [];
        const post = Worker.prototype.postMessage;
        const terminate = Worker.prototype.terminate;
        const owners = new Set();
        Worker.prototype.postMessage = function(data, ...args) {
          post.call(this, data, ...args);
          if (data.description?.declaration !== "LeanRunGate.pascal") return;
          owners.add(this);
          requests.push(data.operation === "dispatch" ? "target:" + data.input : data.operation);
          if (data.operation === "dispatch") window.afterPost?.();
        };
        Worker.prototype.terminate = function() {
          if (owners.has(this)) requests.push("terminate");
          terminate.call(this);
        };
        window.choose = (...values) => {
          const input = document.querySelector('.lean-run-target input');
          for (const value of values) {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
        };
    """)
    page.goto(url)
    block = page.locator('.lean-run[data-experiment*="pascal"]')
    run = block.locator('[type="submit"]')
    slider = block.get_by_role('slider', name='Row')
    label = block.locator('.lean-run-sequence-position')
    chart = block.frame_locator('iframe[data-preview=current]').locator('p')

    def check_row(n, cached):
        expect(label).to_have_text(f'Row {n} · cached through {cached}', timeout=15000)
        expect(chart).to_contain_text(f'Sum {2**n} ·')
        expect(slider).to_have_value(str(n))

    run.click()
    check_row(6, 6)
    slider.press('ArrowLeft')
    check_row(5, 6)
    page.evaluate('choose(18, 12, 9)')
    check_row(9, 9)
    assert page.evaluate('requests') == (
        ['open', 'invoke'] + ['advance'] * 6 + ['target:5', 'target:9'] + ['advance'] * 3)
    block.screenshot(path=output/'display.png')
    page.evaluate("""() => {
      window.painted = [];
      const label = document.querySelector('.lean-run-sequence-position');
      new MutationObserver(() => painted.push(label.textContent))
        .observe(label, {childList:true, characterData:true, subtree:true});
      window.afterPost = () => { window.afterPost = null; choose(4, 3); };
      choose(2);
    }""")
    check_row(3, 9)
    assert page.evaluate('requests.slice(-2)') == ['target:2', 'target:3']
    assert all('Row 2 ' not in text for text in page.evaluate('painted'))
    page.set_viewport_size({'width': 380, 'height': 800})
    assert slider.evaluate("e => e.parentNode.scrollWidth <= e.parentNode.clientWidth")
    page.evaluate("""() => {
      window.afterPost = () => {
        window.afterPost = null;
        document.querySelector('.lean-run-stop').click();
      };
      choose(20);
    }""")
    expect(slider).to_have_count(0)
    assert page.evaluate('requests.slice(-2)') == ['target:20', 'terminate']
    run.click()
    check_row(6, 6)
    assert page.evaluate('requests.slice(-8)') == ['open', 'invoke'] + ['advance'] * 6
    assert not errors, errors
    page.close()
