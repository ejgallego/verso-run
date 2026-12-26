"""Small shared utilities; assertions and browser scenarios stay in their suites."""
from contextlib import contextmanager
from functools import partial
import http.server
from pathlib import Path
import shutil
import subprocess
import threading
import time


def chromium_executable(playwright):
    """Prefer Playwright's matched Chromium when installed; fall back to system Chrome."""
    return None if Path(playwright.chromium.executable_path).is_file() else shutil.which('google-chrome')


OUTPUT_MARKER = '.verso-run-output'


def prepare_output(path):
    """Return an empty output directory, clearing only one that this function created.

    The marker records the directory's own path, so a copied marker or a moved
    directory does not permit deletion. Raises ValueError and changes nothing
    when the path holds anything else.
    """
    path = Path(path).absolute()
    if path.is_symlink():
        raise ValueError(f'{path} is a symbolic link; choose a real directory')
    path = path.resolve()
    marker = path / OUTPUT_MARKER
    if path.exists():
        if not path.is_dir():
            raise ValueError(f'{path} is not a directory')
        if any(path.iterdir()):
            owned = (marker.is_file() and not marker.is_symlink()
                     and marker.read_text() == f'{path}\n')
            if not owned or Path(__file__).resolve().is_relative_to(path):
                raise ValueError(f'{path} is not empty and was not created by an earlier run; remove it or choose another')
            shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)
    marker.write_text(f'{path}\n')
    return path


def run_command(arguments, log, expected=0, *, output, cwd):
    """Stream merged output to a log and return it for diagnostic assertions."""
    path = Path(output) / (log + '.log')
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w') as stream:
        result = subprocess.run(arguments, cwd=cwd, text=True,
                                stdout=stream, stderr=subprocess.STDOUT)
    text = path.read_text()
    assert (result.returncode == 0) == (expected == 0), (
        f'{arguments} exited {result.returncode}; see {path}\n{text[-5000:]}')
    return text


def inventory(path):
    """Compare names and bytes independently of filesystem enumeration order."""
    path = Path(path)
    return {file.relative_to(path): file.read_bytes()
            for file in path.rglob('*') if file.is_file()}


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            pass


@contextmanager
def serve_directory(directory):
    """Own the HTTP listener and its thread, including exceptional exits."""
    server = http.server.ThreadingHTTPServer(
        ('127.0.0.1', 0), partial(QuietHandler, directory=str(directory)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{server.server_port}/'
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


@contextmanager
def delayed_renderer(page, url):
    """Let the test interact with static controls before the renderer loads."""
    pattern = '**/lean-run/renderer.js'
    held = []
    page.route(pattern, held.append, times=1)
    with page.expect_request(pattern):
        page.goto(url, wait_until='domcontentloaded')
    try:
        yield
    finally:
        assert len(held) == 1
        held[0].continue_()


def wait_until_still(element, frames=5):
    """Wait until the slide holding element stops scrolling.

    A result that ends below a slide scrolls it into view; a click aimed
    during that motion can land on whatever has moved under its point.
    Outside a deck this returns after the given number of frames."""
    element.evaluate("""(element, frames) => new Promise(done => {
      const slide = element.closest('.reveal .slides > section');
      let last = slide?.scrollTop, still = 0;
      const tick = () => {
        const top = slide?.scrollTop;
        still = top === last ? still + 1 : 0;
        last = top;
        if (still >= frames) done(); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })""", frames)


def settled_workers(page, quiet=1.0):
    """Count the page's live workers once none has started or ended for a while.

    Consoles that come into view open their programs in new workers, so a count
    taken before that settles does not measure what a test does next."""
    seen, since = len(page.workers), time.monotonic()
    while time.monotonic() - since < quiet:
        page.wait_for_timeout(100)
        if len(page.workers) != seen:
            seen, since = len(page.workers), time.monotonic()
    return seen


def only_shown_slide_workers(page, timeout=5.0):
    """Wait until only the consoles shown on the current slide keep workers.

    A shown console opens its program before Run; every hidden one has stopped
    or released its own. Run is enabled exactly on the shown consoles."""
    shown = page.evaluate('''[...document.querySelectorAll('.lean-run-slides')]
        .filter(e => !e.querySelector('[type=submit]').disabled).length''')
    deadline = time.monotonic() + timeout
    while len(page.workers) > shown and time.monotonic() < deadline:
        page.wait_for_timeout(50)
    assert len(page.workers) <= shown, (len(page.workers), shown)
