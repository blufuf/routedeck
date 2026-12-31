import os, struct, sys, zlib, time

GAME = r"C:\Games\Euro Truck Simulator 2"
ARCHIVES = ["base_vehicle.scs", "base_share.scs", "base.scs", "def.scs"]


def iter_entries(path):
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        head = f.read(64)
        if head[:4] != b"SCS#":
            raise ValueError("not an SCS archive: " + path)
        version = struct.unpack_from("<I", head, 4)[0]
        method = head[8:12]
        count, a, b, c = struct.unpack_from("<IIII", head, 0x0C)
        data_off, toc_off = struct.unpack_from("<QQ", head, 0x1C)
        f.seek(toc_off)
        comp = f.read(c)
        toc = zlib.decompress(comp)
        # Some archives append extra lookup data after the fixed 20-byte
        # entries; only the first count*20 bytes are entries.
        assert len(toc) >= count * 20, (len(toc), count)
        for i in range(count):
            off = i * 20
            v0, v1, usize, v3, v4 = struct.unpack_from("<IIIII", toc, off)
            flags = v1 >> 24
            csize = v1 & 0xFFFFFF
            foff = v4 << 4
            f.seek(foff)
            raw = f.read(csize)
            yield i, foff, flags, csize, usize, raw


def decode(flags, raw):
    if flags & 0x10:
        return zlib.decompress(raw)
    return raw[:usize]


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "tobj"
    for name in ARCHIVES:
        path = os.path.join(GAME, name)
        if not os.path.exists(path):
            continue
        t0 = time.time()
        printed = 0
        total = 0
        for i, foff, flags, csize, usize, raw in iter_entries(path):
            total += 1
            if mode == "tobj":
                if usize > 2048:
                    continue
                try:
                    data = decode(flags, raw)
                except Exception:
                    continue
                low = data.lower()
                if b"gps" in low and (b".tobj" in low or b".dds" in low or b"/vehicle/" in low):
                    printable = "".join(chr(b) if 32 <= b < 127 else "." for b in data[-160:])
                    print(name, "idx", i, "off", hex(foff), "flags", hex(flags), "size", usize, "->", printable, flush=True)
                    printed += 1
            elif mode == "dds_dims":
                if usize < 128 or usize > 4_000_000:
                    continue
                if flags & 0x10:
                    # only decompress if uncompressed size looks like a 64x2048 or 2048x64 texture
                    if not (usize in (131200, 132160, 132224) or 120000 <= usize <= 140000):
                        continue
                try:
                    data = decode(flags, raw)
                except Exception:
                    continue
                if data[:4] == b"DDS ":
                    h = struct.unpack_from("<II", data, 12)
                    if (h[0] == 64 and h[1] == 2048) or (h[0] == 2048 and h[1] == 64):
                        print(name, "idx", i, "off", hex(foff), "flags", hex(flags), "usize", usize, "dims", h, flush=True)
                        printed += 1
        print("==", name, "entries", total, "hits", printed, "in", round(time.time() - t0, 1), "s", flush=True)


if __name__ == "__main__":
    main()
