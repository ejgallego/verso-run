"""Exercise required Lean playback and the minimum host capabilities."""
from pathlib import Path
import shutil

from playwright.sync_api import expect


def playback_site(command, output, served, plan):
    command(['lake', 'env', 'lean', 'tests/Playback.lean'], 'native-playback')
    controller = plan['playback']
    assert set(controller['expectedExports']) == {'VersoLeanRun.Playback.create', 'VersoLeanRun.Playback.drive'}
    assert (served/'root'/controller['pack']).is_file()
    assert 'wasm-unsafe-eval' in (served/'root/Greeting/index.html').read_text()
    rejected = output/'restricted'
    error = command(['lake', 'exe', 'lean-run-publication-check', 'restricted', '--output', str(rejected)],
                    'live-requires-wasm', expected=1)
    assert 'contentSecurityPolicy.allowWebAssemblyCompilation' in error, error
    assert not (rejected/'html-multi/lean-run/publication.json').exists()
    shutil.copy2(Path(__file__).with_name('live-replay.js'), served)
    return controller


def check_playback(browser, base, controller):
    url = base + 'nested/prefix/manual/'
    pack = url + controller['pack']
    errors = []

    def visit(path, setup=None):
        page = browser.new_page()
        # A WebAssembly-capable host can lack this newer Promise API.
        page.add_init_script('delete Promise.withResolvers')
        page.on('pageerror', lambda error: errors.append(str(error)))
        if setup:
            setup(page)
        page.goto(url + path + '/', wait_until='domcontentloaded')
        page.wait_for_selector('.lean-run[data-enhanced=true]')
        return page

    requests = []
    for path in ('Greeting', 'Stack-stepper'):
        page = visit(path, lambda p: p.on('request', lambda r: requests.append(r.url)))
        form = page.locator('.lean-run').first
        form.locator('[type=submit]').click()
        expect(form).to_have_attribute('data-state', 'success', timeout=15000)
        if path == 'Stack-stepper':
            form.locator('.lean-run-sequence-next').click()
            expect(form.locator('.lean-run-sequence-position')).to_contain_text('Step 2')
        page.close()
    assert pack not in requests

    page = visit('Greeting')
    stats = page.evaluate("""async base => {
        const { exercise } = await import(base + 'live-replay.js');
        return exercise(base + 'nested/prefix/manual/lean-run/');
    }""", base)
    assert stats['cases'] == 24000
    page.close()

    page = visit('Game-of-Life')
    life = page.locator('.lean-run[data-experiment*="LeanRunSequence.Life.lifeView"]').first
    life.locator('textarea').fill('.#.\n..#\n###')
    life.locator('[type=submit]').click()
    expect(life).to_contain_text('Generation 0', timeout=15000)
    life.locator('.lean-run-step').click()
    expect(life).to_contain_text('Generation 1')
    life.locator('select').select_option('500')
    life.locator('.lean-run-play').click()
    expect(life).to_contain_text('Generation 2')
    life.locator('textarea').fill('...\n###\n...')
    life.locator('[type=submit]').click()
    expect(life).to_contain_text('Generation 1')
    expect(life.locator('.lean-run-play')).to_have_text('Pause')
    life.locator('.lean-run-stop').click()
    expect(life).to_have_attribute('data-state', 'stopped')
    page.close()

    # Both placements must reach worker startup before releasing the one UI pack.
    held = []
    def intercept(page):
        page.route(pack, held.append)
        page.add_init_script('''window.opened = 0;
          const post = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function(data, ...args) {
            if (data.operation === "open") ++opened;
            post.call(this, data, ...args);
          };''')

    page = visit('Lissajous-curves', intercept)
    page.evaluate("""() => {
      const a = document.querySelector('.lean-run');
      a.after(a.cloneNode(true));
    }""")
    forms = page.locator('.lean-run')
    for form in (forms.first, forms.last):
        form.locator('[type=submit]').click()
        expect(form).to_have_attribute('data-state', 'loading')
    page.wait_for_function('opened >= 2')
    forms.first.locator('.lean-run-stop').click()
    expect(forms.first).to_have_attribute('data-state', 'stopped')
    assert len(held) == 1
    held[0].continue_()
    expect(forms.last).to_contain_text('Step 0', timeout=15000)
    forms.last.locator('.lean-run-step').click()
    expect(forms.last).to_contain_text('Step 1')
    expect(forms.first).to_have_attribute('data-state', 'stopped')
    assert len(held) == 1
    page.close()

    def corrupt(route):
        plan = route.fetch().json()
        plan['playback']['expectedExports']['VersoLeanRun.Playback.drive']['effect'] = 'pure'
        route.fulfill(json=plan)

    page = visit('Lissajous-curves', lambda p: p.route('**/publication.json', corrupt))
    form = page.locator('.lean-run')
    form.locator('[type=submit]').click()
    expect(form).to_have_attribute('data-state', 'failed', timeout=15000)
    expect(form).to_contain_text('signature', ignore_case=True)
    page.close()
    def missing(route):
        plan = route.fetch().json()
        del plan['playback']
        route.fulfill(json=plan)

    def block_wasm(route):
        response = route.fetch()
        route.fulfill(response=response, headers={**response.headers, 'content-security-policy': "script-src 'self' 'unsafe-inline'"})

    for pattern, handler, message in [
        ('**/publication.json', missing, 'Missing live playback contract'),
        ('**/Lissajous-curves/', block_wasm, 'WebAssembly'),
    ]:
        page = visit('Lissajous-curves', lambda p: p.route(pattern, handler))
        form = page.locator('.lean-run')
        form.locator('[type=submit]').click()
        expect(form).to_have_attribute('data-state', 'failed', timeout=15000)
        expect(form).to_contain_text(message, ignore_case=True)
        page.close()
    assert not errors, errors
    return stats
