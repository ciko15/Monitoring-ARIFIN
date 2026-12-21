import { describe, test, expect, afterEach } from 'bun:test';

const AsterixAdsbParser = require('../../src/parsers/asterix_adsb');
const { decodeCat021, parseCat021Record, classifyTargetPosition, resolveAdsbStation, decode6BitString, CAT021_ITEMS_ED21 } = AsterixAdsbParser._internal;
const { isAdsbSource, normalizeAdsbSourceConfig } = require('../../src/utils/adsb_source_fix');

// ── Builder CAT021 Edisi 2.1 (standar, dipakai feed ADS-B Surabaya/WARR) ──────
const ED21_ORDER = CAT021_ITEMS_ED21.flat();

function encode6BitCallsign(text) {
    const chars = String(text || '').toUpperCase().padEnd(8, ' ').slice(0, 8);
    const out = Buffer.alloc(6);
    let bitPos = 0;
    for (const ch of chars) {
        let code = 32;
        if (ch >= 'A' && ch <= 'Z') code = ch.charCodeAt(0) - 64;
        else if (ch >= '0' && ch <= '9') code = ch.charCodeAt(0);
        for (let b = 5; b >= 0; b--) {
            if (code & (1 << b)) out[Math.floor(bitPos / 8)] |= (0x80 >> (bitPos % 8));
            bitPos++;
        }
    }
    return out;
}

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

function encode131(lat, lon) {
    const b = Buffer.alloc(8);
    const latRaw = Math.round(lat * 1073741824 / 180);
    const lonRaw = Math.round(lon * 1073741824 / 180);
    b.writeInt32BE(latRaw, 0);
    b.writeInt32BE(lonRaw, 4);
    return b;
}

function encode160(speed, heading) {
    const b = Buffer.alloc(4);
    const gsRaw = Math.round(speed / (3600 / 16384));
    const hdgRaw = Math.round(heading * 65536 / 360) & 0xFFFF;
    b.writeUInt16BE(gsRaw & 0x7FFF, 0);
    b.writeUInt16BE(hdgRaw, 2);
    return b;
}

function encodeSquawk(squawk) {
    const s = String(squawk).padStart(4, '0');
    const a = parseInt(s[0], 10), b = parseInt(s[1], 10), c = parseInt(s[2], 10), d = parseInt(s[3], 10);
    const raw = ((a & 7) << 9) | ((b & 7) << 6) | ((c & 7) << 3) | (d & 7);
    const buf = Buffer.alloc(2);
    buf.writeUInt16BE(raw, 0);
    return buf;
}

function encodeRecord(rec) {
    const items = {};
    if (rec.sac !== undefined) items['010'] = Buffer.from([rec.sac, rec.sic]);
    if (rec.descr !== undefined) items['040'] = Buffer.from([rec.descr]);
    if (rec.track !== undefined) { const b = Buffer.alloc(2); b.writeUInt16BE(rec.track & 0x0FFF, 0); items['161'] = b; }
    if (rec.service !== undefined) items['015'] = Buffer.from([rec.service]);
    if (rec.timePos !== undefined) { const b = Buffer.alloc(3); b.writeUIntBE(rec.timePos & 0xFFFFFF, 0, 3); items['071'] = b; }
    if (rec.lat !== undefined && rec.lon !== undefined && !rec.use131) items['130'] = encode130(rec.lat, rec.lon);
    if (rec.latHi !== undefined && rec.lonHi !== undefined) items['131'] = encode131(rec.latHi, rec.lonHi);
    if (rec.timeVel !== undefined) { const b = Buffer.alloc(3); b.writeUIntBE(rec.timeVel & 0xFFFFFF, 0, 3); items['072'] = b; }
    if (rec.airSpeed !== undefined) { const b = Buffer.alloc(2); b.writeUInt16BE(rec.airSpeed & 0xFFFF, 0); items['150'] = b; }
    if (rec.tas !== undefined) { const b = Buffer.alloc(2); b.writeUInt16BE(rec.tas & 0xFFFF, 0); items['151'] = b; }
    if (rec.icao !== undefined && rec.icao !== null) {
        const v = typeof rec.icao === 'string' ? parseInt(rec.icao, 16) : rec.icao;
        items['080'] = Buffer.from([(v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF]);
    }
    if (rec.tomrPos !== undefined) { const b = Buffer.alloc(3); b.writeUIntBE(rec.tomrPos & 0xFFFFFF, 0, 3); items['073'] = b; }
    if (rec.tomrPosHi !== undefined) { const b = Buffer.alloc(4); b.writeUInt32BE(rec.tomrPosHi >>> 0, 0); items['074'] = b; }
    if (rec.tomrVel !== undefined) { const b = Buffer.alloc(3); b.writeUIntBE(rec.tomrVel & 0xFFFFFF, 0, 3); items['075'] = b; }
    if (rec.tomrVelHi !== undefined) { const b = Buffer.alloc(4); b.writeUInt32BE(rec.tomrVelHi >>> 0, 0); items['076'] = b; }
    if (rec.altGeom !== undefined) { const b = Buffer.alloc(2); b.writeInt16BE(Math.round(rec.altGeom / 6.25), 0); items['140'] = b; }
    if (rec.qi !== undefined) items['090'] = Buffer.from(rec.qi);
    if (rec.mops !== undefined) items['210'] = Buffer.from([rec.mops]);
    if (rec.squawk !== undefined) items['070'] = encodeSquawk(rec.squawk);
    if (rec.roll !== undefined) { const b = Buffer.alloc(2); b.writeInt16BE(Math.round(rec.roll * 100), 0); items['230'] = b; }
    if (rec.fl !== undefined) { const b = Buffer.alloc(2); b.writeInt16BE(Math.round(rec.fl * 4), 0); items['145'] = b; }
    if (rec.magHeading !== undefined) { const b = Buffer.alloc(2); b.writeUInt16BE(Math.round(rec.magHeading * 65536 / 360) & 0xFFFF, 0); items['152'] = b; }
    if (rec.status200 !== undefined) items['200'] = Buffer.from([rec.status200]);
    if (rec.baroVr !== undefined) { const b = Buffer.alloc(2); b.writeInt16BE(Math.round(rec.baroVr / 6.25), 0); items['155'] = b; }
    if (rec.geomVr !== undefined) { const b = Buffer.alloc(2); b.writeInt16BE(Math.round(rec.geomVr / 6.25), 0); items['157'] = b; }
    if (rec.speed !== undefined && rec.heading !== undefined) items['160'] = encode160(rec.speed, rec.heading);
    if (rec.trackRate !== undefined) { const b = Buffer.alloc(2); b.writeInt16BE(Math.round(rec.trackRate * 32), 0); items['165'] = b; }
    if (rec.tomrTx !== undefined) { const b = Buffer.alloc(3); b.writeUIntBE(rec.tomrTx & 0xFFFFFF, 0, 3); items['077'] = b; }
    if (rec.callsign !== undefined) items['170'] = encode6BitCallsign(rec.callsign);
    if (rec.emitter !== undefined) items['020'] = Buffer.from([rec.emitter]);
    if (rec.met !== undefined) items['220'] = Buffer.from(rec.met);
    if (rec.selectedAlt !== undefined) { const b = Buffer.alloc(2); b.writeUInt16BE(rec.selectedAlt & 0xFFFF, 0); items['146'] = b; }
    if (rec.finalAlt !== undefined) { const b = Buffer.alloc(2); b.writeUInt16BE(rec.finalAlt & 0xFFFF, 0); items['148'] = b; }
    if (rec.traj !== undefined) items['110'] = Buffer.from(rec.traj);
    if (rec.serviceMgmt !== undefined) items['016'] = Buffer.from([rec.serviceMgmt]);
    if (rec.opStatus !== undefined) items['008'] = Buffer.from([rec.opStatus]);
    if (rec.surface !== undefined) items['271'] = Buffer.from([rec.surface]);
    if (rec.amplitude !== undefined) items['132'] = Buffer.from([rec.amplitude & 0xFF]);
    if (rec.mbData !== undefined) items['250'] = rec.mbData;
    if (rec.acas !== undefined) items['260'] = rec.acas;
    if (rec.receiverId !== undefined) items['400'] = Buffer.from([rec.receiverId]);
    if (rec.dataAges !== undefined) items['295'] = Buffer.from(rec.dataAges);

    const present = ED21_ORDER.filter(code => items[code]);
    const maxRow = Math.max(...present.map(code => Math.floor(ED21_ORDER.indexOf(code) / 7)), 0);
    const fspec = Buffer.alloc(maxRow + 1);
    for (const code of present) {
        const idx = ED21_ORDER.indexOf(code);
        const row = Math.floor(idx / 7);
        const bit = idx % 7;
        fspec[row] |= (0x80 >> bit);
    }
    for (let i = 0; i < fspec.length - 1; i++) fspec[i] |= 0x01;
    return Buffer.concat([fspec, ...present.map(code => items[code])]);
}

function buildCat021Block(records) {
    const body = Buffer.concat(records.map(encodeRecord));
    const header = Buffer.alloc(3);
    header[0] = 21;
    header.writeUInt16BE(3 + body.length, 1);
    return Buffer.concat([header, body]);
}

function fullSurabayaRecord(overrides = {}) {
    return {
        sac: 32,
        sic: 157,
        descr: 0x00,
        track: 0x123,
        service: 1,
        timePos: 128 * 3600,
        latHi: -7.38013,
        lonHi: 112.799699,
        timeVel: 128 * 3601,
        airSpeed: 0x1000,
        tas: 450,
        icao: 0x8A099F,
        tomrPos: 128 * 3602,
        tomrPosHi: 0x12345678,
        tomrVel: 128 * 3603,
        tomrVelHi: 0x23456789,
        altGeom: 30000,
        qi: [0x41, 0x00], // extended: byte pertama FX=1, byte kedua FX=0
        mops: 2,
        squawk: '1200',
        roll: 1.5,
        fl: 300,
        magHeading: 0.4,
        status200: 0,
        baroVr: 0,
        geomVr: 0,
        speed: 450,
        heading: 0.4,
        trackRate: 0,
        tomrTx: 128 * 3604,
        callsign: 'E',
        emitter: 1,
        met: [0x00],
        selectedAlt: 0x0000,
        finalAlt: 0x0000,
        traj: [0x00],
        serviceMgmt: 0,
        opStatus: 0,
        surface: 0x00,
        amplitude: 0x30,
        mbData: Buffer.from([0]),
        acas: Buffer.alloc(7),
        receiverId: 1,
        dataAges: [0x00],
        ...overrides,
    };
}

const ORIGINAL_ENV = {
    ADSB_LAT_MIN: process.env.ADSB_LAT_MIN,
    ADSB_LAT_MAX: process.env.ADSB_LAT_MAX,
    ADSB_LON_MIN: process.env.ADSB_LON_MIN,
    ADSB_LON_MAX: process.env.ADSB_LON_MAX,
    ADSB_MAX_RANGE_NM: process.env.ADSB_MAX_RANGE_NM,
};

afterEach(() => {
    for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
});

describe('ADS-B Surabaya / CAT021 Edisi 2.1', () => {
    test('FSPEC CAT021: kombinasi item berbeda terbaca tanpa menggeser record', () => {
        const recA = encodeRecord({ sac: 32, sic: 157, icao: 0x8A099F, lat: -7.38013, lon: 112.799699, speed: 450, heading: 0.4 });
        const recB = encodeRecord({ sac: 32, sic: 157, icao: 0x8A5678, callsign: 'GIA123', latHi: -7.4, lonHi: 112.85, fl: 310 });
        const block = buildCat021Block([
            { sac: 32, sic: 157, icao: 0x8A099F, lat: -7.38013, lon: 112.799699, speed: 450, heading: 0.4 },
            { sac: 32, sic: 157, icao: 0x8A5678, callsign: 'GIA123', latHi: -7.4, lonHi: 112.85, fl: 310 },
        ]);
        const dec = decodeCat021(block, -7.3798, 112.7874);
        expect(dec).not.toBeNull();
        expect(dec.edition).toBe('ed21');
        expect(dec.sac).toBe(32);
        expect(dec.sic).toBe(157);
        expect(dec.records).toBe(2);
        expect(dec.targets.length).toBe(2);
        expect(dec.invalidCoordCount).toBe(0);
        expect(dec.unknownItems.length).toBe(0);
        expect(recA.length).toBeGreaterThan(0);
        expect(recB.length).toBeGreaterThan(0);
    });

    test('I021/130 6 byte: positif & negatif (lat/lon signed 24-bit)', () => {
        // +12.5 / +120.25
        let rec = buildCat021Block([{ sac: 32, sic: 157, icao: 0xABC001, lat: 12.5, lon: 120.25 }]);
        let dec = decodeCat021(rec, null, null);
        expect(dec.edition).toBe('ed21');
        expect(dec.targets[0].lat).toBeCloseTo(12.5, 4);
        expect(dec.targets[0].lon).toBeCloseTo(120.25, 4);

        // -7.38013 / 112.799699
        rec = buildCat021Block([{ sac: 32, sic: 157, icao: 0xABC002, lat: -7.38013, lon: 112.799699 }]);
        dec = decodeCat021(rec, null, null);
        expect(dec.targets[0].lat).toBeCloseTo(-7.38013, 4);
        expect(dec.targets[0].lon).toBeCloseTo(112.799699, 4);

        // Test signed negatif longitude pada level decoder mentah (di luar batas Indonesia)
        const rawBlock = buildCat021Block([{ sac: 32, sic: 157, icao: 0xABC003, lat: -7.5, lon: -70.25 }]);
        const raw = parseCat021Record(rawBlock, 3, rawBlock.length, null, null, CAT021_ITEMS_ED21, 'ed21');
        expect(raw.target.lat).toBeCloseTo(-7.5, 4);
        expect(raw.target.lon).toBeCloseTo(-70.25, 4);
    });

    test('I021/131 8 byte: positif & negatif (lat/lon signed 32-bit)', () => {
        let rec = buildCat021Block([{ sac: 32, sic: 157, icao: 0xABC011, latHi: 12.345678, lonHi: 120.987654 }]);
        let dec = decodeCat021(rec, null, null);
        expect(dec.edition).toBe('ed21');
        expect(dec.targets[0].lat).toBeCloseTo(12.345678, 5);
        expect(dec.targets[0].lon).toBeCloseTo(120.987654, 5);

        rec = buildCat021Block([{ sac: 32, sic: 157, icao: 0xABC012, latHi: -7.38013, lonHi: 112.799699 }]);
        dec = decodeCat021(rec, null, null);
        expect(dec.targets[0].lat).toBeCloseTo(-7.38013, 5);
        expect(dec.targets[0].lon).toBeCloseTo(112.799699, 5);

        const rawBlock = buildCat021Block([{ sac: 32, sic: 157, icao: 0xABC013, latHi: -7.5, lonHi: -70.25 }]);
        const raw = parseCat021Record(rawBlock, 3, rawBlock.length, null, null, CAT021_ITEMS_ED21, 'ed21');
        expect(raw.target.lat).toBeCloseTo(-7.5, 5);
        expect(raw.target.lon).toBeCloseTo(-70.25, 5);
    });

    test('Full record Surabaya: ICAO, callsign, posisi, altitude, speed, heading, squawk', () => {
        const block = buildCat021Block([fullSurabayaRecord()]);
        const parser = new AsterixAdsbParser({ name: 'ADSB', equipt_id: 'warr_1791549537435' });
        expect(parser._name).toBe('Surabaya');
        expect(parser._sac).toBe(32);
        expect(parser._sic).toBe(157);

        const res = parser.parse(block);
        expect(res.success).toBe(true);
        expect(res.status).toBe('Normal');
        expect(res.data.source_type).toBe('adsb');
        expect(res.data.cat021_edition).toBe('ed21');
        expect(res.data.target_count).toBe('1');
        expect(res.data.targets_detail.length).toBe(1);

        const t = res.data.targets_detail[0];
        expect(t.id).toBe('8A099F');
        expect(t.icao).toBe('8A099F');
        expect(t.callsign).toBe('E');
        expect(t.squawk).toBe('1200');
        expect(t.lat).toBeCloseTo(-7.38013, 5);
        expect(t.lon).toBeCloseTo(112.799699, 5);
        expect(t.fl).toBe(300);
        expect(t.alt).toBe(30000);
        expect(t.speed).toBeCloseTo(450, 0);
        expect(t.ground_speed_kt).toBeCloseTo(450, 0);
        expect(t.heading).toBeCloseTo(0.4, 1);
        expect(t.track_angle).toBeCloseTo(0.4, 1);
        expect(t.source_type).toBe('adsb');
        expect(typeof t.last_seen).toBe('number');
        expect(t.range_nm).toBeGreaterThan(0);
        expect(t.azimuth_deg).toBeGreaterThanOrEqual(0);
    });

    test('decode6BitString ICAO (A-Z, 0-9, spasi)', () => {
        expect(decode6BitString(encode6BitCallsign('E'))).toBe('E');
        expect(decode6BitString(encode6BitCallsign('GIA123'))).toBe('GIA123');
        expect(decode6BitString(encode6BitCallsign('A1 B2'))).toBe('A1 B2');
    });

    test('Multi-target satu data block + target invalid/null ditolak & dilog dengan hex', () => {
        const block = buildCat021Block([
            fullSurabayaRecord({ icao: 0x8A099F }),
            { sac: 32, sic: 157, icao: 0x8A5678, lat: -7.45, lon: 112.85, speed: 380, heading: 270 }, // valid tanpa callsign
            { sac: 32, sic: 157, icao: 0xBAD001, lat: 62.314454, lon: 22.556648, speed: 300, heading: 10 }, // invalid luar Indonesia
            { sac: 32, sic: 157, icao: 0xBAD002, lat: 5.0, lon: 170.0, speed: 300, heading: 20 }, // lon > 155
            { sac: 32, sic: 157, icao: 0xBAD003, lat: 0.000172, lon: 112.755282, speed: 300, heading: 30 }, // terlalu jauh dari Surabaya
            { sac: 32, sic: 157, icao: 0xBAD004, lat: 0, lon: 0, speed: 300, heading: 40 }, // zero coord
            { sac: 32, sic: 157, icao: 0xBAD005, speed: 300, heading: 50 }, // velocity-only, tanpa posisi
        ]);

        const logs = [];
        const warns = [];
        const origLog = console.log;
        const origWarn = console.warn;
        console.log = (...args) => logs.push(args.join(' '));
        console.warn = (...args) => warns.push(args.join(' '));
        try {
            const parser = new AsterixAdsbParser({ name: 'Surabaya' });
            const res = parser.parse(block);
            expect(res.success).toBe(true);
            expect(res.data.target_count).toBe('2');
            expect(res.data.targets_detail.length).toBe(2);
            const ids = res.data.targets_detail.map(t => t.id).sort();
            expect(ids).toEqual(['8A099F', '8A5678']);
            const noCallsign = res.data.targets_detail.find(t => t.id === '8A5678');
            expect(noCallsign.callsign).toBe('');
            expect(res.data.invalid_coord).toBe(5);
            expect(res.data.null_coord).toBe(1);
            expect(res.data.targets_detail.some(t => /BAD/.test(t.id))).toBe(false);

            const summary = logs.find(l => /cat=021 edition=ed21/.test(l));
            expect(summary).toBeTruthy();
            expect(summary).toContain('records=7');
            expect(summary).toContain('targets=2');
            expect(summary).toContain('valid_coord=2');
            expect(summary).toContain('invalid_coord=5');
            expect(summary).toContain('null_coord=1');
            expect(summary).toContain('with_heading=2');
            expect(summary).toContain('with_speed=2');

            const invalidLines = warns.filter(l => /cat=021 invalid_coord=1/.test(l));
            expect(invalidLines.length).toBeGreaterThan(0);
            for (const line of invalidLines) {
                expect(line).toMatch(/reason=/);
                expect(line).toMatch(/hex=[0-9A-F]+/);
                expect(line).toMatch(/decoded=\{/);
            }
            expect(warns.some(l => /reason=station_range_exceeded/.test(l))).toBe(true);
            expect(warns.some(l => /reason=zero_coord/.test(l))).toBe(true);
        } finally {
            console.log = origLog;
            console.warn = origWarn;
        }
    });

    test('Target null-coordinate dilog reason=missing_coord dan tidak masuk targets_detail', () => {
        const block = buildCat021Block([
            { sac: 32, sic: 157, icao: 0x8B0001, lat: -7.4, lon: 112.8 },
            { sac: 32, sic: 157, icao: 0x8B0002, speed: 300, heading: 90 } // tanpa 130/131
        ]);
        const warns = [];
        const origWarn = console.warn;
        const origLog = console.log;
        console.warn = (...args) => warns.push(args.join(' '));
        console.log = () => {};
        try {
            const parser = new AsterixAdsbParser({ name: 'Surabaya' });
            const res = parser.parse(block);
            expect(res.data.targets_detail.length).toBe(1);
            expect(res.data.targets_detail[0].id).toBe('8B0001');
            expect(res.data.null_coord).toBe(1);
            expect(res.data.invalid_coord).toBe(1);
            const line = warns.find(l => /invalid_coord=1/.test(l));
            expect(line).toBeTruthy();
            expect(line).toContain('reason=missing_coord');
            expect(line).toMatch(/hex=[0-9A-F]+/);
            expect(line).toContain('"icao":"8B0002"');
        } finally {
            console.warn = origWarn;
            console.log = origLog;
        }
    });

    test('last_seen diperbarui setiap scan dan target lama dibersihkan setelah retensi', () => {
        const realNow = Date.now;
        let clock = 1797846380000;
        Date.now = () => clock;
        try {
            const parser = new AsterixAdsbParser({ name: 'Surabaya' });
            const blockA = buildCat021Block([{ sac: 32, sic: 157, icao: 0x8C0001, lat: -7.38, lon: 112.8, speed: 400, heading: 10 }]);
            const blockB = buildCat021Block([{ sac: 32, sic: 157, icao: 0x8C0002, lat: -7.39, lon: 112.81, speed: 410, heading: 20 }]);

            const origLog = console.log;
            console.log = () => {};
            try {
                let res = parser.parse(blockA);
                expect(res.data.targets_detail[0].last_seen).toBe(clock);
                clock += 5000;
                res = parser.parse(blockA);
                expect(res.data.targets_detail[0].last_seen).toBe(clock);
                expect(res.data.targets_detail[0].id).toBe('8C0001');

                clock += 31000;
                res = parser.parse(blockB);
                expect(res.data.targets_detail.length).toBe(1);
                expect(res.data.targets_detail[0].id).toBe('8C0002');
            } finally {
                console.log = origLog;
            }
        } finally {
            Date.now = realNow;
        }
    });

    test('Validasi posisi & resolver station Surabaya/WARR', () => {
        expect(classifyTargetPosition({ lat: -7.38013, lon: 112.799699 }, -7.3798, 112.7874).valid).toBe(true);
        expect(classifyTargetPosition({ lat: 62.314454, lon: 22.556648 }, -7.3798, 112.7874).reason).toBe('latitude_out_of_range');
        expect(classifyTargetPosition({ lat: 295, lon: 19 }, -7.3798, 112.7874).reason).toBe('latitude_out_of_range');
        expect(classifyTargetPosition({ lat: 0.000172, lon: 112.755282 }, -7.3798, 112.7874).reason).toBe('station_range_exceeded');
        expect(classifyTargetPosition({ lat: 0, lon: 0 }, -7.3798, 112.7874).reason).toBe('zero_coord');
        expect(classifyTargetPosition({ lat: null, lon: null }, -7.3798, 112.7874).reason).toBe('missing_coord');
        expect(classifyTargetPosition({ lat: 'abc', lon: 112 }, -7.3798, 112.7874).reason).toBe('coord_not_number');

        expect(resolveAdsbStation('Surabaya').sic).toBe(157);
        expect(resolveAdsbStation('WARR / Surabaya').name).toBe('Surabaya');
        expect(resolveAdsbStation('warr_1791549537435').name).toBe('Surabaya');
        expect(AsterixAdsbParser.ADSB_SAC_SIC.Surabaya).toEqual({ sac: 32, sic: 157 });
    });

    test('setFallbackCoords mengisi koordinat station dari branch_profile', () => {
        const parser = new AsterixAdsbParser({ name: 'ADSB', equipt_id: 'warr_1791549537435' });
        expect(parser._lat).toBe(0);
        parser.setFallbackCoords(-7.3798, 112.7874, 'Surabaya');
        expect(parser._lat).toBe(-7.3798);
        expect(parser._lon).toBe(112.7874);
    });

    test('Replay hex mentah CAT021 Surabaya (satu block multi-record)', () => {
        const raw = buildCat021Block([
            fullSurabayaRecord({ icao: 0x8A099F, latHi: -7.38013, lonHi: 112.799699 }),
            { sac: 32, sic: 157, icao: 0x8A5678, lat: -7.45, lon: 112.85, speed: 380, heading: 270 }
        ]);
        const hex = raw.toString('hex').toUpperCase();
        const parser = new AsterixAdsbParser({ name: 'Surabaya' });
        const res = parser.parse(Buffer.from(hex, 'hex'));
        expect(res.success).toBe(true);
        expect(res.data.target_count).toBe('2');
        expect(res.data.targets_detail.length).toBe(2);
        expect(res.data.targets_detail[0].lat).toBeCloseTo(-7.38013, 5);
        expect(res.data.targets_detail[0].lon).toBeCloseTo(112.799699, 5);
        expect(res.data.targets_detail[0].speed).toBeCloseTo(450, 0);
        expect(res.data.targets_detail[0].heading).toBeCloseTo(0.4, 1);
        expect(res.data.targets_detail[0].callsign).toBe('E');
    });
});

describe('Normalisasi source ADS-B (fix parsing_id asterix_radar)', () => {
    test('source ADSB dengan parsing_id asterix_radar dikoreksi ke asterix_adsb', () => {
        const src = { id: 1791549737899, name: 'ADSB', location: 'WARR / Surabaya', parsing_id: 'asterix_radar', sup_category: 'ADSB', equipt_id: 'warr_1791549537435' };
        expect(isAdsbSource(src)).toBe(true);
        const res = normalizeAdsbSourceConfig(src);
        expect(res.changed).toBe(true);
        expect(res.updates.parsing_id).toBe('asterix_adsb');
        expect(res.updates.connection_type).toBe('asterix_adsb');
        expect(res.source.parsing_id).toBe('asterix_adsb');
    });

    test('source radar biasa tidak ikut diubah', () => {
        const radar = { id: 1, name: 'Radar MSSR Surabaya', sup_category: 'RADAR', parsing_id: 'asterix_radar' };
        expect(isAdsbSource(radar)).toBe(false);
        const res = normalizeAdsbSourceConfig(radar);
        expect(res.changed).toBe(false);
        expect(res.source.parsing_id).toBe('asterix_radar');
    });

    test('source ADS-B yang sudah benar dan source bernama ADSB tanpa sup_category', () => {
        const ok = { id: 2, name: 'ADSB Biak', sup_category: 'ADSB', parsing_id: 'asterix_adsb', connection_type: 'asterix_adsb' };
        expect(normalizeAdsbSourceConfig(ok).changed).toBe(false);

        const byName = { id: 3, name: 'ADSB Sorong', parsing_id: 'asterix_radar' };
        expect(isAdsbSource(byName)).toBe(true);
        expect(normalizeAdsbSourceConfig(byName).updates.parsing_id).toBe('asterix_adsb');

        const bySup = { id: 4, name: 'Source 4', sup_category: 'adsb', parsing_id: 'asterix_radar', protocol: 'snmp' };
        const fixed = normalizeAdsbSourceConfig(bySup);
        expect(fixed.updates.parsing_id).toBe('asterix_adsb');
        expect(fixed.updates.protocol).toBe('udp');
    });
});
