"""Exercise raw markup through VersoLeanRun.Preview.document and createRunUi."""
import argparse, json, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
from harness import chromium_executable, serve_directory

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--site', required=True)
parser.add_argument('--output', default='_out/preview-policy')
args = parser.parse_args()
output = Path(args.output).resolve()
output.mkdir(parents=True, exist_ok=True)
checks = []

with serve_directory(Path(args.site).resolve()) as base, sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=chromium_executable(p))
    page = browser.new_page()
    requests = []
    def external(route):
        requests.append(route.request.url)
        route.fulfill(body='external resource')
    page.route('**/preview-external-*', external)
    page.goto(base+'Greeting/')
    page.wait_for_selector('.lean-run[data-enhanced]')
    markup = f'''<p id="benign">Raw Html remains visible</p>
        <script>parent.postMessage("preview-script", "*")</script>
        <img src="{base}preview-external-image" onerror="parent.postMessage('preview-event', '*')">
        <svg onload="parent.postMessage('preview-event', '*')"></svg>
        <link rel="stylesheet" href="{base}preview-external-style">
        <style>@import url('{base}preview-external-import');</style>
        <iframe src="{base}preview-external-frame"></iframe>
        <a id="escape" target="_top" href="{base}preview-external-navigation">Escape</a>
        <form action="{base}preview-external-form"><button id="submit">Submit</button></form>'''
    shell_len = int(subprocess.check_output(
        ['lake', 'env', 'lean', '--stdin'],
        input='import VersoLeanRun.Preview\n#eval IO.println (VersoLeanRun.Preview.document "").length\n',
        cwd=ROOT, text=True).strip())
    contract_shell = page.evaluate('''async () => {
        const {PREVIEW_SHELL_BUDGET} = await import(new URL('../lean-run/contract.js', location.href));
        return PREVIEW_SHELL_BUDGET;
    }''')
    assert shell_len == contract_shell, (shell_len, contract_shell)
    checks.append(f'Preview.document empty shell length ({shell_len}) matches PREVIEW_SHELL_BUDGET')
    wrapped = subprocess.check_output(
        ['lake', 'env', 'lean', '--stdin'],
        input='import VersoLeanRun.Preview\n#eval IO.println (VersoLeanRun.Preview.document '
              + json.dumps(markup) + ')\n',
        cwd=ROOT, text=True)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    for kind in ['html', 'sequence', 'automaton']:
        await_result = page.evaluate('''async ({kind, wrapped}) => {
            globalThis.previewMessages = [];
            globalThis.observePreview ??= event => {
                if (String(event.data).startsWith('preview-')) previewMessages.push(event.data);
            };
            addEventListener('message', observePreview);
            const Preact = await import(new URL('../lean-run/vendor/preact.js', location.href));
            const {createRunUi} = await import(new URL('../lean-run/ui.js', location.href));
            const {HtmlPreview, SequenceView, AutomatonView} = createRunUi(Preact);
            const host = document.createElement('div');
            host.id = 'policy-preview';
            // Keep real clicks clear of the Manual's fixed navigation.
            host.style.cssText = 'position:fixed;top:20px;left:20px;width:760px;height:600px;z-index:2147483647;background:white;overflow:auto';
            document.body.append(host);
            const html = {srcdoc: wrapped};
            const frame = {label: '<img src=x onerror=alert(1)>', content: wrapped,
                    error: {kind:'some', value:'<script>alert(1)</script>'}};
            const payload = {
                kind,
                data: kind === 'html' ? html : kind === 'automaton' ? frame : {initial: frame, steps: []},
                token: 1,
                isInitial: true,
            };
            const renderView = (active, onDone, onFail) => {
                const el = kind === 'html'
                    ? Preact.createElement(HtmlPreview, {
                        payload: active, title: 'Policy check', retained: false,
                        onReady: onDone, onError: (_t, e) => onFail(e),
                    })
                    : kind === 'sequence'
                    ? Preact.createElement(SequenceView, {
                        payload: active, title: 'Policy check', retained: false,
                        onReady: onDone, onError: (_t, e) => onFail(e),
                    })
                    : Preact.createElement(AutomatonView, {
                        hasBoard: Boolean(active),
                        stage: active, title: 'Policy check', retained: false,
                        ready: Boolean(active), playing: false, playLeads: false,
                        onPlayToggle: () => {}, onStep: () => {},
                        onPresent: (stage, swap) => { swap(); onDone(stage.token); }, onError: (_t, e) => onFail(e),
                    });
                Preact.render(el, host);
            };
            globalThis.policyClear = () => renderView(null, () => {}, () => {});
            globalThis.policyDispose = () => { Preact.render(null, host); host.remove(); };
            return await new Promise((resolve, reject) => {
                renderView(payload, () => resolve(true), reject);
            });
        }''', {'kind': kind, 'wrapped': wrapped})
        assert await_result is True
        selector = '#policy-preview iframe' + ('[data-preview="current"]' if kind == 'automaton' else '')
        frame = page.locator(selector)
        assert frame.get_attribute('sandbox') == ''
        inside = page.frame_locator(selector)
        assert inside.locator('#benign').inner_text() == 'Raw Html remains visible'
        if kind != 'html':
            assert page.locator('#policy-preview .lean-run-sequence-strip img').count() == 0
            assert page.locator('#policy-preview .lean-run-sequence-error script').count() == 0
        checks.append(kind+': raw markup renders; control labels and errors remain text')
        page.wait_for_timeout(100)
        assert page.evaluate('previewMessages') == []
        assert requests == [], requests
        checks.append(kind+': scripts, event handlers and external embedded resources are blocked')
        original = page.url
        inside.locator('#escape').click()
        inside.locator('#submit').click()
        page.wait_for_timeout(100)
        assert page.url == original
        assert requests == [], requests
        checks.append(kind+': top navigation and form submission are blocked')
        page.evaluate('policyClear()')
        view_sel = '#policy-preview > iframe' if kind == 'html' else '#policy-preview > div'
        assert page.locator(view_sel).is_hidden()
        if kind == 'html': assert frame.get_attribute('srcdoc') is None
        else: assert page.locator('#policy-preview iframe').count() == 0
        page.evaluate('policyDispose()')
        checks.append(kind+': clearing removes the old preview and disposes its presenter')
    assert not errors, errors
    browser.close()
(output/'results.json').write_text(json.dumps({'checks': checks}, indent=2)+'\n')
print(f'{len(checks)} raw preview policy checks passed', flush=True)
