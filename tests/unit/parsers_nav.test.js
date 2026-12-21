import { describe, test, expect } from 'bun:test';

const AsterixRadarParser = require('../../src/parsers/asterix_radar');
const AsterixAdsbParser = require('../../src/parsers/asterix_adsb');
const asterix = require('../../src/parsers/asterix');
const LlzNormac = require('../../src/parsers/ils_llz_normac');
const GpNormac = require('../../src/parsers/ils_gp_normac');
const MmNormac = require('../../src/parsers/ils_mm_normac');
const DvorMaru220 = require('../../src/parsers/dvor_maru_220');
const DmeMaru310320 = require('../../src/parsers/dme_maru_310_320');
const DvorMaruBinary = require('../../src/parsers/dvor_maru_binary');
const DmeMopahBinary = require('../../src/parsers/dme_mopah_binary');

// ── Fixture ASTERIX (sama dengan tests/asterix_cat048_cat021.test.js) ─────────
function buildCat048Packet(records) {
    const body = Buffer.concat(records);
    const header = Buffer.alloc(3);
    header[0] = 48;
    header.writeUInt16BE(3 + body.length, 1);
    return Buffer.concat([header, body]);
}

function buildCat048Record({ sac = 32, sic = 163, rangeNm = 50, azDeg = 90, squawk = 0o6547, fl = 390, with130 = true, gsKt = 250, hdgDeg = 90, icao = 0x1A03AC, trackNum = null }) {
    const chunks = [];
    const fspec1 = 0x80 | 0x10 | 0x08 | 0x04 | (with130 ? 0x02 : 0x00) | 0x01;
    const fspec2 = (icao !== null ? 0x80 : 0x00) | (trackNum !== null ? 0x10 : 0x00) | 0x04;
    chunks.push(Buffer.from([fspec1, fspec2]));
    chunks.push(Buffer.from([sac, sic]));
    const pos = Buffer.alloc(4);
    pos.writeUInt16BE(Math.round(rangeNm * 256), 0);
    pos.writeUInt16BE(Math.round((azDeg * 65536) / 360) & 0xFFFF, 2);
    chunks.push(pos);
    const sq = Buffer.alloc(2);
    sq.writeUInt16BE(squawk, 0);
    chunks.push(sq);
    const flBuf = Buffer.alloc(2);
    flBuf.writeInt16BE(Math.round(fl * 4), 0);
    chunks.push(flBuf);
    if (with130) chunks.push(Buffer.from([0x80, 0x2A]));
    if (icao !== null) chunks.push(Buffer.from([(icao >> 16) & 0xFF, (icao >> 8) & 0xFF, icao & 0xFF]));
    if (trackNum !== null) {
        const trk = Buffer.alloc(2);
        trk.writeUInt16BE(trackNum, 0);
        chunks.push(trk);
    }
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
    const f1 = 0x80 | 0x20 | (!use131 ? 0x10 : 0x00) | 0x08 | 0x01;
    const f2 = 0x20 | 0x01;
    const f3 = 0x40 | 0x01;
    const f4 = use131 ? 0x02 : 0x00;
    chunks.push(Buffer.from([f1, f2, f3, f4]));
    chunks.push(Buffer.from([sac, sic]));
    chunks.push(Buffer.from([0x10, 0x20, 0x30]));
    if (!use131) {
        const pos = Buffer.alloc(6);
        pos.writeIntBE(Math.round((lat * 8388608) / 180), 0, 3);
        pos.writeIntBE(Math.round((lon * 8388608) / 180), 3, 3);
        chunks.push(pos);
    }
    chunks.push(Buffer.from([(icao >> 16) & 0xFF, (icao >> 8) & 0xFF, icao & 0xFF]));
    const flBuf = Buffer.alloc(2);
    flBuf.writeInt16BE(Math.round(fl * 4), 0);
    chunks.push(flBuf);
    const vel = Buffer.alloc(4);
    vel.writeUInt16BE(Math.round(gsKt / (3600 / 16384)), 0);
    vel.writeUInt16BE(Math.round((hdgDeg * 65536) / 360) & 0xFFFF, 2);
    chunks.push(vel);
    if (use131) {
        const pos = Buffer.alloc(8);
        pos.writeInt32BE(Math.round((lat * 1073741824) / 180), 0);
        pos.writeInt32BE(Math.round((lon * 1073741824) / 180), 4);
        chunks.push(pos);
    }
    return Buffer.concat(chunks);
}

describe('ASTERIX radar CAT048 & ADS-B CAT021', () => {
    test('CAT048: compound I048/130, velocity I048/200, multi-record, synthetic ID', () => {
        const parser = new AsterixRadarParser({ name: 'Radar Sentani', lat: -2.5721, lon: 140.5148 });
        const pkt = buildCat048Packet([
            buildCat048Record({ icao: 0x1A03AC, gsKt: 250, hdgDeg: 90, with130: true }),
            buildCat048Record({ icao: null, trackNum: 1234, rangeNm: 30, azDeg: 180, gsKt: 310, hdgDeg: 215, with130: false })
        ]);
        const res = parser.parse(pkt);
        expect(res.status).toBe('Normal');
        expect(res.data.targets_detail.length).toBe(2);
        const t1 = res.data.targets_detail.find(t => t.icao === '1A03AC');
        expect(t1).toBeTruthy();
        expect(Math.abs(t1.speed - 250)).toBeLessThanOrEqual(1);
        expect(Math.abs(t1.heading - 90)).toBeLessThanOrEqual(0.5);
        expect(t1.source_type).toBe('radar');
        const t2 = res.data.targets_detail.find(t => t.id === 'TRK-1234');
        expect(t2).toBeTruthy();
        expect(t2.last_seen).toBeGreaterThan(0);
    });

    test('CAT021: I021/130+131, validasi koordinat Indonesia, retensi 30 detik', () => {
        const parser = new AsterixAdsbParser({ name: 'Biak', sac: 32, sic: 160, lat: -1.1874, lon: 136.1085 });
        const pkt1 = buildCat021Packet([
            buildCat021Record({ lat: -1.25, lon: 136.2, use131: false, icao: 0x8A1234, gsKt: 420, hdgDeg: 115 }),
            buildCat021Record({ lat: 62.314454, lon: 22.556648, use131: false, icao: 0xBAD001 })
        ]);
        const res1 = parser.parse(pkt1);
        expect(res1.data.targets_detail.length).toBe(1);
        expect(res1.data.targets_detail[0].icao).toBe('8A1234');
        expect(res1.data.targets_detail[0].source_type).toBe('adsb');
        expect(Math.abs(res1.data.targets_detail[0].speed - 420)).toBeLessThanOrEqual(1);
        expect(Math.abs(res1.data.targets_detail[0].heading - 115)).toBeLessThanOrEqual(0.5);

        const pkt2 = buildCat021Packet([
            buildCat021Record({ lat: -2.1, lon: 137.5, use131: true, icao: 0x8A5678, gsKt: 380, hdgDeg: 270 })
        ]);
        const res2 = parser.parse(pkt2);
        expect(res2.data.targets_detail.length).toBe(2);
        expect(res2.data.targets_detail.some(t => t.icao === '8A5678')).toBe(true);

        expect(parser.checkTimeout()).toBeNull();
        parser._lastSeen = Date.now() - 10000;
        const disconnected = parser.checkTimeout();
        expect(disconnected).toBeTruthy();
        parser.reset();
        expect(parser._lastSeen).toBeNull();
    });
});

describe('ASTERIX generic parser (asterix.js)', () => {
    test('parseRecord CAT10 dan CAT21', () => {
        const cat10 = Buffer.alloc(20);
        cat10[0] = 10;
        cat10.writeUInt16BE(20, 1);
        cat10[3] = 32;
        cat10[4] = 160;
        cat10.writeUIntBE(128 * 10, 5, 3); // 10 detik
        cat10.writeInt32BE(Math.round(-1.5 * (2 ** 31) / 180), 8);
        cat10.writeInt32BE(Math.round(136.0 * (2 ** 31) / 180), 12);
        cat10.writeUInt16BE(1000, 16);
        cat10.writeUInt16BE(180, 18);

        const rec10 = asterix.parseRecord(cat10);
        expect(rec10.category).toBe(10);
        expect(rec10.categoryName).toBe('Target Report');
        expect(rec10.data.source).toEqual({ sac: 32, sic: 160 });
        expect(rec10.data.time).toBeCloseTo(10, 3);
        expect(rec10.data.position.lat).toBeCloseTo(-1.5, 3);
        expect(rec10.data.position.lon).toBeCloseTo(136.0, 3);
        expect(rec10.data.velocity.groundSpeed).toBeCloseTo(220, 3);
        expect(rec10.data.velocity.trackAngle).toBeCloseTo(0.99, 2);

        const cat21 = Buffer.alloc(30);
        cat21[0] = 21;
        cat21.writeUInt16BE(30, 1);
        cat21[3] = 32;
        cat21[4] = 163;
        cat21.write('ABC123 ', 5, 'ascii');
        cat21.writeInt32BE(Math.round(-2.5 * (2 ** 31) / 180), 13);
        cat21.writeInt32BE(Math.round(140.5 * (2 ** 31) / 180), 17);
        cat21.writeUInt16BE(0, 21); // altitude 0 -> null
        cat21.writeUInt16BE(500, 23);
        cat21[25] = 128;
        cat21.writeInt16BE(-80, 26);

        const rec21 = asterix.parseRecord(cat21);
        expect(rec21.category).toBe(21);
        expect(rec21.categoryName).toBe('ADS-B');
        expect(rec21.data.source).toEqual({ sac: 32, sic: 163 });
        expect(rec21.data.callsign).toBe('ABC123');
        expect(rec21.data.position.lat).toBeCloseTo(-2.5, 3);
        expect(rec21.data.position.lon).toBeCloseTo(140.5, 3);
        expect(rec21.data.position.altitude).toBeNull();
        expect(rec21.data.groundSpeed).toBe(250);
        expect(rec21.data.trackAngle).toBe(180);
        expect(rec21.data.verticalRate).toBe(-500);

        expect(asterix.isValidAsterix(cat10)).toBe(true);
        expect(asterix.isValidAsterix(Buffer.alloc(2))).toBe(false);
        expect(asterix.isValidAsterix(Buffer.from([10, 0, 100]))).toBe(false);
        expect(asterix.parseRecord(Buffer.from([99, 0, 3]))).toBeNull();
    });

    test('helper ICAO, callsign, altitude', () => {
        expect(asterix.extractIcao24(Buffer.from([0x1A, 0x03, 0xAC]), 0)).toBe('1A03AC');
        expect(asterix.extractIcao24(Buffer.alloc(1), 0)).toBeNull();
        expect(asterix.extractCallsign(Buffer.from('AB123 '), 0)).toBe('AB123');
        expect(asterix.extractCallsign(Buffer.alloc(2), 0)).toBeNull();
        expect(asterix.decodeAltitude(0)).toBeNull();
        expect(asterix.decodeAltitude((1 << 13) | 100)).toBe(2500); // Q=1 -> 25ft
        expect(asterix.decodeAltitude(100)).toBe(10000); // Q=0 -> 100ft
        const wrapped = new (require('../../src/parsers/asterix_parser'))({});
        const mini = Buffer.alloc(20);
        mini[0] = 10;
        mini.writeUInt16BE(20, 1);
        mini[3] = 32;
        mini[4] = 160;
        const ok = wrapped.parse(mini);
        expect(ok.success).toBe(true);
        expect(ok.metadata.category).toBe(10);
        const bad = wrapped.parse(Buffer.alloc(0));
        expect(bad.success).toBe(false);
    });
});

describe('ILS Normac (LLZ, GP, MM)', () => {
    test('LLZ 44-byte frame: power, phase, tx status, partial buffer', () => {
        const parser = new LlzNormac({});
        const frame = Buffer.alloc(44);
        Buffer.from([0x7E, 0x7E, 0x7E]).copy(frame, 0);
        frame[4] = 0x01; // TX2 MAIN
        frame.writeUInt16LE(1010, 8);
        frame.writeUInt16LE(50, 10);
        frame.writeUInt16LE(123, 16);
        frame.writeUInt16LE(4567, 20);

        const partial = parser.parse(frame.subarray(0, 20));
        expect(partial.success).toBe(false);
        const res = parser.parse(frame.subarray(20));
        expect(res.success).toBe(true);
        expect(res.data.frame_type).toBe('NORMARC_44');
        expect(res.data.csb_forward_power).toBe(101);
        expect(res.data.csb_reverse_power).toBe(5);
        expect(res.data.csb_i_phase).toBe(12.3);
        expect(res.data.csb_q_phase).toBe(45.67);
        expect(res.data.RF_POWER).toBe(101);
        expect(res.data.tx_main_label).toBe('2 MAIN');
        expect(res.data.tx_stby_label).toBe('1 STBY');
        expect(parser.getPollRequests()[0].bytes.length).toBe(10);
        expect(parser.isHeartbeat(Buffer.alloc(1))).toBe(false);
        expect(parser.getHeartbeatReply().length).toBe(0);
    });

    test('GP 44-byte frame: RF/DDM/SDM/GP angle dan TX status', () => {
        const frame = Buffer.alloc(44);
        Buffer.from([0x7E, 0x7E, 0x7E]).copy(frame, 0);
        frame[4] = 0x80; // TX2 MAIN
        frame.writeUInt16BE(1012, 6);
        frame.writeUInt16BE(422, 8);
        frame.writeUInt16BE(131, 10);
        frame.writeUInt16BE(32, 12);
        frame.writeUInt16BE(806, 14);
        frame.writeUInt16BE(200, 16);

        const res = new GpNormac({}).parse(frame);
        expect(res.success).toBe(true);
        expect(res.data.frame_type).toBe('NORMARC_GP_44');
        expect(res.data.rf_level).toBe(101.2);
        expect(res.data.crs_ddm).toBe(42.2);
        expect(res.data.crs_width_rf).toBe(13.1);
        expect(res.data.clr_ddm).toBe(3.2);
        expect(res.data.crs_sdm).toBe(80.6);
        expect(res.data.gp_angle).toBe(2);
        expect(res.data.tx_main_label).toBe('2 MAIN');
    });

    test('MM 44-byte frame: MON1/MON2 mod depth, keying, RF level', () => {
        const frame = Buffer.alloc(44);
        Buffer.from([0x7E, 0x7E, 0x7E, 0x89, 0x26, 0x00]).copy(frame, 0);
        frame.writeUInt16LE(1234, 8);
        frame.writeUInt16LE(1, 10);
        frame.writeUInt16LE(1500, 15);
        frame.writeUInt16LE(2345, 25);
        frame.writeUInt16LE(0, 27);
        frame.writeUInt16LE(2000, 32);

        const parser = new MmNormac({});
        const res = parser.parse(frame);
        expect(res.success).toBe(true);
        expect(res.data.frame_type).toBe('NORMARC_MM_44');
        expect(res.data.mon1_mod_depth).toBe(123.4);
        expect(res.data.mon1_keying).toBe('On');
        expect(res.data.mon1_rf_level).toBe(1.5);
        expect(res.data.mon2_mod_depth).toBe(234.5);
        expect(res.data.mon2_keying).toBe('Off');
        expect(res.data.mon2_rf_level).toBe(2);
        expect(res.data.tx_main_label).toBe('1 MAIN');
        expect(parser.parse(null)).toBeNull();
    });
});

describe('DVOR/DME Maru & binary parsers', () => {
    function dvorSection(tag, params) {
        const body = Buffer.from(`\x01\x02${tag}${params}\x03`, 'binary');
        return Buffer.concat([body, Buffer.alloc(4, 0)]);
    }

    test('DVOR Maru 220: parse N1/N2/G1/LC, flatten, merge, mode & polling', () => {
        const parser = new DvorMaru220({});
        const n1 = dvorSection('N1', 'S1=1000|S2=-100|S3=900|S4=1185000|S10=300|S11=1000|S12=1020|S13=150|S14=ISBY|S18=900|S20=2|');
        const res1 = parser.parse(n1);
        expect(res1.success).toBe(true);
        expect(res1.data.mon1_carrier_power).toBe(100);
        expect(res1.data.mon1_rf_input).toBe(-10);
        expect(res1.data.mon1_azimuth).toBe(90);
        expect(res1.data.mon1_carrier_freq).toBe(118.5);
        expect(res1.data.mon1_am_30hz).toBe(30);
        expect(res1.data.mon1_ident).toBe('ISBY');
        expect(res1.data.tx_active).toBe(2);
        expect(res1.data._mode).toBe('PASSIVE');

        const g1 = dvorSection('G1', 'V2=990|V3=150|V4=200|V7=12|V15=TX1ID|');
        const lc = dvorSection('LC', 'S1=500|S3=700|B9=OK|B20=Normal|');
        const res2 = parser.parse(Buffer.concat([g1, lc]));
        expect(res2.data.tx1_carrier_power).toBe(99);
        expect(res2.data.tx1_az_offset).toBe(1.2);
        expect(res2.data.tx1_ident).toBe('TX1ID');
        expect(res2.data.lcu_dc_5v).toBe(5);
        expect(res2.data.lcu_dc_7v).toBe(7);
        expect(res2.data.lcu_msg1_comm).toBe('OK');
        expect(res2.data.lcu_battery1).toBe('Normal');
        expect(res2.data.mon1_carrier_power).toBe(100); // merge data lama

        expect(parser.getPollRequests().length).toBe(5);
        expect(parser.getPollRequests().map(r => r.tag)).toEqual(['LC', 'N1', 'N2', 'G1', 'G2']);
        parser._lastDataTime = Date.now() - 40000;
        parser.checkTimeout();
        expect(parser.getMode()).toBe('ACTIVE');
        parser.reset();
        expect(parser.getMode()).toBe('PASSIVE');
        expect(Object.keys(parser.getLastData()).length).toBeGreaterThan(0);
    });

    function makeDmeFrame(unit, payload) {
        const hdr = Buffer.from([0x01, 0x02, unit, 0x00, 0x00, 0x00, 0x00, 0x7A]);
        return Buffer.concat([
            Buffer.from([0x01]),
            Buffer.from(hdr.toString('hex').toUpperCase(), 'ascii'),
            Buffer.from([0x02]),
            Buffer.from(payload.toString('hex').toUpperCase(), 'ascii'),
            Buffer.from([0x03])
        ]);
    }

    test('DME Maru 310/320: decode 0x7A, unit TXP1/TXP2, partial frame, polling', () => {
        const p1 = Buffer.alloc(0x7A);
        p1.writeUInt16BE(1234, 0x00); // sys delay 12.34
        p1.writeUInt16BE(95, 0x10);   // reply eff
        p1.writeUInt16BE(50, 0x12);   // pair rate
        p1.writeUInt16BE(1234, 0x16); // fwd power 123.4
        p1.writeUInt16BE(2345, 0x20); // mon2 sys delay 23.45
        p1.writeUInt16BE(96, 0x30);
        p1.writeUInt16BE(60, 0x32);
        p1.writeUInt16BE(1000, 0x36);
        p1.write('ISB', 0x5E, 'ascii');
        p1[0x5B] = 0x20;
        p1[0x67] = 0x01;

        const parser = new DmeMaru310320({});
        const frame1 = makeDmeFrame(2, p1);
        const firstHalf = parser.parse(frame1.subarray(0, 20));
        expect(firstHalf.success).toBe(false);
        expect(firstHalf.status).toBe('Waiting');
        const res = parser.parse(frame1.subarray(20));
        expect(res.success).toBe(true);
        expect(res.data.txp1_m1_sys_delay).toBe(12.34);
        expect(res.data.txp1_m1_reply_eff).toBe(95);
        expect(res.data.txp1_m1_pair_rate).toBe(50);
        expect(res.data.txp1_m1_fwd_power).toBe(123.4);
        expect(res.data.txp1_m2_sys_delay).toBe(23.45);
        expect(res.data.txp1_active).toBe(true);
        expect(res.data.txp_active).toBe('TXP1');
        expect(res.data.ident).toBe('ISB');
        expect(res.data._mode).toBe('PASSIVE');

        const p2 = Buffer.alloc(0x7A);
        p2.writeUInt16BE(3456, 0x00);
        p2.writeUInt16BE(98, 0x10);
        p2.write('ISB', 0x5E, 'ascii');
        p2[0x5B] = 0x00;
        p2[0x67] = 0x02;
        const res2 = parser.parse(makeDmeFrame(3, p2));
        expect(res2.success).toBe(true);
        expect(res2.data.txp2_m1_sys_delay).toBe(34.56);
        expect(res2.data.txp2_m1_reply_eff).toBe(98);
        expect(res2.data.txp2_active).toBe(true);
        expect(res2.data.txp1_m1_sys_delay).toBe(12.34); // unit 2 tetap tersimpan

        // unit 2 ditandai inactive -> TXP2 menjadi aktif
        const p1inactive = Buffer.from(p1);
        p1inactive[0x5B] = 0x20;
        p1inactive[0x67] = 0x02; // unitNum 2 != activeTxp 1
        parser.parse(makeDmeFrame(2, p1inactive));
        expect(parser.parse(makeDmeFrame(3, p2)).data.txp_active).toBe('TXP2');

        expect(parser.getPollRequests().length).toBe(9);
        parser._lastDataTime = Date.now() - 40000;
        parser.checkTimeout();
        expect(parser.getMode()).toBe('ACTIVE');
    });

    function binaryPacket(cmdId, rawVal) {
        const b = Buffer.alloc(12);
        b[0] = 0x01;
        b[1] = 0x02;
        b[2] = cmdId;
        b.writeUInt16BE(rawVal, 7);
        b[9] = 0x03;
        b[10] = 0xAA;
        b[11] = 0xBB;
        return b;
    }

    test('DVOR & DME Mopah binary skeleton: parse packet, update cache, waiting', () => {
        for (const [Cls, extraKey, extraVal] of [
            [DvorMaruBinary, 'tx_active', 'TX1'],
            [DmeMopahBinary, 'power_watts', '1024']
        ]) {
            const partialParser = new Cls({});
            const wait = partialParser.parse(binaryPacket(0x0A, 258).subarray(0, 6));
            expect(wait.success).toBe(false);
            expect(wait.status).toBe('Waiting');

            const parser = new Cls({});

            const res = parser.parse(binaryPacket(0x0A, 258));
            expect(res.success).toBe(true);
            expect(res.status).toBe('Normal');
            expect(res.data[extraKey]).toBe(extraVal);
            expect(res.data._amv_txs_rows).toContainEqual(['Sensor Cmd 0A', '258']);

            const res2 = parser.parse(binaryPacket(0x0A, 300));
            expect(res2.data._amv_txs_rows.find(r => r[0] === 'Sensor Cmd 0A')[1]).toBe('300');

            const res3 = parser.parse(binaryPacket(0x0B, 7));
            expect(res3.data._amv_txs_rows.some(r => r[0] === 'Sensor Cmd 0B' && r[1] === '7')).toBe(true);

            expect(parser.getMode()).toBe('PASSIVE');
            parser.reset();
            expect(parser.getMode()).toBe('PASSIVE');
            expect(Cls.POLL_REQUESTS).toEqual([]);
        }
    });
});
