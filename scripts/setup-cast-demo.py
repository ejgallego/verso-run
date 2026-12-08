"""Prepare the optional Cast infoview demo from this checkout's pinned dependencies."""
import argparse
import os
from pathlib import Path
import shlex
import subprocess

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--editor-fixture', action='store_true',
                    help='Build tests/cast/CastEditorFixture.lean instead of demo/infoview/LeanRunInfoview/Demo.lean')
args = parser.parse_args()

logs = ROOT / '_out/cast-demo'
logs.mkdir(parents=True, exist_ok=True)
tmp = ROOT / '.cache/tmp'
tmp.mkdir(parents=True, exist_ok=True)
env = {**os.environ, 'TMPDIR': str(tmp)}


def run(command, name, cwd=ROOT):
    log = logs / f'{name}.log'
    result = subprocess.run(command, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    log.write_text(result.stdout)
    if result.returncode != 0:
        raise SystemExit(f'{name} failed (see {log}):\n{result.stdout[-1200:]}')


vir = ROOT / '.lake/packages/lean_vir'
if not (vir / 'node_modules/esbuild').exists():
    run(['npm', 'ci', '--cache', str(ROOT / '.cache/npm')], 'npm', vir)
run(['lake', 'build', 'lean-run-infoview-assets'], 'assets-build')
run(['lake', 'exe', 'lean-run-infoview-assets'], 'assets')
run(['node', 'scripts/bundle-cast-demo.mjs'], 'bundle')
document_module = 'CastEditorFixture' if args.editor_fixture else 'LeanRunInfoview.Demo'
document_path = 'tests/cast/CastEditorFixture.lean' if args.editor_fixture else 'demo/infoview/LeanRunInfoview/Demo.lean'
run(['lake', 'build', '+' + document_module + ':olean'], 'demo-build')
print('Ready:', shlex.join(['code', '--new-window', str(ROOT), '--goto', str(ROOT / (document_path + ':14'))]))
