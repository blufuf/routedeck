"""Minimal HashFS v2 reader (format after sk-zk/TruckLib.HashFs, GPL-2.0).
Only reads entry/metadata tables and packed .tobj/.dds metadata; no pixel data."""
import os, struct, sys, zlib, glob

MASK = (1 << 64) - 1
K0 = 0xc3a5c85c97cb3127
K1 = 0xb492b66fbe98f273
K2 = 0x9ae16a3b2f90404f
K3 = 0xc949d7c7509e6557
KMUL = 0x9ddfea08eb382d69


def fetch64(s, pos=0):
    return struct.unpack_from("<Q", s, pos)[0]


def fetch32(s, pos=0):
    return struct.unpack_from("<I", s, pos)[0]


def rot(v, n):
    return v if n == 0 else ((v >> n) | (v << (64 - n))) & MASK


def rot1(v, n):
    return ((v >> n) | (v << (64 - n))) & MASK


def shiftmix(v):
    return (v ^ (v >> 47)) & MASK


def hash128to64(u, v):
    a = ((u ^ v) * KMUL) & MASK
    a ^= a >> 47
    b = ((v ^ a) * KMUL) & MASK
    b ^= b >> 47
    b = (b * KMUL) & MASK
    return b


def hashlen0to16(s, l):
    if l > 8:
        a = fetch64(s, 0)
        b = fetch64(s, l - 8)
        return (hash128to64(a, rot1((b + l) & MASK, l)) ^ b) & MASK
    if l >= 4:
        a = fetch32(s, 0)
        return hash128to64((l + (a << 3)) & MASK, fetch32(s, l - 4))
    if l > 0:
        a, b, c = s[0], s[l >> 1], s[l - 1]
        y = (a + (b << 8)) & MASK
        z = (l + (c << 2)) & MASK
        return (shiftmix(((y * K2) & MASK) ^ ((z * K3) & MASK)) * K2) & MASK
    return K2


def hashlen17to32(s, l):
    a = (fetch64(s, 0) * K1) & MASK
    b = fetch64(s, 8)
    c = (fetch64(s, l - 8) * K2) & MASK
    d = (fetch64(s, l - 16) * K0) & MASK
    return hash128to64((rot((a - b) & MASK, 43) + rot(c, 30) + d) & MASK,
                       (a + rot(b ^ K3, 20) - c + l) & MASK)


def hashlen33to64(s, l):
    z = fetch64(s, 24)
    a = (fetch64(s, 0) + ((l + fetch64(s, l - 16)) * K0)) & MASK
    b = rot((a + z) & MASK, 52)
    c = rot(a, 37)
    a = (a + fetch64(s, 8)) & MASK
    c = (c + rot(a, 7)) & MASK
    a = (a + fetch64(s, 16)) & MASK
    vf = (a + z) & MASK
    vs = (b + rot(a, 31) + c) & MASK
    a = (fetch64(s, 16) + fetch64(s, l - 32)) & MASK
    z = fetch64(s, l - 8)
    b = rot((a + z) & MASK, 52)
    c = rot(a, 37)
    a = (a + fetch64(s, l - 24)) & MASK
    c = (c + rot(a, 7)) & MASK
    a = (a + fetch64(s, l - 16)) & MASK
    wf = (a + z) & MASK
    ws = (b + rot(a, 31) + c) & MASK
    r = shiftmix(((vf + ws) * K2 + (wf + vs) * K0) & MASK)
    return (shiftmix((r * K0 + vs) & MASK) * K2) & MASK


def weak(w, x, y, z, a, b):
    a = (a + w) & MASK
    b = rot((b + a + z) & MASK, 21)
    c = a
    a = (a + x) & MASK
    a = (a + y) & MASK
    b = (b + rot(a, 44)) & MASK
    return ((a + z) & MASK, (b + c) & MASK)


def weak_s(s, pos, a, b):
    return weak(fetch64(s, pos), fetch64(s, pos + 8), fetch64(s, pos + 16), fetch64(s, pos + 24), a, b)


def cityhash64(s):
    l = len(s)
    if l <= 16:
        return hashlen0to16(s, l)
    if l <= 32:
        return hashlen17to32(s, l)
    if l <= 64:
        return hashlen33to64(s, l)
    x = fetch64(s, l - 40)
    y = (fetch64(s, l - 16) + fetch64(s, l - 56)) & MASK
    z = hash128to64((fetch64(s, l - 48) + l) & MASK, fetch64(s, l - 24))
    v = weak_s(s, l - 64, l, z)
    w = weak_s(s, l - 32, (y + K1) & MASK, x)
    x = (x * K1 + fetch64(s, 0)) & MASK
    pos = 0
    rem = (l - 1) & ~63
    while True:
        x = (rot((x + y + v[0] + fetch64(s, pos + 8)) & MASK, 37) * K1) & MASK
        y = (rot((y + v[1] + fetch64(s, pos + 48)) & MASK, 42) * K1) & MASK
        x ^= w[1]
        y = (y + v[0] + fetch64(s, pos + 40)) & MASK
        z = (rot((z + w[0]) & MASK, 33) * K1) & MASK
        v = weak_s(s, pos, (v[1] * K1) & MASK, (x + w[0]) & MASK)
        w = weak_s(s, pos + 32, (z + w[1]) & MASK, (y + fetch64(s, pos + 16)) & MASK)
        z, x = x, z
        pos += 64
        rem -= 64
        if rem == 0:
            break
    return hash128to64((hash128to64(v[0], w[0]) + shiftmix(y) * K1 + z) & MASK,
                       (hash128to64(v[1], w[1]) + x) & MASK)


def hash_path(path, salt=0):
    if path.startswith('/'):
        path = path[1:]
    if salt:
        path = str(salt) + path
    return cityhash64(path.encode('utf-8'))


class Archive:
    def __init__(self, path):
        self.path = path
        with open(path, 'rb') as f:
            head = f.read(64)
            magic, version, salt = struct.unpack_from('<IHH', head, 0)
            if magic != 0x23534353 or version != 2:
                raise ValueError('not HashFS v2')
            self.salt = salt
            (self.num_entries, self.entry_len, self.num_meta, self.meta_len,
             self.entry_start, self.meta_start) = struct.unpack_from('<IIIIQQ', head, 12)
            f.seek(self.entry_start)
            self.entries = zlib.decompress(f.read(self.entry_len))
            f.seek(self.meta_start)
            self.meta = zlib.decompress(f.read(self.meta_len))
        self.file = open(path, 'rb')

    def find(self, path):
        h = hash_path(path, self.salt)
        n = self.num_entries
        for i in range(n):
            eh, mi, mc, fl = struct.unpack_from('<QIHH', self.entries, i * 16)
            if eh == h:
                return i, mi, mc, fl
        return None

    def info(self, path):
        found = self.find(path)
        if not found:
            return None
        i, mi, mc, fl = found
        pos = mi * 4
        chunks = []
        for k in range(mc):
            ctype = self.meta[pos + 3 + k * 4]
            chunks.append(ctype)
        pos += mc * 4
        res = {'index': i, 'flags': fl, 'chunks': chunks}
        if chunks and chunks[0] == 1:  # packed image/tobj
            w = struct.unpack_from('<H', self.meta, pos)[0] + 1
            h = struct.unpack_from('<H', self.meta, pos + 2)[0] + 1
            imgflags = struct.unpack_from('<I', self.meta, pos + 4)[0]
            sampleflags = struct.unpack_from('<I', self.meta, pos + 8)[0]
            res.update(width=w, height=h, mipmaps=(imgflags & 0xF) + 1,
                       format=(imgflags >> 4) & 0xFF, cubemap=((imgflags >> 12) & 3) != 0,
                       faces=((imgflags >> 14) & 0x3F) + 1, imgflags=imgflags, sampleflags=sampleflags)
            # PackedTobjDdsMetadata: u16 width-1, u16 height-1, u32 imageFlags, u32 sampleFlags
            pos += 12
        if chunks and chunks[0] in (1, 128, 129):
            vals = self.meta[pos:pos + 16]
            csize = vals[0] | vals[1] << 8 | vals[2] << 16 | ((vals[3] & 0xF) << 24)
            size = vals[4] | vals[5] << 8 | vals[6] << 16 | ((vals[7] & 0xF) << 24)
            unknown, offblock = struct.unpack_from('<II', vals, 8)
            res.update(compressed=bool(vals[3] & 0x10), csize=csize, size=size,
                       offset=offblock * 16, flags1=vals[3] & 0xF0)
        return res


if __name__ == '__main__':
    game = r'C:\Games\Euro Truck Simulator 2'
    paths = sys.argv[1:] or ['/vehicle/truck/share/gps.tobj', '/video/gps.tobj',
                             '/vehicle/truck/share/dashboard.tobj']
    for scs in sorted(glob.glob(os.path.join(game, '*.scs'))):
        try:
            ar = Archive(scs)
        except Exception as e:
            print('skip', os.path.basename(scs), e)
            continue
        for p in paths:
            try:
                info = ar.info(p)
            except Exception as e:
                info = 'error: %s' % e
            if info:
                print(os.path.basename(scs), p, info, flush=True)
        ar.file.close()
