"""List the presets in a SoundFont 2 file (from its phdr chunk). Usage: sf2_presets.py file.sf2"""
import struct
import sys


def presets(path):
    with open(path, 'rb') as f:
        data = f.read()
    assert data[:4] == b'RIFF' and data[8:12] == b'sfbk', 'not a SoundFont 2 file'
    pos = 12
    while pos < len(data):
        cid, size = data[pos:pos + 4], struct.unpack('<I', data[pos + 4:pos + 8])[0]
        if cid == b'LIST' and data[pos + 8:pos + 12] == b'pdta':
            sub = pos + 12
            end = pos + 8 + size
            while sub < end:
                sid, ssize = data[sub:sub + 4], struct.unpack('<I', data[sub + 4:sub + 8])[0]
                if sid == b'phdr':
                    out = []
                    for i in range(ssize // 38 - 1):  # last record is the terminal 'EOP'
                        rec = data[sub + 8 + i * 38: sub + 8 + (i + 1) * 38]
                        name = rec[:20].split(b'\0')[0].decode('latin-1')
                        prog, bank = struct.unpack('<HH', rec[20:24])
                        out.append((bank, prog, name))
                    return sorted(out)
                sub += 8 + ssize + (ssize & 1)
        pos += 8 + size + (size & 1)
    return []


if __name__ == '__main__':
    for bank, prog, name in presets(sys.argv[1]):
        print(f'{bank:3}-{prog:<3} {name}')
