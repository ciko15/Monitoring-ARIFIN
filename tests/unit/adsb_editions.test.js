import { describe, test, expect } from 'bun:test';

const AsterixAdsbParser = require('../../src/parsers/asterix_adsb');
const {
    decodeCat021,
    normalizeCat021Edition,
    CAT021_ITEMS_ED023,
    CAT021_ITEMS_ED026,
    CAT021_ITEMS_ED21,
} = AsterixAdsbParser._internal;

function encode130(lat, lon) {
    const b = Buffer.alloc(6);
    let latRaw = Math.round(lat * 8388608 / 180);
    let lonRaw = Math.round(lon * 8388608 / 180);
    if (latRaw < 0) latRaw += 0x1000000;
    if (lonRaw < 0) lonRaw += 0x1000000;
    b.writeUIntBE(latRaw & 0xFFFFFF, 0, 3);
    b.writeUIntBE(lonRaw & 0xFFFFFF, 3, 3);
    return b;
}

function encode131HiRes(lat, lon) {
    const b = Buffer.alloc(8);
    b.writeInt32BE(Math.round(lat * 1073741824 / 180), 0);
    b.writeInt32BE(Math.round(lon * 1073741824 / 180), 4);
    return b;
}

function buildBlock(records) {
    const body = Buffer.concat(records);
    const header = Buffer.alloc(3);
    header[0] = 21;
    header.writeUInt16BE(3 + body.length, 1);
    return Buffer.concat([header, body]);
}

function buildLegacyBlock({ sac = 32, sic = 163, lat = -2.57, lon = 140.51, icao = 0x8A1111 } = {}) {
    // UAP 0.23/0.26: 010,040,030,130,080 (FSPEC 1 byte, FX=0)
    const fspec = 0x80 | 0x40 | 0x20 | 0x10 | 0x08;
    const data = Buffer.concat([
        Buffer.from([sac, sic]),                 // 010
        Buffer.from([0x00, 0x00]),               // 040 fixed 2 bytes
        Buffer.from([0x10, 0x20, 0x30]),         // 030 time of day
        encode130(lat, lon),                     // 130 posisi 6 byte
        Buffer.from([(icao >> 16) & 0xFF, (icao >> 8) & 0xFF, icao & 0xFF]) // 080
    ]);
    return buildBlock([Buffer.concat([Buffer.from([fspec]), data])]);
}

function buildEd026AmplitudeBlock({ sac = 32, sic = 163, lat = -2.57, lon = 140.51, icao = 0x8A2222, amplitude = 48 } = {}) {
    // UAP 0.26: 131 berada di row 4 bit ke-7 (0x02) dan berukuran 1 byte (Signal Amplitude)
    const fspec = Buffer.from([
        0x80 | 0x40 | 0x20 | 0x10 | 0x08 | 0x01, // row1 + FX
        0x01,                                     // row2 kosong + FX
        0x01,                                     // row3 kosong + FX
        0x02                                      // row4: 131, FX=0
    ]);
    const data = Buffer.concat([
        Buffer.from([sac, sic]),                 // 010
        Buffer.from([0x00, 0x00]),               // 040 fixed 2 bytes
        Buffer.from([0x10, 0x20, 0x30]),         // 030
        encode130(lat, lon),                     // 130
        Buffer.from([(icao >> 16) & 0xFF, (icao >> 8) & 0xFF, icao & 0xFF]), // 080
        Buffer.from([amplitude])                 // 131 signal amplitude 1 byte
    ]);
    return buildBlock([Buffer.concat([fspec, data])]);
}

function buildEd21HiResBlock({ sac = 32, sic = 157, latHi = -7.38013, lonHi = 112.799699, icao = 0x8A3333 } = {}) {
    // UAP 2.1: row1 010,040,130,131; row2 080 (131 = posisi high-res 8 byte)
    const fspec = Buffer.from([
        0x80 | 0x40 | 0x04 | 0x02 | 0x01, // row1 + FX
        0x10                              // row2: 080, FX=0
    ]);
    const data = Buffer.concat([
        Buffer.from([sac, sic]),                 // 010
        Buffer.from([0x00]),                     // 040 extended 1 byte (FX=0)
        encode130(-7.0, 112.0),                  // 130 posisi standar
        encode131HiRes(latHi, lonHi),             // 131 posisi high-res
        Buffer.from([(icao >> 16) & 0xFF, (icao >> 8) & 0xFF, icao & 0xFF]) // 080
    ]);
    return buildBlock([Buffer.concat([fspec, data])]);
}

describe('CAT021 edition selection (0.23 / 0.26 / 2.1 / auto)', () => {
    test('UAP map tiap edisi memiliki 131 yang sesuai', () => {
        expect(CAT021_ITEMS_ED023[3][6]).toBeNull();
        expect(CAT021_ITEMS_ED026[3][6]).toBe('131');
        expect(CAT021_ITEMS_ED21[0][6]).toBe('131');
        expect(normalizeCat021Edition('0.23')).toBe('0.23');
        expect(normalizeCat021Edition('ed026')).toBe('0.26');
        expect(normalizeCat021Edition('ed21')).toBe('2.1');
        expect(normalizeCat021Edition('tidak-dikenal')).toBe('auto');
    });

    test('decodeCat021 eksplisit 0.23 vs 0.26 menandai versi yang benar', () => {
        const block = buildLegacyBlock();
        const dec023 = decodeCat021(block, -2.5721, 140.5148, '0.23');
        const dec026 = decodeCat021(block, -2.5721, 140.5148, '0.26');
        expect(dec023.edition).toBe('ed023');
        expect(dec023.editionVersion).toBe('0.23');
        expect(dec023.targets.length).toBe(1);
        expect(dec023.targets[0].lat).toBeCloseTo(-2.57, 3);
        expect(dec026.edition).toBe('ed026');
        expect(dec026.editionVersion).toBe('0.26');
        expect(dec026.targets.length).toBe(1);
        expect(dec026.targets[0].lon).toBeCloseTo(140.51, 3);
    });

    test('Edisi 0.26 membaca I021/131 1 byte sebagai signal_amplitude, bukan posisi', () => {
        const block = buildEd026AmplitudeBlock({ amplitude: 48 });
        const dec = decodeCat021(block, -2.5721, 140.5148, '0.26');
        expect(dec.edition).toBe('ed026');
        expect(dec.editionVersion).toBe('0.26');
        expect(dec.unknownItems.length).toBe(0);
        expect(dec.records).toBe(1);
        expect(dec.consumedLength).toBe(block.length);
        expect(dec.targets.length).toBe(1);
        expect(dec.targets[0].lat).toBeCloseTo(-2.57, 3);
        expect(dec.targets[0].signal_amplitude).toBe(48);
    });

    test('Edisi 2.1 membaca I021/131 8 byte sebagai posisi high-res', () => {
        const block = buildEd21HiResBlock();
        const dec = decodeCat021(block, -7.3798, 112.7874, '2.1');
        expect(dec.edition).toBe('ed21');
        expect(dec.editionVersion).toBe('2.1');
        expect(dec.unknownItems.length).toBe(0);
        expect(dec.records).toBe(1);
        expect(dec.consumedLength).toBe(block.length);
        expect(dec.targets.length).toBe(1);
        expect(dec.targets[0].lat).toBeCloseTo(-7.38013, 5);
        expect(dec.targets[0].lon).toBeCloseTo(112.799699, 5);
    });

    test('Parser memilih edisi dari opsi cat021_edition dan meneruskannya ke data output', () => {
        const block = buildEd026AmplitudeBlock({ amplitude: 20 });
        const parser = new AsterixAdsbParser({
            name: 'Sentani',
            sac: 32,
            sic: 163,
            lat: -2.5721,
            lon: 140.5148,
            cat021_edition: '0.26'
        });
        expect(parser._cat021Edition).toBe('0.26');

        const res = parser.parse(block);
        expect(res.success).toBe(true);
        expect(res.data.cat021_edition).toBe('ed026');
        expect(res.data.cat021_edition_version).toBe('0.26');
        expect(res.data.cat021_edition_mode).toBe('0.26');
        expect(res.data.targets_detail.length).toBe(1);
        expect(res.data.targets_detail[0].signal_amplitude).toBe(20);
    });

    test('Parser bisa memilih edisi lewat parser_config (extra_config) dan alias ed21', () => {
        const block = buildEd21HiResBlock();
        const parser = new AsterixAdsbParser({
            name: 'Surabaya',
            lat: -7.3798,
            lon: 112.7874,
            parser_config: { cat021_edition: 'ed21' }
        });
        expect(parser._cat021Edition).toBe('2.1');
        const res = parser.parse(block);
        expect(res.data.cat021_edition).toBe('ed21');
        expect(res.data.cat021_edition_version).toBe('2.1');
        expect(res.data.cat021_edition_mode).toBe('2.1');
        expect(res.data.targets_detail[0].lat).toBeCloseTo(-7.38013, 5);
    });

    test('Mode auto tetap mengenali data legacy maupun 2.1', () => {
        const legacy = buildLegacyBlock();
        const modern = buildEd21HiResBlock();
        const p = new AsterixAdsbParser({ name: 'Sentani', sac: 32, sic: 163, lat: -2.5721, lon: 140.5148 });
        expect(p._cat021Edition).toBe('auto');
        const rLegacy = p.parse(legacy);
        expect(rLegacy.data.cat021_edition).toBe('ed026');
        const p2 = new AsterixAdsbParser({ name: 'Surabaya', lat: -7.3798, lon: 112.7874 });
        const rModern = p2.parse(modern);
        expect(rModern.data.cat021_edition).toBe('ed21');
    });
});
