"""Test the actual offline verifier against missing, changed, extra and linked files."""
from pathlib import Path
import hashlib
import shutil
import subprocess
import sys
import tempfile

with tempfile.TemporaryDirectory(prefix='pairfi-aws-checksums-') as directory:
    root = Path(directory)
    shutil.copyfile(Path(__file__).with_name('verify-checksums.py'), root / 'verify-checksums.py')
    (root / 'server.mjs').write_text('export const fixture = true;\n')
    manifest = '\n'.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}'
                         for p in sorted(root.iterdir())) + '\n'
    (root / 'SHA256SUMS').write_text(manifest)
    def check(expected):
        result = subprocess.run([sys.executable, str(root / 'verify-checksums.py')], capture_output=True)
        assert result.returncode == expected, result.stdout + result.stderr
    check(0)
    (root / 'nested').mkdir()
    (root / 'nested/SHA256SUMS').write_text('unexpected')
    check(1)
    (root / 'nested/SHA256SUMS').unlink()
    original = (root / 'server.mjs').read_text()
    (root / 'server.mjs').write_text('tampered')
    check(1)
    (root / 'server.mjs').unlink()
    check(1)
    (root / 'server.mjs').write_text(original)
    (root / 'link').symlink_to(root / 'server.mjs')
    check(1)
    (root / 'link').unlink()
    check(0)
print('PASS artifact verifier rejects modified, missing, extra nested manifest and symlink files')
