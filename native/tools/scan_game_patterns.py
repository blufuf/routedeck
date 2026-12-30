"""Static check that the byte patterns used by RouteDeckBridge exist in the installed ETS2 executable.

This is what was used to verify ETS2 1.62.4.2 without launching the game. The plugin's scans run on
the in-memory image; these patterns contain no absolute addresses, so an on-disk match is strong
evidence that the in-memory RVA is present too (RVA = file offset - raw + virtual address).

Usage: python native/tools/scan_game_patterns.py ["C:\\Games\\Euro Truck Simulator 2\\bin\\win_x64\\eurotrucks2.exe"]
"""
import re
import struct
import sys

DEFAULT_EXE = r"C:\Games\Euro Truck Simulator 2\bin\win_x64\eurotrucks2.exe"
exe = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_EXE
data = open(exe, "rb").read()
print("exe:", exe, "size:", len(data))

pe = struct.unpack_from("<I", data, 0x3C)[0]
nsec = struct.unpack_from("<H", data, pe + 6)[0]
optsz = struct.unpack_from("<H", data, pe + 20)[0]
sections = []
off = pe + 24 + optsz
for _ in range(nsec):
    name = data[off:off + 8].rstrip(b"\0").decode("latin1")
    vsize, va, rsize, raw = struct.unpack_from("<IIII", data, off + 8)
    sections.append((name, va, vsize, raw, rsize))
    off += 40
print("sections:", [(s[0], hex(s[1])) for s in sections])


def rva_of(file_offset):
    for name, va, vsize, raw, rsize in sections:
        if raw <= file_offset < raw + rsize:
            return va + (file_offset - raw)
    return None


# Same signatures as native/src/dllmain.cpp and native/src/prism/*.cpp / bmem.h callers.
PATTERNS = {
    "gps (dllmain, patch at +10)": "49 8B 96 ?? ?? ?? ?? 48 85 D2 0F 84 ?? ?? ?? ?? 4D 8B 86",
    "dashboard (dllmain, patch at +10)": "4C 8D 3D ?? ?? ?? ?? 48 85 D2 0F 84",
    "custom (dllmain, patch at +0)": "0F 84 ?? ?? ?? ?? 45 84 E4 4D 0F 45 FD",
    "execute_command (prism)": "40 53 48 81 EC 40 ?? ?? ?? 48 8B D9 83 FA FF",
    "memserver_texture_queue (prism, -19)": "48 8D 68 ?? 48 81 EC ?? ?? ?? ?? 48 8B F9 4C",
}
for name, pattern in PATTERNS.items():
    tokens = pattern.split()
    regex = b"".join(b"." if t == "??" else re.escape(bytes([int(t, 16)])) for t in tokens)
    hits = [m.start() for m in re.finditer(regex, data, re.DOTALL)]
    where = [hex(h) + " (rva " + (hex(rva_of(h)) if rva_of(h) is not None else "?") + ")" for h in hits[:5]]
    verdict = f"{len(hits)} match(es)" if hits else "NOT FOUND"
    print(f"{name}: {verdict} {where}")
