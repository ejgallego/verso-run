"""Generate the Verso user guide, including its checked examples and Run resources."""
import argparse
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--output', default='_out/guide', help='Manual output directory')
args = parser.parse_args()
output = root / args.output
if output.exists():
    shutil.rmtree(output)
subprocess.run(['lake', 'exe', 'verso-run-guide', '--output', str(output),
                '--depth', '1'], cwd=root, check=True)
print(f'User guide: {output / "html-multi"}')
