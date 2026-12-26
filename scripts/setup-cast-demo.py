"""Prepare the optional Cast infoview demo via Lake's setup-cast script."""
import argparse
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--editor-fixture', action='store_true',
                    help='Build tests/cast/CastEditorFixture.lean instead of demo/infoview/LeanRunInfoview/Demo.lean')
args = parser.parse_args()

tmp = ROOT / '.cache/tmp'
tmp.mkdir(parents=True, exist_ok=True)
env = {**os.environ, 'TMPDIR': str(tmp)}
cmd = ['lake', 'run', 'setup-cast'] + (['--editor-fixture'] if args.editor_fixture else [])
raise SystemExit(subprocess.run(cmd, cwd=ROOT, env=env).returncode)
