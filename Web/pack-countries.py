"""Build Countries.bin from Natural Earth's public domain 1:50m Admin 0 countries.
Source: https://naturalearth.s3.amazonaws.com/50m_cultural/ne_50m_admin_0_countries.zip
Run with Python 3 and the path to the local ZIP. The desktop app never loads the ZIP.
"""
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
from struct import pack, unpack_from
import sys
from zipfile import ZipFile

SOURCE_HASH = '5fed433373581fa648920435f937d95f2d3c0200e067409c6478dcdf1b853139'
BASE = 'ne_50m_admin_0_countries'


def read_codes(table):
    count, start, size = unpack_from('<IHH', table, 4)
    fields = {}
    offset = 1
    for pos in range(32, start - 1, 32):
        name = table[pos:pos+11].split(b'\0')[0].decode('ascii')
        length = table[pos+16]
        fields[name] = slice(offset, offset + length)
        offset += length
    for i in range(count):
        record = table[start+i*size:start+(i+1)*size]
        for field in ('ISO_A2_EH', 'ISO_A2', 'WB_A2'):
            code = record[fields[field]].decode('ascii').strip(' \0').lower()
            if len(code) == 2 and code.isalpha():
                yield code
                break
        else:
            # Use separate keys for features with no ISO mapping. Never infer a relay.
            yield 'xk' if record[fields['ADM0_A3']] == b'KOS' else None


def main(source):
    if sha256(source.read_bytes()).hexdigest() != SOURCE_HASH:
        raise ValueError('Unexpected geographic source version')
    with ZipFile(source) as archive:
        shapes = archive.read(BASE + '.shp')
        table = archive.read(BASE + '.dbf')
        print('Natural Earth', archive.read(BASE + '.VERSION.txt').decode().strip())
    data = defaultdict(list)
    pos = 100
    for country in read_codes(table):
        _, length = unpack_from('>II', shapes, pos)
        pos += 8
        end = pos + length * 2
        if country:
            assert unpack_from('<i', shapes, pos)[0] == 5
            parts, points = unpack_from('<II', shapes, pos+36)
            starts = unpack_from('<' + str(parts) + 'I', shapes, pos+44) + (points,)
            for first, last in zip(starts, starts[1:]):
                ring = []
                for i in range(first, last):
                    lon, lat = unpack_from('<dd', shapes, pos+44 + parts*4 + i*16)
                    pair = round((lon+180)*65535/360), round((lat+90)*65535/180)
                    if not ring or pair != ring[-1]:
                        ring.append(pair)
                if ring and ring[0] == ring[-1]:
                    ring.pop()
                if len(ring) > 2:
                    data[country].append(ring)
        pos = end
    if pos != len(shapes) or len(data) < 225:
        raise ValueError('Incomplete shapes')
    out = bytearray(b'NE50')
    for code in sorted(data):
        out += pack('<2sH', code.encode('ascii'), len(data[code]))
        for ring in data[code]:
            out += pack('<H', len(ring))
            for point in ring:
                out += pack('<HH', *point)
    Path(__file__).with_name('Countries.bin').write_bytes(out)
    print(len(data), 'regions,', len(out), 'bytes')
    print('Missing codes:', set('al ar au at be br bg ca cl co hr cz dk ee fi fr de gr hk hu id ie il it jp my mx nl nz ng no pe ph pl pt ro rs sg sk si za es se ch th tr gb ua us'.split()) - data.keys())


if __name__ == '__main__':
    main(Path(sys.argv[1]))
