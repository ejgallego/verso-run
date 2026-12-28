"""Generate the examples, the other sites, and the landing page that joins them."""
from html import escape
from pathlib import Path
import json
import re
import shutil
import subprocess
import sys
from urllib.parse import quote

MOVED = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>This page has moved</title>
<link rel="canonical" href="{target}">
<script>location.replace({script} + location.search + location.hash)</script>
<noscript><meta http-equiv="refresh" content="0; url={target}"></noscript>
</head><body><p><a href="{target}">This page has moved.</a></p></body></html>
"""


def redirect_moved_pages(site, folder):
    """Send `/<page>/` to `/<folder>/<page>/` for each page the root does not have."""
    for page in sorted((site / folder).rglob("index.html")):
        old = page.relative_to(site / folder)
        if (site / old).exists():
            continue
        target = "../" * len(old.parent.parts) + quote(f"{folder}/{old.parent.as_posix()}/")
        (site / old).parent.mkdir(parents=True, exist_ok=True)
        (site / old).write_text(MOVED.format(target=escape(target), script=json.dumps(target)))


root = Path(__file__).resolve().parent.parent
site = root / "_out/html-multi"
if site.exists():
    shutil.rmtree(site)
subprocess.run(["lake", "exe", "lean-run-gallery", "--depth", "2"], cwd=root, check=True)
# One page for each feature, for the deployment check. These pages used to be at
# the root, so their old addresses redirect here.
subprocess.run(["lake", "exe", "lean-run-demo", "--output", "_out/checks", "--depth", "2"],
               cwd=root, check=True)
shutil.copytree(root / "_out/checks/html-multi", site / "checks")
redirect_moved_pages(site, "checks")
subprocess.run(["lake", "exe", "lean-run-blog-demo", "--output", str(site / "blog")],
               cwd=root, check=True)
subprocess.run(["lake", "exe", "lean-run-slides-demo", "--output", str(site / "slides")],
               cwd=root, check=True)
# The root landing uses the Blog home's own relative asset/link convention.
# The example pages and their execution inventory are already at the root.
home = (site / "blog/index.html").read_text()
home, base_count = re.subn(r'(<base\s+href=")[^"]*(")',
    lambda match: match[1] + 'blog/' + match[2], home)
assert base_count == 1, "Expected one Blog base URL in the generated homepage"
# Run consoles resolve their renderer from the page's own address, not its base.
home, run_count = re.subn(r'(data-lean-run-renderer=")(?=lean-run/)', r'\1blog/', home)
assert run_count, "Expected a Run console on the generated homepage"
(site / "index.html").write_text(home)
subprocess.run([sys.executable, "scripts/build-user-guide.py"], cwd=root, check=True)
guide = site / "guide"
if guide.exists():
    shutil.rmtree(guide)
shutil.copytree(root / "_out/guide/html-multi", guide)
subprocess.run([sys.executable, "scripts/build-api-reference.py"], cwd=root, check=True)
reference = site / "api"
if reference.exists():
    shutil.rmtree(reference)
shutil.copytree(root / ".lake/build/literate-html", reference)
manifest = json.loads((root / "lake-manifest.json").read_text())
publication = json.loads((site / "lean-run/publication.json").read_text())
runtime = json.loads((site / publication["runtimeManifest"]).read_text())
identity = {
    "source": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
    "dirty": bool(subprocess.check_output(["git", "status", "--porcelain"], cwd=root, text=True).strip()),
    "dependencies": {p["name"]: p["rev"] for p in manifest["packages"]},
    "runtime": runtime["contentId"],
}
(site / "verso-run-build.json").write_text(json.dumps(identity, indent=2) + "\n")
print(f"Combined demo: {site}")
