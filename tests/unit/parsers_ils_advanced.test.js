import { describe, test, expect } from 'bun:test';

const LlzThales = require('../../src/parsers/ils_llz_thales421');
const GpThales = require('../../src/parsers/ils_gp_thales421');
const LlzMophien = require('../../src/parsers/ils_mophien_llz');
const GpMophien = require('../../src/parsers/ils_mophien_gp');
const DmeMophien = require('../../src/parsers/dme_mophien_tdme');

const HEX_LLZ_MON1 = '118d400c0000008bab6e48000000009a99c442faed6b3a9a99214200000041cdccc442c3642abb000022420000ca42aeb6823e33331f4200006666c54299bb963bcdcc2042401f01dd0000000000009a993940a426';
const HEX_LLZ_MON2 = '118d400c1000008bab6e4800000000cdccc44217b7d1380000224200000041cdccc442c3642abb000022426666ca4238f8823e6666204200003333c5420ad7a33bcdcc2042411f01dd000000000000cdcc0c4032c6';

function thalesFrame({ size, subtype, byte4, flag = 0x40, floats = {}, u16s = {} }) {
    const buf = Buffer.alloc(size, 0);
    buf[0] = 0x11; buf[1] = 0x8D; buf[2] = flag; buf[3] = subtype; buf[4] = byte4;
    for (const [off, val] of Object.entries(floats)) buf.writeFloatLE(val, +off);
    for (const [off, val] of Object.entries(u16s)) buf.writeUInt16LE(val, +off);
    return buf;
}

function llzMeasurementFrame({ subtype, byte4, size = 85, floats = {} }) {
    return thalesFrame({
        size, subtype, byte4,
        floats: {
            15: 99.1, 19: -0.002, 23: 40.5, 27: 8.0,
            31: 99.4, 35: 0.153, 39: 40.7,
            43: 99.1, 47: 0.252, 51: 39.8,
            57: 98.7, 61: 0.0046, 65: 40.2, 79: 2.9,
            ...floats
        }
    });
}

describe('ILS Thales 421 (LLZ & GP)', () => {
    test('LLZ: Executive MON1/MON2 dan mode ACTIVE/PASSIVE', () => {
        const parser = new LlzThales();
        let res = parser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
        expect(res.success).toBe(true);
        expect(res.data.exec_mon1_rf).toBe(98.3);
        expect(res.data.exec_mon1_ddm).toBe(0.09);
        expect(res.data.exec_mon1_sdm).toBe(40.4);
        expect(res.data.exec_mon1_ident).toBe(8);
        expect(res.data.exec_mon1_width_ddm).toBe(-0.26);
        expect(res.data.exec_mon1_freq_dev).toBe(2.9);
        expect(res.data.exec_mon1_stale).toBe(false);
        expect(res.data.stby_mon1_stale).toBe(true);
        expect(res.data.stby_available).toBe(false);

        res = parser.parse(Buffer.from(HEX_LLZ_MON2, 'hex'));
        expect(res.success).toBe(true);
        expect(res.data.exec_mon2_rf).toBe(98.4);
        expect(res.data.exec_mon2_freq_dev).toBe(2.2);

        parser._lastDataTime = Date.now() - 5000;
        const reqs = parser.getPollRequests();
        const labels = reqs.map(r => r.label);
        expect(labels).toContain('LLZ_STBY_MON1');
        expect(labels).toContain('LLZ_STBY_MON2');
        expect(reqs.find(r => r.label === 'LLZ_STBY_MON1').bytes.includes(Buffer.from([0x12, 0x01, 0x0E, 0x00]))).toBe(true);

        res = parser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
        expect(res.data._mode).toBe('PASSIVE');
        expect(parser.getPollRequests().length).toBe(0);
        parser.reset();
        expect(parser.getMode()).toBe('PASSIVE');
    });

    test('LLZ: Standby 0x0E/0x01, layout legacy, mirror MON2, alarm, stale', () => {
        let res = new LlzThales().parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x00 }));
        expect(res.success).toBe(true);
        expect(res.data.stby_mon1_rf).toBe(99.1);
        expect(res.data.stby_mon1_width_ddm).toBe(15.3);
        expect(res.data.stby_mon1_clr_sdm).toBe(39.8);
        expect(res.data.stby_mon1_stale).toBe(false);
        expect(res.data.stby_available).toBe(true);
        expect(res.data.CRS_RF).toBe(99.1);
        expect(res.data.stby_mon2_rf).toBe(99.1);
        expect(res.data.stby_mon2_width_ddm).toBe(15.3);
        expect(res.data.stby_mon2_clr_ddm).toBe(25.2);
        expect(res.data.stby_mon2_stale).toBe(false);

        const p2 = new LlzThales();
        res = p2.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x10 }));
        expect(res.data.stby_mon2_width_ddm).toBe(15.3);
        expect(res.data.stby_mon2_stale).toBe(false);

        const p3 = new LlzThales();
        res = p3.parse(llzMeasurementFrame({ subtype: 0x01, byte4: 0x40 }));
        expect(res.data.stby_mon1_rf).toBe(99.1);
        expect(res.data.stby_mon1_width_ddm).toBe(15.3);
        expect(res.data.exec_mon1_rf).toBeUndefined();

        res = p3.parse(llzMeasurementFrame({ subtype: 0x01, byte4: 0x40, floats: { 15: 98.3, 35: -0.0026, 47: 0.2553 } }));
        expect(res.data.stby_mon1_width_ddm).toBe(15.3);
        expect(res.data.exec_mon1_rf).toBe(98.3);

        res = p3.parse(thalesFrame({
            size: 85, subtype: 0x0C, byte4: 0x00,
            floats: { 15: 97.9, 19: 0.0009, 23: 40.4, 27: 8, 31: 98.4, 35: -0.0026, 39: 40.5, 43: 101.0, 47: 0.2553, 51: 39.8, 57: 98.7, 61: 0.0046, 65: 40.2, 79: 2.9 }
        }));
        expect(res.data.exec_mon1_rf).toBe(97.9);
        expect(res.data.stby_mon1_width_ddm).toBe(15.3);

        const legacy = thalesFrame({
            size: 92, subtype: 0x01, byte4: 0x40,
            floats: { 14: 8, 26: 98.8, 30: 0.004, 34: 40.2, 46: 2.9, 52: 99.1, 56: -0.002, 60: 40.5, 66: 99.4, 70: 0.153, 74: 40.7, 78: 99.1, 82: 0.252, 86: 37.0 }
        });
        res = new LlzThales().parse(legacy);
        expect(res.data.stby_mon1_rf).toBe(99.1);
        expect(res.data.stby_mon1_width_ddm).toBe(15.3);
        expect(res.data.stby_mon1_clr_sdm).toBe(37);

        const alarmParser = new LlzThales();
        alarmParser.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x00 }));
        res = alarmParser.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x00, floats: { 31: 50.0 } }));
        expect(res.status).toBe('Alarm');
        expect(res.alarms.some(a => a.includes('MON1 Stby') && a.includes('Width RF Level'))).toBe(true);

        const staleParser = new LlzThales();
        staleParser.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x00 }));
        staleParser._stbyMon1At = Date.now() - 200000;
        staleParser._stbyMon2At = staleParser._stbyMon1At;
        res = staleParser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
        expect(res.data.stby_mon1_stale).toBe(true);
        expect(res.data.stby_mon1_rf).toBe(99.1);
        expect(res.alarms.some(a => a.startsWith('MON1 Stby'))).toBe(false);
    });

    test('GP: klasifikasi Executive/Standby, mirror MON2, chunk 80 byte, PSU, heartbeat', () => {
        const rfFrame = (rf, ddm) => thalesFrame({
            size: 92, subtype: 0x01, byte4: 0x40,
            floats: { 52: rf, 56: ddm, 60: 73.7, 68: 97.3, 72: 16.0, 76: 73.7, 80: 110.4, 84: 29.8, 88: 79.6 }
        });
        const parser = new GpThales();
        let res = parser.parse(rfFrame(100.5, -0.0008));
        expect(res.data.exec_mon1_rf).toBe(100.5);
        expect(res.data.stby_available).toBe(false);
        res = parser.parse(rfFrame(105.8, -0.124));
        expect(res.data.stby_mon1_csb1_rf).toBe(105.8);
        expect(res.data.stby_mon1_csb1_ddm).toBe(-12.4);
        expect(res.data.exec_mon1_rf).toBe(100.5);
        res = parser.parse(rfFrame(102.5, -0.124));
        expect(res.data.stby_mon1_csb1_rf).toBe(102.5);
        res = parser.parse(rfFrame(102.5, -0.0008));
        expect(res.data.exec_mon1_rf).toBe(100.5);

        const p2 = new GpThales();
        const standbyFull = thalesFrame({
            size: 92, subtype: 0x01, byte4: 0x40,
            floats: { 52: 105.8, 56: -0.124, 60: 79.9, 66: 98.3, 70: 0.192, 74: 80.8, 78: 100.3, 82: 0.3046, 86: 77.5 }
        });
        res = p2.parse(standbyFull.slice(0, 80));
        expect(res.data.stby_mon1_csb1_rf).toBe(105.8);
        expect(res.data.stby_mon1_clr_rf).toBeUndefined();
        expect(res.data.stby_mon2_csb1_rf).toBe(105.8);
        expect(res.data.stby_mon2_width_rf).toBe(98.3);
        expect(res.data.stby_mon2_stale).toBe(false);

        res = p2.parse(standbyFull.slice(80));
        expect(res.data.stby_mon1_clr_rf).toBe(100.3);
        expect(res.data.stby_mon1_clr_ddm).toBe(30.46);
        expect(res.data.stby_mon2_clr_rf).toBe(100.3);
        expect(res.data.stby_mon2_clr_ddm).toBe(30.46);
        expect(res.data.stby_mon2_clr_sdm).toBe(77.5);
        for (const k of [
            'stby_mon2_csb1_rf', 'stby_mon2_csb1_ddm', 'stby_mon2_csb1_sdm',
            'stby_mon2_width_rf', 'stby_mon2_width_ddm', 'stby_mon2_width_sdm',
            'stby_mon2_clr_rf', 'stby_mon2_clr_ddm', 'stby_mon2_clr_sdm'
        ]) {
            expect(res.data[k]).not.toBeUndefined();
            expect(res.data[k]).not.toBeNull();
        }

        const p3 = new GpThales();
        res = p3.parse(thalesFrame({
            size: 80, subtype: 0x0C, byte4: 0x00,
            floats: { 15: 99.4, 19: -0.0077, 23: 73.7, 31: 97.3, 35: 0.16, 39: 73.7, 43: 110.4, 47: 0.298, 51: 79.6, 57: 100.0, 61: 0.01, 65: 79.0, 66: 3.041 },
            u16s: { 69: 8000 }
        }));
        expect(res.data.exec_mon1_rf).toBe(99.4);
        expect(res.data.exec_mon1_angle).toBe(3.041);
        expect(res.data.exec_mon1_freq).toBe(8000);

        res = p3.parse(thalesFrame({
            size: 57, subtype: 0x1A, byte4: 0x20,
            floats: { 15: 5.01, 19: 15.0, 23: -15.0, 27: 24.1, 31: 54.0, 35: 30.5, 39: 33.0, 43: 0.4 }
        }));
        expect(res.data.ps_tx1_v5).toBe(5.01);
        expect(res.data.ps_tx1_stale).toBe(false);
        expect(res.data.RF_POWER).toBe(99.4);
        expect(res.data.exec_mon1_stale).toBe(false);
        expect(res.data.stby_mon1_stale).toBe(true);

        expect(p3.isHeartbeat(Buffer.from([0x13, 0x00, 0xF8, 0x06]))).toBe(true);
        expect(p3.getHeartbeatReply()).toEqual(Buffer.from([0x13, 0x00, 0xF9, 0x06]));
        expect(p3.getMode()).toBe('PASSIVE');
        expect(p3.getLastData().ps_tx1_v5).toBe(5.01);
    });

    test('GP: mode ACTIVE meminta Executive, Standby MON1/MON2, PSU dan 0x0E ter-decode', () => {
        const parser = new GpThales();
        parser._lastDataTime = Date.now() - 5000;
        const reqs = parser.getPollRequests();
        const labels = reqs.map(r => r.label);
        expect(labels).toContain('GP_EXEC_MON1');
        expect(labels).toContain('GP_EXEC_MON2');
        expect(labels).toContain('GP_STBY_MON1');
        expect(labels).toContain('GP_STBY_MON2');
        expect(labels).toContain('GP_STBY_MON2_ALT');
        expect(labels).toContain('GP_PSU_TX1');
        expect(labels).toContain('GP_PSU_TX2');
        expect(reqs.find(r => r.label === 'GP_STBY_MON1').bytes.includes(Buffer.from([0x12, 0x01, 0x0E, 0x00]))).toBe(true);
        expect(reqs.find(r => r.label === 'GP_STBY_MON2').bytes.includes(Buffer.from([0x12, 0x01, 0x0E, 0x10]))).toBe(true);

        const stbyFrame = (byte4) => thalesFrame({
            size: 92, subtype: 0x0E, byte4,
            floats: { 52: 105.8, 56: -0.124, 60: 79.9, 66: 98.3, 70: 0.192, 74: 80.8, 78: 100.3, 82: 0.3046, 86: 77.5 }
        });
        const p2 = new GpThales();
        let res = p2.parse(stbyFrame(0x00));
        expect(res.data._mode).toBe('PASSIVE');
        expect(res.data.stby_mon1_csb1_rf).toBe(105.8);
        expect(res.data.stby_mon1_csb1_ddm).toBe(-12.4);
        expect(res.data.stby_mon1_width_ddm).toBe(19.2);
        expect(res.data.stby_mon1_clr_rf).toBe(100.3);
        expect(res.data.stby_mon2_csb1_rf).toBe(105.8);

        res = p2.parse(stbyFrame(0x10));
        expect(res.data.stby_mon2_width_rf).toBe(98.3);
        expect(res.data.stby_mon2_stale).toBe(false);

        const exec0e = thalesFrame({
            size: 92, subtype: 0x0E, byte4: 0x00,
            floats: { 52: 99.4, 56: -0.0008, 60: 73.7, 68: 97.3, 72: 16.0, 76: 73.7, 80: 110.4, 84: 29.8, 88: 79.6 }
        });
        res = p2.parse(exec0e);
        expect(res.data.exec_mon1_rf).toBe(99.4);
        expect(res.data.exec_mon1_ddm).toBe(-0.08);
        expect(res.data.exec_mon1_stale).toBe(false);

        const lastData = p2.getLastData();
        expect(lastData.exec_mon1_rf).toBe(99.4);
        expect(lastData.stby_mon1_csb1_rf).toBe(105.8);
        expect(lastData.stby_mon2_width_ddm).toBe(19.2);
    });
});

// ── Mophien PMDT (LLZ/GP/DME) ────────────────────────────────────────────────
function crc16_aug_ccitt(buf) {
    let crc = 0x1D0F;
    for (let i = 0; i < buf.length; i++) {
        crc ^= (buf[i] << 8);
        for (let j = 0; j < 8; j++) {
            if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
            else crc = (crc << 1) & 0xFFFF;
        }
    }
    return crc;
}

function buildMophienFrame(plain) {
    // plain[1] = 0 -> mVal = 0 sehingga unmaskPayload mengembalikan data apa adanya.
    const rawBody = Buffer.concat([Buffer.from([0x00]), plain]);
    const head = Buffer.concat([Buffer.from([0x01, 0x02]), rawBody, Buffer.from([0x01, 0x03])]);
    const crc = crc16_aug_ccitt(head);
    const crcBuf = Buffer.alloc(2);
    crcBuf.writeUInt16LE(crc, 0);
    return Buffer.concat([head, crcBuf]);
}

function registerBlock(regId, v1, raw) {
    const b = Buffer.alloc(6);
    b.writeUInt16LE(regId, 0);
    b.writeUInt16LE(v1, 2);
    b.writeUInt16LE(raw, 4);
    return b;
}

function buildMophien86(seq, blocks) {
    const plain = Buffer.alloc(4 + blocks.length * 6);
    plain[2] = 0x86;
    plain[3] = seq;
    blocks.forEach((b, i) => b.copy(plain, 4 + i * 6));
    return buildMophienFrame(plain);
}

describe('ILS/DME Mophien PMDT', () => {
    test('LLZ: decode bulk register, ident, frequency, CRC gagal, split frame', () => {
        const blocks = [
            registerBlock(0x000A, 0x0001, 255),
            registerBlock(0x000B, 0x0001, 4000),
            registerBlock(0x000C, 0x0001, 150),
            registerBlock(0x000E, 0x0001, 800),
            registerBlock(0x0019, 0x0001, 1569),
            registerBlock(0x0014, 0x0001, 2178),
            registerBlock(0x0013, 0x0001, 6),
            registerBlock(0x001E, 0x0001, 0),
            registerBlock(0x002E, 0x0001, 340)
        ];
        const ident = Buffer.alloc(6);
        ident.writeUInt16LE(0x1405, 0);
        ident.write('ISBY', 2, 'ascii');
        blocks.push(ident);
        const frame = buildMophien86(0x01, blocks);

        const parser = new LlzMophien();
        let res = parser.parse(frame);
        expect(res.success).toBe(true);
        expect(res.data.station_ident).toBe('ISBY');
        expect(res.data.cl_ddm).toBe(0.01);
        expect(res.data.cl_sdm).toBe(40);
        expect(res.data.cl_rf_level).toBe(1.5);
        expect(res.data.ds_ddm).toBe(15.69);
        expect(res.data.clr_ddm).toBe(21.78);
        expect(res.data.clr_sdm).toBe(40);
        expect(res.data.clr_channel.mon1.rf_level).toBe(0.06);
        expect(res.data.rf_displacement.mon1.clr).toBeCloseTo(0.004, 6);
        expect(res.data.frequency).toBe('110.30 MHz');
        expect(parser.getDiagnostics().frames).toBe(1);
        expect(parser.getDiagnostics().crcFail).toBe(0);
        expect(res.measurements.length).toBeGreaterThan(0);

        // CRC salah
        const bad = new LlzMophien();
        const corrupted = Buffer.from(frame);
        corrupted[corrupted.length - 1] ^= 0xFF;
        const badRes = bad.parse(corrupted);
        expect(badRes.success).toBe(false);
        expect(bad.getDiagnostics().crcFail).toBe(1);
        expect(bad.getDiagnostics().hasData).toBe(false);

        // frame terpotong di batas chunk TCP: CRC baru lengkap di chunk kedua
        const split = new LlzMophien();
        const cut = frame.length - 1;
        expect(split.parse(frame.subarray(0, cut)).success).toBe(false);
        const splitRes = split.parse(frame.subarray(cut));
        expect(splitRes.success).toBe(true);
        expect(splitRes.data.clr_ddm).toBe(21.78);
        expect(split.getDiagnostics().frames).toBe(1);
        expect(split.getPollRequests().length).toBe(1);
    });

    test('GP: decode DDM/SDM/RF dan default nilai GLIDE_PATH', () => {
        const blocks = [
            registerBlock(0x000A, 0x0001, 0xFDFD), // -515 -> 0.00
            registerBlock(0x0019, 0x0001, 1683),
            registerBlock(0x0014, 0x0001, 4488),
            registerBlock(0x000B, 0x0001, 8000)
        ];
        const parser = new GpMophien({ active_tx: 1 });
        const res = parser.parse(buildMophien86(0x01, blocks));
        expect(res.success).toBe(true);
        expect(res.data.equipment_type).toBe('GLIDE_PATH');
        expect(res.data.active_tx).toBe('TX1');
        expect(res.data.cl_ddm).toBe(0);
        expect(res.data.ds_ddm).toBe(16.83);
        expect(res.data.clr_ddm).toBe(44.88);
        expect(res.data.cl_sdm).toBe(80);
        expect(res.data.clr_channel.mon2.ddm).toBe(44.83);
        expect(res.data._amv_txs_rows.length).toBeGreaterThan(0);
        expect(parser.getDiagnostics().frames).toBe(1);
        parser.setActiveTx(2);
        expect(parser.getPollRequests().length).toBe(1);
        parser.reset();
        expect(parser.parse(Buffer.alloc(0)).success).toBe(true);
    });

    test('T-DME: register 0x86 & tag 0x7E, MON1/MON2', () => {
        const reg86 = buildMophien86(0x01, [
            registerBlock(0x102D, 0x0001, 1308),
            registerBlock(0x1036, 0x0001, 65512) // -24 signed -> 12.03 us
        ]);
        const tagPlain = Buffer.alloc(7);
        tagPlain[2] = 0x7E;
        tagPlain[3] = 0x01;
        tagPlain[4] = 0x22; // VSWR
        tagPlain.writeInt16LE(109, 5);
        const tagVswr = buildMophienFrame(tagPlain);

        const tagPeakPlain = Buffer.alloc(7);
        tagPeakPlain[2] = 0x7E;
        tagPeakPlain[3] = 0x01;
        tagPeakPlain[4] = 0x07; // Peak power
        tagPeakPlain.writeInt16LE(101, 5);
        const tagPeak = buildMophienFrame(tagPeakPlain);

        const tagEffPlain = Buffer.alloc(7);
        tagEffPlain[2] = 0x7E;
        tagEffPlain[3] = 0x01;
        tagEffPlain[4] = 0x28; // Reply efficiency
        tagEffPlain.writeUInt16LE(98, 5);
        const tagEff = buildMophienFrame(tagEffPlain);

        const parser = new DmeMophien({ active_tx: 1 });
        let res = parser.parse(Buffer.concat([reg86, tagVswr, tagPeak, tagEff]));
        expect(res.success).toBe(true);
        expect(res.data.equipment_type).toBe('TDME');
        expect(res.data.active_tx).toBe('TXP1');
        expect(res.data.tx_rate).toBe(911);
        expect(res.data.pulse_spacing).toBe(12.03);
        expect(res.data.peak_power).toBe(101);
        expect(res.data.vswr).toBe(1.09);
        expect(res.data.reply_efficiency).toBe(98);
        expect(res.data.station_ident).toBe('ISBY');
        expect(res.data.dme_channel).toBe('38X');

        // MON2 (seq 0x03) -> tx_rate 909
        const mono2 = buildMophien86(0x03, [registerBlock(0x102D, 0x0003, 1308)]);
        res = parser.parse(mono2);
        expect(res.data.system_params.mon2.tx_rate).toBe(909);
        expect(parser.getPollRequests().length).toBe(1);
        expect(parser.getDiagnostics().frames).toBeGreaterThanOrEqual(5);
    });
});
