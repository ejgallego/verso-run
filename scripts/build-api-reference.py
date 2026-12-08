"""Build Verso's literate HTML with source freshness for the pinned module system."""
import hashlib
from html.parser import HTMLParser
from pathlib import Path
import shutil
import subprocess
import tomllib

root = Path(__file__).resolve().parent.parent
sources = root / 'src/views'
build = root / '.lake/build'
stamp = build / 'api-reference-inputs.sha256'
files = sorted(sources.rglob('*.lean'))
config_file = root / 'literate.toml'
config = tomllib.loads(config_file.read_text())
inputs = files + [Path(__file__).resolve(), config_file] + [root / name for name in
    config.get('extra_css', []) + config.get('extra_js', [])]
digest = hashlib.sha256()
for source in inputs:
    digest.update(str(source.relative_to(root)).encode() + b'\0')
    digest.update(source.read_bytes() + b'\0')
signature = digest.hexdigest()

# At the pinned Verso revision, module:literate tracks only the public olean.
# A module docstring can change without changing that artifact. Invalidate
# only this library's extracted JSON when its source changes; Verso still owns
# planning, extraction and rendering. Refresh all modules in this library so
# imported declaration hovers also reflect changed documentation. The pinned HTML
# facet also omits extra asset contents from its trace, so track configuration,
# assets, and this build helper here and invalidate the rendered site when any
# input changes.
if not stamp.is_file() or stamp.read_text().strip() != signature:
    for source in files:
        extracted = build / 'literate' / source.relative_to(sources).with_suffix('.json')
        extracted.unlink(missing_ok=True)
    (build / 'literate-html.trace').unlink(missing_ok=True)
    # The HTML facet writes current pages but does not retire old paths after a
    # module or its configured URL moves. This directory contains only our
    # generated reference; rebuilding it prevents stale pages entering a package.
    rendered = build / 'literate-html'
    if rendered.exists():
        shutil.rmtree(rendered)

subprocess.run(['lake', 'build', ':literateHtml'], cwd=root, check=True)


class ShyToWbr(HTMLParser):
    """Replace `&shy;` entities in HTML text nodes without touching tags or raw elements."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.parts = []
        self.raw_tag = None

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'):
            self.raw_tag = tag
        self.parts.append(self.get_starttag_text())

    def handle_startendtag(self, tag, attrs):
        self.parts.append(self.get_starttag_text())

    def handle_endtag(self, tag):
        if self.raw_tag == tag:
            self.raw_tag = None
        self.parts.append(f'</{tag}>')

    def handle_data(self, data):
        self.parts.append(data)

    def handle_entityref(self, name):
        self.parts.append('<wbr>' if name == 'shy' and self.raw_tag is None else f'&{name};')

    def handle_charref(self, name):
        self.parts.append(f'&#{name};')

    def handle_comment(self, data):
        self.parts.append(f'<!--{data}-->')

    def handle_decl(self, decl):
        self.parts.append(f'<!{decl}>')

    def handle_pi(self, data):
        self.parts.append(f'<?{data}>')

    def unknown_decl(self, data):
        self.parts.append(f'<![{data}]>')


def replace_shy_in_text(html):
    rewriter = ShyToWbr()
    rewriter.feed(html)
    rewriter.close()
    return ''.join(rewriter.parts)


# The pinned literate renderer inserts `&shy;` entities after dots in highlighted
# tokens, including inside string literals. Use a word-break element so line
# wrapping adds no characters to copied Lean. Authored U+00AD characters,
# attributes, scripts, styles, and escaped text such as &amp;shy; remain unchanged.
for page in (build / 'literate-html').rglob('*.html'):
    html = page.read_text()
    if '&shy;' in html:
        updated = replace_shy_in_text(html)
        if updated != html:
            page.write_text(updated)
stamp.write_text(signature + '\n')
