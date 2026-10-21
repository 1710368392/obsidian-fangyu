"""极简 PNG 裁剪：解码 → 裁 → 重编码（RGB8 / RGBA8）"""
import sys, zlib, struct

def decode(path):
    d = open(path, "rb").read()
    pos, w, h, ct, idat = 8, 0, 0, 0, b""
    while pos < len(d):
        ln = struct.unpack(">I", d[pos:pos+4])[0]
        tag = d[pos+4:pos+8]
        data = d[pos+8:pos+8+ln]
        if tag == b"IHDR":
            w, h = struct.unpack(">II", data[:8]); bd, ct = data[8], data[9]
        elif tag == b"IDAT":
            idat += data
        pos += 12 + ln
    raw = zlib.decompress(idat)
    ch = {0: 1, 2: 3, 4: 2, 6: 4}[ct]
    stride = w * ch
    out = bytearray(w * h * ch)
    prev = bytearray(stride)
    p = 0
    for y in range(h):
        f = raw[p]; p += 1
        line = bytearray(raw[p:p+stride]); p += stride
        if f == 1:
            for i in range(ch, stride): line[i] = (line[i] + line[i-ch]) & 255
        elif f == 2:
            for i in range(stride): line[i] = (line[i] + prev[i]) & 255
        elif f == 3:
            for i in range(stride):
                a = line[i-ch] if i >= ch else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif f == 4:
            for i in range(stride):
                a = line[i-ch] if i >= ch else 0
                b = prev[i]; c = prev[i-ch] if i >= ch else 0
                pp = a + b - c
                pa, pb, pc = abs(pp-a), abs(pp-b), abs(pp-c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 255
        out[y*stride:(y+1)*stride] = line
        prev = line
    return w, h, ch, out

def encode(path, w, h, ch, buf):
    ct = 2 if ch == 3 else 6
    raw = b"".join(b"\x00" + bytes(buf[y*w*ch:(y+1)*w*ch]) for y in range(h))
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag+data) & 0xFFFFFFFF)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, ct, 0, 0, 0)) \
          + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    open(path, "wb").write(png)

src, dst, x0, y0, cw, chh = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:7])
w, h, ch, buf = decode(src)
print("src", w, h, "ch", ch)
x0 = max(0, min(x0, w)); y0 = max(0, min(y0, h))
cw = min(cw, w - x0); chh = min(chh, h - y0)
out = bytearray()
for y in range(y0, y0 + chh):
    out += buf[(y*w + x0)*ch:(y*w + x0 + cw)*ch]
encode(dst, cw, chh, ch, out)
print("crop", cw, chh, "→", dst)
