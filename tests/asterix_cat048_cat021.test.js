'use strict';

const assert = require('assert');
const AsterixRadarParser = require('../src/parsers/asterix_radar');
const AsterixAdsbParser = require('../src/parsers/asterix_adsb');

function buildCat048Packet(records) {
    const body = Buffer.concat(records);
    const header = Buffer.alloc(3);
    header[0] = 48;
    header.writeUInt16BE(3 + body.length, 1);
    return Buffer.concat([header, body]);
}

function buildCat048Record({ sac = 32, sic = 163, rangeNm = 50, azDeg = 90, squawk = 0o6547, fl = 390, with130 = true, gsKt = 250, hdgDeg = 90, icao = 0x1A03AC, trackNum = null }) {
    const chunks = [];
    // FSPEC byte 1: 010(0x80), 040(0x10), 070(0x08), 090(0x04), 130(0x02 if with130), FX=1(0x01)
    const fspec1 = 0x80 | 0x10 | 0x08 | 0x04 | (with130 ? 0x02 : 0x00) | 0x01;
    // FSPEC byte 2: 220(0x80), 161(0x10 if trackNum), 200(0x04), FX=0
    const fspec2 = (icao !== null ? 0x80 : 0x00) | (trackNum !== null ? 0x10 : 0x00) | 0x04;
    chunks.push(Buffer.from([fspec1, fspec2]));

    // I048/010 (2B)
    chunks.push(Buffer.from([sac, sic]));
    // I048/040 (4B)
    const pos = Buffer.alloc(4);
    pos.writeUInt16BE(Math.round(rangeNm * 256), 0);
    pos.writeUInt16BE(Math.round((azDeg * 65536) / 360) & 0xFFFF, 2);
    chunks.push(pos);
    // I048/070 (2B)
    const sq = Buffer.alloc(2);
    sq.writeUInt16BE(squawk, 0);
    chunks.push(sq);
    // I048/090 (2B)
    const flBuf = Buffer.alloc(2);
    flBuf.writeInt16BE(Math.round(fl * 4), 0);
    chunks.push(flBuf);
    // I048/130 Compound (primary 0x80 = 1 subfield SRL, + 1B SRL)
    if (with130) {
        chunks.push(Buffer.from([0x80, 0x2A]));
    }
    // I048/220 (3B)
    if (icao !== null) {
        chunks.push(Buffer.from([(icao >> 16) & 0xFF, (icao >> 8) & 0xFF, icao & 0xFF]));
    }
    // I048/161 (2B)
    if (trackNum !== null) {
        const trk = Buffer.alloc(2);
        trk.writeUInt16BE(trackNum, 0);
        chunks.push(trk);
    }
    // I048/200 (4B)
    const vel = Buffer.alloc(4);
    vel.writeUInt16BE(Math.round(gsKt / (3600 / 16384)), 0);
    vel.writeUInt16BE(Math.round((hdgDeg * 65536) / 360) & 0xFFFF, 2);
    chunks.push(vel);

    return Buffer.concat(chunks);
}

function buildCat021Packet(records) {
    const body = Buffer.concat(records);
    const header = Buffer.alloc(3);
    header[0] = 21;
    header.writeUInt16BE(3 + body.length, 1);
    return Buffer.concat([header, body]);
}

function buildCat021Record({ sac = 32, sic = 160, lat = -1.1874, lon = 136.1085, use131 = false, icao = 0x8A1234, fl = 310, gsKt = 420, hdgDeg = 115 }) {
    const chunks = [];
    // Edition 0.23/0.26 FSPEC:
    // Byte 1: 010(0x80), 030(0x20), 130(0x10 if !use131), 080(0x08), FX=1(0x01)
    const f1 = 0x80 | 0x20 | (!use131 ? 0x10 : 0x00) | 0x08 | 0x01;
    // Byte 2: 145(0x20), FX=1(0x01)
    const f2 = 0x20 | 0x01;
    // Byte 3: 160(0x40), FX=1(0x01)
    const f3 = 0x40 | 0x01;
    // Byte 4: 131(0x02 if use131), FX=0
    const f4 = use131 ? 0x02 : 0x00;
    chunks.push(Buffer.from([f1, f2, f3, f4]));

    // 010
    chunks.push(Buffer.from([sac, sic]));
    // 030
    chunks.push(Buffer.from([0x10, 0x20, 0x30]));
    // 130
    if (!use131) {
        const pos = Buffer.alloc(6);
        pos.writeIntBE(Math.round((lat * 8388608) / 180), 0, 3);
        pos.writeIntBE(Math.round((lon * 8388608) / 180), 3, 3);
        chunks.push(pos);
    }
    // 080
    chunks.push(Buffer.from([(icao >> 16) & 0xFF, (icao >> 8) & 0xFF, icao & 0xFF]));
    // 145
    const flBuf = Buffer.alloc(2);
    flBuf.writeInt16BE(Math.round(fl * 4), 0);
    chunks.push(flBuf);
    // 160
    const vel = Buffer.alloc(4);
    vel.writeUInt16BE(Math.round(gsKt / (3600 / 16384)), 0);
    vel.writeUInt16BE(Math.round((hdgDeg * 65536) / 360) & 0xFFFF, 2);
    chunks.push(vel);
    // 131
    if (use131) {
        const pos = Buffer.alloc(8);
        pos.writeInt32BE(Math.round((lat * 1073741824) / 180), 0);
        pos.writeInt32BE(Math.round((lon * 1073741824) / 180), 4);
        chunks.push(pos);
    }

    return Buffer.concat(chunks);
}

// 1. CAT048 with I048/130 compound + I048/200 velocity + multiple records
{
    const parser = new AsterixRadarParser({ name: 'Radar Sentani', lat: -2.5721, lon: 140.5148 });
    const pkt = buildCat048Packet([
        buildCat048Record({ icao: 0x1A03AC, gsKt: 250, hdgDeg: 90, with130: true }),
        buildCat048Record({ icao: null, trackNum: 1234, rangeNm: 30, azDeg: 180, gsKt: 310, hdgDeg: 215, with130: false })
    ]);
    const res = parser.parse(pkt);
    assert.strictEqual(res.status, 'Normal');
    assert.strictEqual(res.data.targets_detail.length, 2);
    const t1 = res.data.targets_detail.find(t => t.icao === '1A03AC');
    assert(t1, 'Target 1A03AC must exist');
    assert(Math.abs(t1.speed - 250) <= 1, `Expected speed ~250, got ${t1.speed}`);
    assert(Math.abs(t1.heading - 90) <= 0.5, `Expected heading ~90, got ${t1.heading}`);
    assert.strictEqual(t1.source_type, 'radar');
    const t2 = res.data.targets_detail.find(t => t.id === 'TRK-1234');
    assert(t2, 'Target without ICAO must have stable TRK-1234 ID');
    assert(t2.last_seen > 0);
    console.log('✅ CAT048 FSPEC+130+200+multi-record+syntheticID OK');
}

// 2. CAT021 I021/130, I021/131, invalid coord rejection, and snapshot retention
{
    const parser = new AsterixAdsbParser({ name: 'Biak', sac: 32, sic: 160, lat: -1.1874, lon: 136.1085 });
    const pkt1 = buildCat021Packet([
        buildCat021Record({ lat: -1.25, lon: 136.2, use131: false, icao: 0x8A1234, gsKt: 420, hdgDeg: 115 }),
        buildCat021Record({ lat: 62.314454, lon: 22.556648, use131: false, icao: 0xBAD001 }) // invalid outside Indonesia
    ]);
    const res1 = parser.parse(pkt1);
    assert.strictEqual(res1.data.targets_detail.length, 1, 'Invalid 62/22 coordinate must be rejected');
    assert.strictEqual(res1.data.targets_detail[0].icao, '8A1234');
    assert.strictEqual(res1.data.targets_detail[0].source_type, 'adsb');

    const pkt2 = buildCat021Packet([
        buildCat021Record({ lat: -2.1, lon: 137.5, use131: true, icao: 0x8A5678, gsKt: 380, hdgDeg: 270 })
    ]);
    const res2 = parser.parse(pkt2);
    assert.strictEqual(res2.data.targets_detail.length, 2, 'Previous valid target must be retained in 30s snapshot');
    console.log('✅ CAT021 I021/130+131+validation+retention OK');
}
