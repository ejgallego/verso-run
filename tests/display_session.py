"""Exercise a retained Lean model through the published worker and controls."""
from playwright.sync_api import expect


def watch_status(block):
    block.evaluate("""root => {
      window.statusChanges = [];
      const status = root.querySelector('.lean-run-status');
      new MutationObserver(() => statusChanges.push(status.textContent))
        .observe(status, {childList: true, characterData: true, subtree: true});
    }""")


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
          window.displayWorker = this;
          requests.push(data.operation === "dispatch" ? data.input : data.operation);
          if (data.operation === "dispatch") window.afterPost?.();
        };
        Worker.prototype.terminate = function() {
          if (owners.has(this)) requests.push("terminate");
          terminate.call(this);
        };
        window.adjust = (i, ...values) => {
          const input = document.querySelectorAll('.lean-run-target input')[i];
          for (const value of values) {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
        };
        window.choose = (...values) => adjust(0, ...values);
    """)
    page.goto(url)
    block = page.locator('.lean-run[data-experiment*="pascal"]')
    run = block.locator('[type="submit"]')
    slider = block.get_by_role('slider', name='Row')
    factor = block.get_by_role('slider', name='Value of x')
    label = block.locator('.lean-run-sequence-position')
    chart = block.frame_locator('iframe[data-preview=current]').locator('p')

    def check_row(n, cached, x=1):
        expect(label).to_have_text(f'Row {n} · cached through {cached}', timeout=15000)
        expect(chart).to_contain_text(f'Sum {(1 + x)**n} ·')
        expect(slider).to_have_value(str(n))
        expect(factor).to_have_value(str(x))

    run.click()
    check_row(6, 6)
    slider.press('ArrowLeft')
    check_row(5, 6)
    page.evaluate('choose(18, 12, 9)')
    check_row(9, 9)
    assert page.evaluate('requests') == ['open', 'invoke', 'advance', [5, 1], [9, 1]]
    block.screenshot(path=output/'display.png')
    page.evaluate("""() => {
      window.painted = [];
      const label = document.querySelector('.lean-run-sequence-position');
      window.announced = [];
      new MutationObserver(() => {
        painted.push(label.textContent);
        if (label.getAttribute('aria-live') !== 'off') announced.push(label.textContent);
      })
        .observe(label, {childList:true, characterData:true, subtree:true});
      // Hold the staged frame at load while the reader changes both
      // controls. The visible frame and the worker must wait for paint.
      document.addEventListener("load", function hold(e) {
        if (!e.target.matches?.("iframe[data-preview=next]")) return;
        document.removeEventListener("load", hold, true);
        e.stopImmediatePropagation();
        e.target.dataset.held = "true";
      }, true);
      choose(2);
    }""")
    held = block.locator('iframe[data-held]')
    expect(held).to_have_count(1)
    page.evaluate('() => { choose(4); adjust(1, 3); choose(3); }')
    expect(label).to_have_text('Row 9 · cached through 9')
    assert page.evaluate('requests.at(-1)') == [2, 1]
    expect(slider).to_have_attribute('aria-valuetext', '3 requested, frame target 9')
    expect(factor).to_have_attribute('aria-valuetext', '3 requested, frame target 1')
    expect(block.locator('.lean-run-target-value')).to_have_text(['9 → 3', '1 → 3'])
    block.screenshot(path=output/'display-pending.png')
    held.dispatch_event('load')
    check_row(3, 9, 3)
    expect(block.locator('.lean-run-target-value')).to_have_text(['3', '3'])
    expect(block.locator('[aria-valuetext]')).to_have_count(0)
    expect(block.frame_locator('iframe[data-preview=current]').get_by_role('img')).to_have_accessible_name(
        'Terms for x = 3: [1, 9, 27, 27]')
    assert page.evaluate('requests.slice(-2)') == [[2, 1], [3, 3]]
    assert all('Row 2 ' not in text for text in page.evaluate('painted'))
    factor.press('Home')
    check_row(3, 9)
    assert page.evaluate('requests.at(-1)') == [3, 1]
    # Keep exactly one newer edit waiting for each real reply. There is no
    # pause in which the worker can catch up until the last dispatch.
    watch_status(block)
    page.evaluate("""() => {
      painted.length = 0;
      announced.length = 0;
      let row = 4;
      window.afterPost = () => {
        if (row === 8) { window.afterPost = null; return; }
        choose(++row);
      };
      choose(row);
    }""")
    check_row(8, 9)
    assert page.evaluate('requests.slice(-5)') == [[n, 1] for n in range(4, 9)]
    assert page.evaluate('painted') == [f'Row {n} · cached through 9' for n in range(5, 9)]
    assert page.evaluate('announced') == ['Row 8 · cached through 9']
    assert page.evaluate('statusChanges') == ['Updating', 'Ready']
    # A new, isolated supersession should again skip the obsolete frame.
    page.evaluate("""() => {
      painted.length = 0;
      window.afterPost = () => { window.afterPost = null; choose(3); };
      choose(1);
    }""")
    check_row(3, 9)
    assert page.evaluate('painted') == ['Row 3 · cached through 9']
    page.set_viewport_size({'width': 380, 'height': 800})
    for control in [slider, factor]:
        assert control.evaluate("e => e.parentNode.scrollWidth <= e.parentNode.clientWidth")
    block.screenshot(path=output/'display-narrow.png')
    # Fill nine missing rows in batches of four, four and one. A row within
    # the second batch must also be available without another refinement.
    page.evaluate('() => { painted.length = 0; choose(18); }')
    check_row(18, 18)
    assert page.evaluate('requests.slice(-3)') == [[18, 1], 'advance', 'advance']
    assert page.evaluate('painted') == [f'Row {n} · cached through {n}' for n in (13, 17, 18)]
    page.evaluate('choose(14)')
    check_row(14, 18)
    assert page.evaluate('requests.at(-1)') == [14, 1]
    page.evaluate("""() => {
      window.afterPost = () => {
        window.afterPost = null;
        document.querySelector('.lean-run-stop').click();
      };
      choose(24);
    }""")
    expect(slider).to_have_count(0)
    assert page.evaluate('requests.slice(-2)') == [[24, 1], 'terminate']
    run.click()
    check_row(6, 6)
    assert page.evaluate('requests.slice(-3)') == ['open', 'invoke', 'advance']
    # Pascal waits at each target. Exercise the other two control states by
    # changing only the scheduling tag on the next two real observations.
    page.evaluate("""() => {
      const demands = ["step", "idle", "done"];
      const receive = displayWorker.onmessage;
      displayWorker.onmessage = ({data}) => {
        if (data.state === "success") data.result.demand = demands.shift();
        receive({data});
      };
      choose(3);
    }""")
    check_row(3, 6)
    play, step = block.locator('.lean-run-play'), block.locator('.lean-run-step')
    expect(play).to_be_enabled()
    page.evaluate("""() => {
      window.suspend = hidden => {
        Object.defineProperty(document, 'hidden', {configurable: true, value: hidden});
        document.dispatchEvent(new Event('visibilitychange'));
      };
      suspend(true);
    }""")
    expect(play).to_be_disabled()
    expect(step).to_be_disabled()
    page.evaluate('suspend(false)')
    expect(step).to_be_enabled()
    # Play and Step leave when the model stops proposing steps. Keyboard focus
    # moves to the slider instead of falling back to the page.
    step.focus()
    page.keyboard.press('Enter')
    expect(step).to_have_count(0)
    expect(slider).to_be_focused()
    assert page.evaluate('requests.at(-1)') == 'advance'
    # Terminal replies retire the outstanding edit, including its accessible value.
    for terminal in ('done', 'error'):
        if terminal == 'error':
            run.click()
            check_row(6, 6)
            page.evaluate("""() => {
              const receive = displayWorker.onmessage;
              displayWorker.onmessage = ({data}) => {
                if (data.state === 'success') {
                  data.result.demand = 'error';
                  data.result.frame.error = {kind: 'some', value: 'End of test'};
                }
                receive({data});
              };
            }""")
        page.evaluate("""() => {
          window.afterPost = () => { window.afterPost = null; choose(5); };
          choose(4);
        }""")
        check_row(4, 6)
        expect(slider).to_be_disabled()
        expect(block.locator('[aria-valuetext]')).to_have_count(0)
        expect(block.locator('.lean-run-target-value')).to_have_text(['4', '1'])
        assert page.evaluate('requests.at(-1)') == [4, 1]
    expect(block.locator('.lean-run-sequence-error')).to_have_text('End of test')
    block.locator('input[type=text]').fill('invalid')
    run.click()
    expect(slider).to_have_count(0)
    assert page.evaluate('requests.at(-1)') == 'terminate'
    assert not errors, errors
    page.close()


def check_canvas_display(browser, url, output):
    page = browser.new_page(viewport={'width': 960, 'height': 850})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    workers = []
    page.on('worker', workers.append)
    page.goto(url)
    block = page.locator('.lean-run[data-experiment*="sampleColor"]')
    run = block.locator('[type="submit"]')
    slider = block.get_by_role('slider', name='Column')
    image = block.locator('canvas[data-preview=current]')

    def check_column(n):
        expect(block.locator('.lean-run-sequence-position')).to_have_text(
            f'RGB ({n}, 128, {255-n})', timeout=20000)
        expect(slider).to_have_value(str(n))
        expect(image).to_have_accessible_name(f'Blue to red gradient with column {n} selected')
        expect(block.locator('canvas:visible')).to_have_count(1)
        expect(block.locator('iframe')).to_have_count(0)
        # Sample the original bitmap and the moving vector ring.
        pixels = image.evaluate("""(canvas, n) => {
          const pixel = x => [...canvas.getContext('2d').getImageData(x, 64, 1, 1).data];
          return [pixel(2*n+1), pixel(2*n+11)];
        }""", n)
        assert pixels == [[n, 128, 255-n, 255], [255, 255, 255, 255]], pixels

    run.click()
    check_column(96)
    slots = block.locator('canvas').element_handles()
    assert len(slots) == 2
    count = len(workers)
    slider.press('ArrowRight')
    check_column(97)
    # Both buffers are warm. Reassigning an unchanged dimension also clears it.
    block.evaluate("""el => {
      window.resizes = [];
      const observer = new MutationObserver(records => resizes.push(...records));
      observer.observe(el, {subtree: true, attributes: true, attributeFilter: ['width', 'height']});
    }""")
    slider.evaluate("""e => {
      for (const n of [110, 150, 210]) {
        e.value = n;
        e.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }""")
    check_column(210)
    assert page.evaluate('resizes.filter(r => r.target.matches("canvas")).length') == 0
    for slot in slots:
        assert slot.evaluate('c => c.isConnected && c.width > 0 && c.height > 0')
    assert count > 0 and len(workers) == count
    block.screenshot(path=output/'color-sampler.png')
    page.set_viewport_size({'width': 380, 'height': 800})
    assert image.evaluate('e => e.offsetWidth <= e.closest(".lean-run").clientWidth')
    block.locator('.lean-run-stop').click()
    expect(block.locator('canvas')).to_have_count(0)
    for slot in slots:
        assert slot.evaluate('c => [c.isConnected, c.width, c.height]') == [False, 0, 0]
    run.click()
    check_column(96)
    assert len(workers) > count
    assert not errors, errors
    page.close()


def check_curve(browser, url, output):
    page = browser.new_page(viewport={'width': 960, 'height': 980})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url)
    block = page.locator('.lean-run[data-experiment*="lissajous"]')
    run = block.locator('[type="submit"]')
    x = block.get_by_role('slider', name='Horizontal cycles')
    y = block.get_by_role('slider', name='Vertical cycles')
    play = block.locator('.lean-run-play')
    step = block.locator('.lean-run-step')

    def check(horizontal, vertical, tick):
        expect(block.locator('.lean-run-sequence-position')).to_have_text(f'Step {tick}', timeout=20000)
        expect(block.locator('canvas[data-preview=current]')).to_have_accessible_name(
            f'Frequency ratio {horizontal} ∶ {vertical}')
        expect(x).to_have_value(str(horizontal))
        expect(y).to_have_value(str(vertical))

    run.click()
    check(3, 2, 0)
    # These Steps must not disappear behind the first outstanding request.
    step.evaluate('e => { for (let i = 0; i < 9; ++i) e.click(); }')
    check(3, 2, 9)
    # Supersede a real tick and let its canvas paint finish before the host
    # promise resolves. A skipped paint must still release the next target.
    page.evaluate("""async () => {
      const { ExperimentHost } = await import(new URL("../lean-run/host.js", location.href));
      const advance = ExperimentHost.prototype.advance;
      ExperimentHost.prototype.advance = async function() {
        ExperimentHost.prototype.advance = advance;
        const result = await advance.call(this);
        await new Promise(resolve => setTimeout(resolve, 0));
        return result;
      };
      const post = Worker.prototype.postMessage;
      window.sent = [];
      Worker.prototype.postMessage = function(data, ...args) {
        post.call(this, data, ...args);
        if (data.description?.declaration !== "LeanRunGate.lissajous") return;
        sent.push(data.operation === "dispatch" ? data.input : data.operation);
        if (sent.length !== 1) return;
        const inputs = document.querySelectorAll(".lean-run-target input");
        for (const [i, value] of [[0, 6], [1, 4], [0, 5]]) {
          inputs[i].value = value;
          inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
        }
      };
    }""")
    play.click()
    check(5, 4, 10)
    expect(play).to_have_text('Play')
    assert page.evaluate('sent') == ['advance', [5, 4]]
    block.screenshot(path=output/'lissajous.png')
    y.press('ArrowRight')
    check(5, 5, 10)
    expect(y).to_be_focused()
    # A target before a Step must reach the model even if another edit
    # follows in the same task.
    page.evaluate("""() => {
      const [x, y] = document.querySelectorAll(".lean-run-target input");
      const set = (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const tick = () => document.querySelector(".lean-run-step").click();
      set(x, 7); set(y, 3); tick(); tick(); set(y, 5); set(x, 4); tick();
    }""")
    check(4, 5, 13)
    assert page.evaluate('sent') == [
        'advance', [5, 4], [5, 5], [7, 3], 'advance', 'advance', [4, 5], 'advance']
    # Start Play with explicit work queued. Pause as soon as the first
    # frame commits. Neither the playback delay nor Pause may park the tail.
    block.get_by_role('combobox').select_option('2000')
    for mixed in (False, True):
        page.evaluate("""mixed => {
          const play = document.querySelector(".lean-run-play");
          const step = document.querySelector(".lean-run-step");
          const controls = document.querySelectorAll(".lean-run-target input");
          const set = (i, value) => {
            controls[i].value = value;
            controls[i].dispatchEvent(new Event("input", { bubbles: true }));
          };
          const observer = new MutationObserver(() => {
            observer.disconnect();
            // Pause after the worker and presentation promises settle.
            setTimeout(() => play.click(), 0);
          });
          observer.observe(document.querySelector(".lean-run-canvas-figure"),
            { subtree: true, attributes: true, attributeFilter: ["data-preview"] });
          if (mixed) { set(0, 7); step.click(); set(1, 6); }
          else { step.click(); step.click(); step.click(); }
          play.click();
        }""", mixed)
        if mixed:
            check(7, 6, 17)
            assert page.evaluate('sent.slice(-3)') == [[7, 5], 'advance', [7, 6]]
        else:
            check(4, 5, 16)
            assert page.evaluate('sent.slice(-3)') == ['advance'] * 3
        expect(play).to_have_text('Play')
    page.set_viewport_size({'width': 380, 'height': 800})
    for slider in [x, y]:
        assert slider.evaluate('e => e.parentNode.scrollWidth <= e.parentNode.clientWidth')
    block.locator('.lean-run-stop').click()
    expect(block.get_by_role('slider')).to_have_count(0)
    run.click()
    check(3, 2, 0)
    # Keep a newer target queued until the final canvas frame. Intermediate
    # paints must not make the live status oscillate between busy and paused.
    watch_status(block)
    x.focus()
    block.evaluate("""root => {
      const x = root.querySelector('.lean-run-target input');
      const change = n => {
        x.value = n;
        x.dispatchEvent(new Event('input', {bubbles: true}));
      };
      window.shown = [];
      new MutationObserver(() => {
        shown.push(root.querySelector('canvas[data-preview=current]').getAttribute('aria-label'));
      }).observe(root, {subtree: true, attributes: true, attributeFilter: ['data-preview']});
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(data, ...args) {
        post.call(this, data, ...args);
        if (data.operation !== 'dispatch') return;
        const n = data.input[0];
        if (n < 8) change(n + 1);
        else Worker.prototype.postMessage = post;
      };
      change(4);
    }""")
    check(8, 2, 0)
    assert page.evaluate('shown') == [f'Frequency ratio {n} ∶ 2' for n in range(5, 9)]
    assert page.evaluate('statusChanges') == ['Advancing', 'Paused']
    expect(x).to_be_focused()
    expect(block.locator('[aria-valuetext]')).to_have_count(0)
    assert not errors, errors
    page.close()
