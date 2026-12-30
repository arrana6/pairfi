#!/usr/bin/python3
"""Verify the complete artifact inventory before using any runtime scripts."""
from pathlib import Path
import hashlib
import sys

root = Path(__file__).resolve().parent
try:
    expected = {}
    for line in (root / 'SHA256SUMS').read_text().splitlines():
        digest, name = line.split('  ', 1)
        p = Path(name)
        if len(digest) != 64 or p.is_absolute() or '..' in p.parts or name in expected:
            raise ValueError('Invalid manifest')
        expected[name] = digest
    actual = {str(p.relative_to(root)) for p in root.rglob('*') if p.is_file() and p != root / 'SHA256SUMS'}
    if any(p.is_symlink() for p in root.rglob('*')) or actual != set(expected):
        raise ValueError('Unexpected or missing artifacts')
    for name, digest in expected.items():
        if hashlib.sha256((root / name).read_bytes()).hexdigest() != digest:
            raise ValueError('Checksum mismatch')
    print(f'PASS complete artifact checksum manifest ({len(expected)} files)')
except (OSError, ValueError):
    print('FAIL artifact checksums/inventory', file=sys.stderr)
    sys.exit(1)
