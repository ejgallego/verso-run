"""Acceptance output is cleared only in a directory that an earlier run created."""
from harness import OUTPUT_MARKER, prepare_output
from pathlib import Path
import shutil
import tempfile


def refused(path, *kept):
    try:
        prepare_output(path)
    except ValueError:
        assert all(file.read_text() == 'keep' for file in kept), path
    else:
        raise AssertionError(f'{path} was accepted')


def keep(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('keep')
    return path


with tempfile.TemporaryDirectory() as temporary:
    top = Path(temporary).resolve()

    # A repeated run starts empty; links inside the output are removed, not followed.
    outside = keep(top/'outside/file')
    run = prepare_output(top/'runs/first')
    keep(run/'site/old.html')
    (run/'linked').symlink_to(outside.parent)
    assert prepare_output(run) == run
    assert [file.name for file in run.iterdir()] == [OUTPUT_MARKER]
    assert outside.read_text() == 'keep'

    # An existing empty directory is usable, and then belongs to the run.
    (top/'empty').mkdir()
    assert prepare_output(prepare_output(top/'empty')) == top/'empty'

    # Other files are kept, whatever their names.
    refused(top/'logs', keep(top/'logs/build.log'), keep(top/'logs/notes.txt'))
    refused(top/'file', keep(top/'file'))

    # A marker counts only in the directory that it names, and only as a real file.
    keep(run/'result')
    shutil.copytree(run, top/'copy')
    refused(top/'copy', top/'copy/result')
    linked = keep(top/'linked-marker/result')
    (linked.parent/OUTPUT_MARKER).symlink_to(run/OUTPUT_MARKER)
    refused(linked.parent, linked)

    # A symbolic link is refused even when it points to an earlier run or nowhere.
    (top/'link').symlink_to(run)
    refused(top/'link', run/'result')
    (top/'dangling').symlink_to(top/'missing')
    refused(top/'dangling')
    assert not (top/'missing').exists()

print('output directory checks passed')
