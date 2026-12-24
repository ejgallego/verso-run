"""Generate the three genres and their landing page, preserving Manual URLs."""
from pathlib import Path
import json
import re
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parent.parent
site = root / "_out/html-multi"
if site.exists():
    shutil.rmtree(site)
subprocess.run(["lake", "exe", "lean-run-gallery", "--depth", "2"], cwd=root, check=True)
# One page for each feature. The deployment check runs them; no page links here.
subprocess.run(["lake", "exe", "lean-run-demo", "--output", "_out/checks", "--depth", "2"],
               cwd=root, check=True)
shutil.copytree(root / "_out/checks/html-multi", site / "checks")
subprocess.run(["lake", "exe", "lean-run-blog-demo", "--output", str(site / "blog")],
               cwd=root, check=True)
subprocess.run(["lake", "exe", "lean-run-slides-demo", "--output", str(site / "slides")],
               cwd=root, check=True)
# The root landing uses the Blog home's own relative asset/link convention.
# Existing Manual chapters and their root execution inventory keep their URLs.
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
