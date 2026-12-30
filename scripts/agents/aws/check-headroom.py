#!/usr/bin/python3
"""No network traffic. Both processes retain headroom for PostgreSQL and the OS."""
from pathlib import Path
import sys

try:
    mem = dict(line.split(':', 1) for line in Path('/proc/meminfo').read_text().splitlines())
    pressure = {line.split()[0]: dict(item.split('=') for item in line.split()[1:])
                for line in Path('/proc/pressure/memory').read_text().splitlines()}
    available = int(mem['MemAvailable'].split()[0])
    safe = available >= 768 * 1024 and float(pressure['some']['avg60']) < 1 and float(pressure['full']['avg60']) < 0.5
    print(f'Headroom {available // 1024} MiB; requires >=768 MiB and PSI some<1%, full<0.5%: {"PASS" if safe else "FAIL"}')
    sys.exit(0 if safe else 1)
except (OSError, KeyError, ValueError):
    print('FAIL headroom could not be verified.', file=sys.stderr)
    sys.exit(1)
