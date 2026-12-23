/**
 * asterix_adsb.js — Parser ASTERIX CAT021 untuk ADS-B
 * AirNav Indonesia — Papua / Surabaya
 *
 * Protocol : UDP Multicast 239.71.40.2:50000 (satu multicast untuk semua station)
 * Data     : ASTERIX CAT021 (ADS-B target reports)
 * Identifikasi station : berdasarkan SAC/SIC di payload
 * Timeout  : 5 detik tanpa data dari SAC/SIC ini = Disconnected
 *
 * Satu source = satu ADS-B station (diidentifikasi by SAC/SIC)
 * Semua source berbagi satu UDP socket (shared by connection manager via port 50000)
 */

'use strict';

const BaseParser = require('./base');

const TIMEOUT_MS = 5000;
const DEFAULT_TARGET_RETENTION_MS = 30000;

// ── SAC/SIC map standar station ADS-B ─────────────────────────────────────────
const ADSB_SAC_SIC = {
    'Sentani':   { sac: 32, sic: 163 },
    'Biak':      { sac: 32, sic: 160 },
    'Merauke':   { sac: 32, sic: 154 },
    'Sorong':    { sac: 32, sic: 143 },
    'Timika':    { sac: 32, sic: 153 },
    'Nabire':    { sac: 32, sic: 169 },
    'Senggeh':   { sac: 32, sic: 167 },
    'Elelim':    { sac: 32, sic: 168 },
    'Dekai':     { sac: 32, sic: 166 },
    'Oksibil':   { sac: 32, sic: 165 },
    'Wamena':    { sac: 32, sic: 164 },
    'Kaimana':   { sac: 32, sic: 180 },
    'Manokwari': { sac: 32, sic: 179 },
    'Surabaya':  { sac: 32, sic: 157 }, // dari adsb sby.pcapng / WARR
};

// Koordinat referensi station untuk validasi jangkauan target (range check).
// Dipakai hanya jika source tidak mengisi lat/lon; nilai tampilan source tetap
// mengikuti konfigurasi / branch_profile.
const ADSB_STATION_COORDS = {
    'Sentani':   { lat: -2.5721, lon: 140.5148 },
    'Biak':      { lat: -1.1874, lon: 136.1085 },
    'Merauke':   { lat: -8.5204, lon: 140.4183 },
    'Sorong':    { lat: -0.9255, lon: 131.1215 },
    'Timika':    { lat: -4.5284, lon: 136.8860 },
    'Nabire':    { lat: -3.3683, lon: 135.4969 },
    'Wamena':    { lat: -4.0988, lon: 138.9515 },
    'Kaimana':   { lat: -3.6450, lon: 133.7430 },
    'Manokwari': { lat: -0.8920, lon: 134.0500 },
    'Surabaya':  { lat: -7.3798, lon: 112.7874 },
};

// Alias kode bandara / nama umum → nama station pada ADSB_SAC_SIC
const ADSB_STATION_ALIASES = {
    WARR: 'Surabaya',
    WRRR: 'Surabaya',
    SUB: 'Surabaya',
    JUANDA: 'Surabaya',
    WAJJ: 'Sentani',
    WABB: 'Biak',
    WAKK: 'Merauke',
    WASS: 'Sorong',
    WABP: 'Timika',
    WABI: 'Nabire',
    WAJW: 'Wamena',
};

// Reverse lookup SIC → station name
const SIC_TO_STATION = {};
for (const [name, ids] of Object.entries(ADSB_SAC_SIC)) {
    SIC_TO_STATION[ids.sic] = name;
}

// ── CAT021 Edition / UAP Profiles ────────────────────────────────────────────
// 3 versi yang didukung:
//   0.23 : legacy Papua — I021/130 posisi 6 byte; I021/131 tidak ada.
//   0.26 : legacy Papua — I021/130 posisi 6 byte; I021/131 signal amplitude 1 byte.
//   2.1  : standar modern — I021/130 posisi 6 byte, I021/131 posisi high-res 8 byte.
const CAT021_ITEMS_ED023 = [
    ['010', '040', '030', '130', '080', '140', '090'],
    ['210', '230', '145', '150', '151', '152', '155'],
    ['157', '160', '165', '170', '095', '032', '200'],
    ['020', '220', '146', '148', '110', '070', null]
];

const CAT021_ITEMS_ED026 = [
    ['010', '040', '030', '130', '080', '140', '090'],
    ['210', '230', '145', '150', '151', '152', '155'],
    ['157', '160', '165', '170', '095', '032', '200'],
    ['020', '220', '146', '148', '110', '070', '131']
];

const CAT021_ITEMS_ED21 = [
    ['010', '040', '161', '015', '071', '130', '131'],
    ['072', '150', '151', '080', '073', '074', '075'],
    ['076', '140', '090', '210', '070', '230', '145'],
    ['152', '200', '155', '157', '160', '165', '077'],
    ['170', '020', '220', '146', '148', '110', '016'],
    ['008', '271', '132', '250', '260', '400', '295']
];

const CAT021_EDITION_ALIASES = {
    'auto': 'auto',
    '0.23': '0.23', '023': '0.23', 'ed023': '0.23', 'ed23': '0.23', 'v0.23': '0.23',
    '0.26': '0.26', '026': '0.26', 'ed026': '0.26', 'ed26': '0.26', 'v0.26': '0.26',
    '2.1': '2.1', '21': '2.1', 'ed21': '2.1', 'v2.1': '2.1'
};

function normalizeCat021Edition(value) {
    if (value === undefined || value === null) return 'auto';
    const key = String(value).trim().toLowerCase();
    if (!key) return 'auto';
    return CAT021_EDITION_ALIASES[key] || 'auto';
}

const CAT021_EDITION_PROFILES = {
    '0.23': {
        key: '0.23',
        tag: 'ed023',
        version: '0.23',
        itemMap: CAT021_ITEMS_ED023,
        legacy: true,
        position131: false,
        amplitude131: false
    },
    '0.26': {
        key: '0.26',
        tag: 'ed026',
        version: '0.26',
        itemMap: CAT021_ITEMS_ED026,
        legacy: true,
        position131: false,
        amplitude131: true
    },
    '2.1': {
        key: '2.1',
        tag: 'ed21',
        version: '2.1',
        itemMap: CAT021_ITEMS_ED21,
        legacy: false,
        position131: true,
        amplitude131: false
    },
    // Fallback kompatibilitas untuk stream lama yang (non-standar) mengirim
    // I021/131 posisi 8 byte pada UAP legacy. Hanya dipakai mode auto.
    '0.26-compat': {
        key: '0.26',
        tag: 'ed026',
        version: '0.26',
        itemMap: CAT021_ITEMS_ED026,
        legacy: true,
        position131: true,
        amplitude131: false,
        compat: true
    }
};

function getEditionProfile(editionOrKey) {
    const key = normalizeCat021Edition(editionOrKey);
    return CAT021_EDITION_PROFILES[key] || CAT021_EDITION_PROFILES['0.26'];
}

function resolveEditionProfile(editionOrProfile, itemMapOverride = null) {
    if (editionOrProfile && typeof editionOrProfile === 'object' && editionOrProfile.itemMap) {
        return itemMapOverride ? { ...editionOrProfile, itemMap: itemMapOverride } : editionOrProfile;
    }
    const normalized = normalizeCat021Edition(editionOrProfile);
    const key = normalized === 'auto' ? '0.26' : normalized;
    const profile = getEditionProfile(key);
    return itemMapOverride ? { ...profile, itemMap: itemMapOverride } : profile;
}

function resolveAdsbStation(...values) {
    const rawList = values.flat().filter(v => v !== undefined && v !== null && String(v).trim() !== '');
    for (const raw of rawList) {
        const text = String(raw).trim();
        const lower = text.toLowerCase();

        // 1) exact nama station (case-insensitive)
        for (const [name, ids] of Object.entries(ADSB_SAC_SIC)) {
            if (name.toLowerCase() === lower) return { name, ...ids };
        }

        // 2) substring nama station, Contoh: "WARR / Surabaya", "ADSB Surabaya"
        for (const [name, ids] of Object.entries(ADSB_SAC_SIC)) {
            if (lower.includes(name.toLowerCase())) return { name, ...ids };
        }

        // 3) alias kode bandara / nama lain (token atau substring)
        for (const [alias, name] of Object.entries(ADSB_STATION_ALIASES)) {
            const a = alias.toLowerCase();
            const tokens = lower.split(/[^a-z0-9]+/).filter(Boolean);
            if (tokens.includes(a) || (a.length >= 4 && lower.includes(a))) {
                return { name, ...ADSB_SAC_SIC[name] };
            }
        }
    }
    return null;
}

function decode6BitString(bytes) {
    let str = '';
    let bitBuffer = 0;
    let bitCount = 0;
    for (const b of bytes) {
        bitBuffer = (bitBuffer << 8) | b;
        bitCount += 8;
        while (bitCount >= 6) {
            bitCount -= 6;
            const code = (bitBuffer >> bitCount) & 0x3F;
            let ch = '';
            // ICAO 6-bit IA-5: 1..26 = A..Z, 32 = space, 48..57 = 0..9
            if (code >= 1 && code <= 26) ch = String.fromCharCode(64 + code);
            else if (code === 32) ch = ' ';
            else if (code >= 48 && code <= 57) ch = String.fromCharCode(code);
            if (ch) str += ch;
        }
    }
    return str.trim();
}

function readSigned24(data, offset) {
    let raw = (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
    if (raw & 0x800000) raw -= 0x1000000;
    return raw;
}

function distanceNm(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = v => (v * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return (2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))) / 1852;
}

function bearingDeg(lat1, lon1, lat2, lon2) {
    const toRad = v => (v * Math.PI) / 180;
    const toDeg = v => (v * 180) / Math.PI;
    const dLon = toRad(lon2 - lon1);
    const y = Math.sin(dLon) * Math.cos(toRad(lat2));
    const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
        Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
    return ((toDeg(Math.atan2(y, x)) % 360) + 360) % 360;
}

function getCoordValidationConfig() {
    const num = (v, fallback) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;
    };
    return {
        latMin: num(process.env.ADSB_LAT_MIN, -20),
        latMax: num(process.env.ADSB_LAT_MAX, 15),
        lonMin: num(process.env.ADSB_LON_MIN, 85),
        lonMax: num(process.env.ADSB_LON_MAX, 155),
        maxRangeNm: num(process.env.ADSB_MAX_RANGE_NM, 400),
    };
}

/**
 * Validasi koordinat target ADS-B.
 * Mengembalikan { valid, reason } agar alasan penolakan bisa dilog dengan jelas.
 */
function classifyTargetPosition(target, stationLat = null, stationLon = null, config = getCoordValidationConfig()) {
    if (!target || target.lat === null || target.lat === undefined || target.lon === null || target.lon === undefined) {
        return { valid: false, reason: 'missing_coord', isNull: true };
    }
    const lat = Number(target.lat);
    const lon = Number(target.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return { valid: false, reason: 'coord_not_number', isNull: false };
    }
    if (Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6) {
        return { valid: false, reason: 'zero_coord', isNull: false };
    }
    if (lat < config.latMin || lat > config.latMax) {
        return { valid: false, reason: 'latitude_out_of_range', isNull: false };
    }
    if (lon < config.lonMin || lon > config.lonMax) {
        return { valid: false, reason: 'longitude_out_of_range', isNull: false };
    }
    const sLat = Number(stationLat);
    const sLon = Number(stationLon);
    if (Number.isFinite(sLat) && Number.isFinite(sLon) && (Math.abs(sLat) > 0.001 || Math.abs(sLon) > 0.001)) {
        const dist = distanceNm(sLat, sLon, lat, lon);
        if (dist > config.maxRangeNm) {
            return { valid: false, reason: 'station_range_exceeded', isNull: false };
        }
    }
    return { valid: true, reason: null, isNull: false };
}

function isValidIndonesiaCoord(lat, lon) {
    const cfg = getCoordValidationConfig();
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    return lat >= cfg.latMin && lat <= cfg.latMax && lon >= cfg.lonMin && lon <= cfg.lonMax;
}

// ── CAT021 Decoder (Position, velocity, identity) ────────────────────────────
function parseCat021Record(data, offset, totalLength, stationLat, stationLon, itemMap = CAT021_ITEMS_ED026, edition = 'ed026') {
    const profile = resolveEditionProfile(edition, itemMap || null);
    const activeItemMap = profile.itemMap;
    const recordStart = offset;
    const fspec = [];
    while (offset < totalLength) {
        const byte = data[offset++];
        fspec.push(byte);
        if ((byte & 0x01) === 0) break;
        if (fspec.length > 6) break;
    }
    if (fspec.length === 0) return null;

    const items = [];
    fspec.forEach((byte, byteIndex) => {
        const names = activeItemMap[byteIndex] || [];
        names.forEach((name, bitIndex) => {
            if (byte & (0x80 >> bitIndex)) items.push(name);
        });
    });

    const target = {
        id: '',
        icao: null,
        callsign: '',
        sac: null,
        sic: null,
        squawk: '—',
        track_number: null,
        time_of_day: null,
        lat: null,
        lon: null,
        alt: null,
        fl: null,
        speed: null,
        ground_speed_kt: null,
        heading: null,
        track_angle: null,
        magnetic_heading: null,
        range_nm: null,
        azimuth_deg: null,
        source_type: 'adsb',
        last_seen: Date.now()
    };

    let pendingUnknownItem = null;
    let truncated = false;
    let coordSource = null;

    const requireBytes = (n) => {
        if (offset + n > totalLength) {
            truncated = true;
            return false;
        }
        return true;
    };

    for (const item of items) {
        if (!item) {
            pendingUnknownItem = 'undefined_fspec_item';
            break;
        }
        if (offset >= totalLength) {
            truncated = true;
            break;
        }
        try {
            switch (item) {
                case '010':
                    if (!requireBytes(2)) break;
                    target.sac = data[offset];
                    target.sic = data[offset + 1];
                    offset += 2;
                    break;
                case '040': {
                    if (profile.legacy) {
                        // Edisi 0.23/0.26: Target Report Descriptor = 2 octet fixed.
                        if (!requireBytes(2)) break;
                        offset += 2;
                    } else {
                        // Edisi 2.1: Extended (lanjut selama FX bit = 1)
                        if (!requireBytes(1)) break;
                        let ext = (data[offset++] & 0x01) !== 0;
                        let guard = 0;
                        while (ext && offset < totalLength && guard++ < 4) {
                            ext = (data[offset++] & 0x01) !== 0;
                        }
                        if (ext) truncated = true;
                    }
                    break;
                }
                case '161':
                    if (!requireBytes(2)) break;
                    target.track_number = ((data[offset] << 8) | data[offset + 1]) & 0x0FFF;
                    offset += 2;
                    break;
                case '150':
                case '151':
                    if (!requireBytes(2)) break;
                    offset += 2;
                    break;
                case '015':
                    if (!requireBytes(1)) break;
                    offset += 1;
                    break;
                case '030':
                case '071':
                case '072':
                case '073':
                case '075':
                case '077':
                    if (!requireBytes(3)) break;
                    if (item === '030' || item === '071') {
                        const raw = (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
                        target.time_of_day = Number((raw / 128).toFixed(3));
                    }
                    offset += 3;
                    break;
                case '074':
                case '076':
                    if (!requireBytes(4)) break;
                    offset += 4;
                    break;
                case '130':
                    if (!requireBytes(6)) break;
                    {
                        const latRaw = readSigned24(data, offset);
                        const lonRaw = readSigned24(data, offset + 3);
                        target.lat = Number((latRaw * 180 / 8388608).toFixed(6));
                        target.lon = Number((lonRaw * 180 / 8388608).toFixed(6));
                        coordSource = '130';
                    }
                    offset += 6;
                    break;
                case '131':
                    if (profile.position131) {
                        // Edisi 2.1: posisi resolusi tinggi 8 byte (2 x int32 signed).
                        if (!requireBytes(8)) break;
                        {
                            const latRaw = data.readInt32BE(offset);
                            const lonRaw = data.readInt32BE(offset + 4);
                            target.lat = Number((latRaw * 180 / 1073741824).toFixed(6));
                            target.lon = Number((lonRaw * 180 / 1073741824).toFixed(6));
                            coordSource = '131';
                        }
                        offset += 8;
                    } else if (profile.amplitude131) {
                        // Edisi 0.26: I021/131 adalah Signal Amplitude (1 byte).
                        if (!requireBytes(1)) break;
                        target.signal_amplitude = data.readInt8(offset);
                        offset += 1;
                    } else {
                        // Edisi 0.23 tidak memiliki I021/131 pada UAP.
                        pendingUnknownItem = '131';
                        offset = totalLength;
                    }
                    break;
                case '080':
                    if (!requireBytes(3)) break;
                    target.icao = ((data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2])
                        .toString(16).toUpperCase().padStart(6, '0');
                    offset += 3;
                    break;
                case '140':
                    if (!requireBytes(2)) break;
                    {
                        const raw = data.readInt16BE(offset);
                        target.alt = Number((raw * 6.25).toFixed(0));
                    }
                    offset += 2;
                    break;
                case '090':
                    // Edisi 0.23/0.26: Figure of Merit = 2 byte fixed.
                    // Edisi 2.1: Quality Indicators = extended/variable (bit FX).
                    if (profile.legacy) {
                        if (!requireBytes(2)) break;
                        offset += 2;
                    } else {
                        if (!requireBytes(1)) break;
                        let ext = true;
                        let guard = 0;
                        while (ext && offset < totalLength && guard++ < 4) {
                            ext = (data[offset++] & 0x01) !== 0;
                        }
                        if (ext) truncated = true;
                    }
                    break;
                case '210':
                    if (!requireBytes(1)) break;
                    offset += 1;
                    break;
                case '070':
                    if (!requireBytes(2)) break;
                    {
                        const m3aRaw = (data[offset] << 8) | data[offset + 1];
                        const a = (m3aRaw >> 9) & 0x07;
                        const b = (m3aRaw >> 6) & 0x07;
                        const c = (m3aRaw >> 3) & 0x07;
                        const d = m3aRaw & 0x07;
                        target.squawk = `${a}${b}${c}${d}`;
                    }
                    offset += 2;
                    break;
                case '230':
                    if (!requireBytes(2)) break;
                    offset += 2;
                    break;
                case '145':
                    if (!requireBytes(2)) break;
                    {
                        const raw = data.readInt16BE(offset);
                        target.fl = Number((raw * 0.25).toFixed(0));
                        target.alt = Math.round(target.fl * 100);
                    }
                    offset += 2;
                    break;
                case '152':
                    if (!requireBytes(2)) break;
                    target.magnetic_heading = Number((data.readUInt16BE(offset) * 360 / 65536).toFixed(1));
                    offset += 2;
                    break;
                case '200':
                    if (!requireBytes(1)) break;
                    offset += 1;
                    break;
                case '155':
                case '157':
                    if (!requireBytes(2)) break;
                    offset += 2;
                    break;
                case '160':
                    if (!requireBytes(4)) break;
                    {
                        // Bit RE (MSB) + 15 bit ground speed, LSB = 2^-14 NM/s
                        const gsRaw = data.readUInt16BE(offset) & 0x7FFF;
                        const hdgRaw = data.readUInt16BE(offset + 2);
                        target.ground_speed_kt = Number((gsRaw * (3600 / 16384)).toFixed(1));
                        target.speed = target.ground_speed_kt;
                        target.track_angle = Number((hdgRaw * 360 / 65536).toFixed(1));
                        target.heading = target.track_angle;
                    }
                    offset += 4;
                    break;
                case '165':
                    if (profile.legacy) {
                        // Edisi 0.23/0.26: Extended (minimal 1 byte, lanjut jika FX=1, maks 2 extent)
                        if (!requireBytes(1)) break;
                        let ext = (data[offset++] & 0x01) !== 0;
                        let guard = 0;
                        while (ext && offset < totalLength && guard++ < 1) {
                            ext = (data[offset++] & 0x01) !== 0;
                        }
                        if (ext) truncated = true;
                    } else {
                        if (!requireBytes(2)) break;
                        offset += 2;
                    }
                    break;
                case '170':
                    if (!requireBytes(6)) break;
                    target.callsign = decode6BitString(data.subarray(offset, offset + 6));
                    offset += 6;
                    break;
                case '020':
                    if (!requireBytes(1)) break;
                    offset += 1;
                    break;
                case '220': {
                    // Met Information (compound): primary octet + subfield terpilih.
                    if (!requireBytes(1)) break;
                    const spec = data[offset++] || 0;
                    let need = 0;
                    if (spec & 0x80) need += 2; // WS
                    if (spec & 0x40) need += 2; // WD
                    if (spec & 0x20) need += 2; // TMP
                    if (spec & 0x10) need += 1; // TRB
                    if (!requireBytes(need)) break;
                    offset += need;
                    if (spec & 0x01) {
                        // Extended MET tidak umum: tidak tahu panjang lanjutan.
                        pendingUnknownItem = '220_extended';
                        offset = totalLength;
                        break;
                    }
                    break;
                }
                case '146':
                case '148':
                    if (!requireBytes(2)) break;
                    offset += 2;
                    break;
                case '110': {
                    // Trajectory Intent (compound): TIS extended + TID repetitive.
                    if (!requireBytes(1)) break;
                    const primary = data[offset++];
                    if (!requireBytes(0)) break;
                    if (primary & 0x80) {
                        // TIS extended subfield: minimal 1 byte, lanjut selama FX=1
                        if (!requireBytes(1)) break;
                        let ext = (data[offset++] & 0x01) !== 0;
                        let guard = 0;
                        while (ext && offset < totalLength && guard++ < 4) {
                            ext = (data[offset++] & 0x01) !== 0;
                        }
                    }
                    if (primary & 0x40) {
                        if (!requireBytes(1)) break;
                        const rep = data[offset++];
                        const tidLen = rep * 15;
                        if (!requireBytes(tidLen)) break;
                        offset += tidLen;
                    }
                    if (primary & 0x01) {
                        pendingUnknownItem = '110_extended';
                        offset = totalLength;
                    }
                    break;
                }
                case '016':
                case '008':
                case '132':
                case '400':
                case '032':
                case '095':
                    if (!requireBytes(1)) break;
                    offset += 1;
                    break;
                case '271': {
                    // Extended: primary + extension bytes selama FX=1
                    if (!requireBytes(1)) break;
                    let ext = (data[offset++] & 0x01) !== 0;
                    let guard = 0;
                    while (ext && offset < totalLength && guard++ < 4) {
                        ext = (data[offset++] & 0x01) !== 0;
                    }
                    break;
                }
                case '250': {
                    if (!requireBytes(1)) break;
                    const rep = data[offset++];
                    const len = rep * 8;
                    if (!requireBytes(len)) break;
                    offset += len;
                    break;
                }
                case '260':
                    if (!requireBytes(7)) break;
                    offset += 7;
                    break;
                case '295': {
                    // Data Ages (compound): primary octet(s), lalu 1 byte per subfield terpilih.
                    if (!requireBytes(1)) break;
                    let primaryBytes = [];
                    let ext = true;
                    let guard = 0;
                    while (ext && offset < totalLength && guard++ < 4) {
                        const b = data[offset++];
                        primaryBytes.push(b);
                        ext = (b & 0x01) !== 0;
                    }
                    let selected = 0;
                    for (const b of primaryBytes) {
                        for (let bit = 1; bit <= 7; bit++) {
                            if (b & (1 << bit)) selected++;
                        }
                    }
                    if (!requireBytes(selected)) break;
                    offset += selected;
                    break;
                }
                default:
                    pendingUnknownItem = item;
                    offset = totalLength;
                    break;
            }
        } catch (itemError) {
            pendingUnknownItem = item;
            offset = totalLength;
            break;
        }
        if (pendingUnknownItem || truncated) {
            if (pendingUnknownItem) offset = totalLength;
            break;
        }
    }

    if (target.heading === null && target.track_angle !== null) {
        target.heading = target.track_angle;
    }
    if (target.heading === null && target.magnetic_heading !== null) {
        target.heading = target.magnetic_heading;
        target.track_angle = target.magnetic_heading;
    }
    // ID stabil: ICAO 24-bit → track number → squawk → callsign
    let stableId = target.icao || '';
    if (!stableId && target.track_number !== null && target.track_number !== undefined) stableId = `TRK-${target.track_number}`;
    if (!stableId && target.squawk && target.squawk !== '—') stableId = `SQ${target.squawk}`;
    if (!stableId && target.callsign) stableId = target.callsign;
    target.id = stableId;

    if (Number.isFinite(Number(stationLat)) && Number.isFinite(Number(stationLon)) &&
        target.lat !== null && target.lon !== null) {
        target.range_nm = Number(distanceNm(stationLat, stationLon, target.lat, target.lon).toFixed(2));
        target.azimuth_deg = Number(bearingDeg(stationLat, stationLon, target.lat, target.lon).toFixed(1));
    }

    const nextOffset = Math.min(offset, totalLength);
    return {
        target: target.id ? target : null,
        nextOffset,
        recordHex: data.subarray(recordStart, nextOffset).toString('hex').toUpperCase(),
        sac: target.sac,
        sic: target.sic,
        coordSource,
        unknownItem: pendingUnknownItem,
        truncated
    };
}

function decodeCat021WithMap(data, totalLength, stationLat, stationLon, itemMapOrProfile, editionOrProfile) {
    let profile;
    if (itemMapOrProfile && typeof itemMapOrProfile === 'object' && !Array.isArray(itemMapOrProfile)) {
        profile = itemMapOrProfile;
    } else {
        profile = resolveEditionProfile(editionOrProfile, itemMapOrProfile || null);
    }
    const targets = [];
    const nullTargets = [];
    const invalidTargets = [];
    const unknownItems = [];
    let invalidCoordCount = 0;
    let nullCoordCount = 0;
    let records = 0;
    let sac = 0;
    let sic = 0;
    let offset = 3;

    while (offset < totalLength) {
        const parsed = parseCat021Record(data, offset, totalLength, stationLat, stationLon, profile.itemMap, profile);
        if (!parsed) break;
        records++;

        if (sac === 0 && parsed.sac !== null && parsed.sac !== undefined) sac = parsed.sac;
        if (sic === 0 && parsed.sic !== null && parsed.sic !== undefined) sic = parsed.sic;
        if (parsed.unknownItem) unknownItems.push(parsed.unknownItem);

        if (parsed.target) {
            const cls = classifyTargetPosition(parsed.target, stationLat, stationLon);
            if (cls.valid) {
                targets.push(parsed.target);
            } else if (cls.isNull) {
                nullCoordCount++;
                invalidCoordCount++;
                nullTargets.push(parsed.target);
                invalidTargets.push({
                    reason: cls.reason,
                    hex: parsed.recordHex,
                    decoded: {
                        id: parsed.target.id,
                        icao: parsed.target.icao,
                        callsign: parsed.target.callsign,
                        lat: parsed.target.lat,
                        lon: parsed.target.lon,
                        alt: parsed.target.alt,
                        fl: parsed.target.fl,
                        speed: parsed.target.speed,
                        heading: parsed.target.heading
                    }
                });
            } else {
                invalidCoordCount++;
                invalidTargets.push({
                    reason: cls.reason,
                    hex: parsed.recordHex,
                    decoded: {
                        id: parsed.target.id,
                        icao: parsed.target.icao,
                        callsign: parsed.target.callsign,
                        lat: parsed.target.lat,
                        lon: parsed.target.lon,
                        alt: parsed.target.alt,
                        fl: parsed.target.fl,
                        speed: parsed.target.speed,
                        heading: parsed.target.heading
                    }
                });
            }
        }

        if (!Number.isFinite(parsed.nextOffset) || parsed.nextOffset <= offset) break;
        offset = parsed.nextOffset;
    }

    return {
        sac,
        sic,
        targets,
        nullTargets,
        invalidTargets,
        invalidCoordCount,
        nullCoordCount,
        records,
        unknownItems,
        edition: profile.tag,
        editionVersion: profile.version,
        editionProfile: profile.compat ? 'legacy-compat' : 'standard',
        consumedLength: offset,
        totalLength
    };
}

function scoreDecodeResult(res) {
    if (!res) return -Infinity;
    const completeness = res.targets.reduce((n, t) => {
        let c = 0;
        if (t.icao) c++;
        if (t.callsign) c++;
        if (t.lat !== null && t.lon !== null) c++;
        if (t.alt !== null) c++;
        if (t.speed !== null) c++;
        if (t.heading !== null) c++;
        if (t.squawk && t.squawk !== '—') c++;
        return n + c;
    }, 0);
    const consumedAll = res.totalLength > 0 && res.consumedLength >= res.totalLength ? 1 : 0;
    return (res.targets.length * 10000)
        + (completeness * 20)
        + (Math.min(res.records, 50) * 5)
        + (consumedAll * 50)
        - (res.invalidTargets.length * 10)
        - (res.unknownItems.length * 500);
}

function decodeCat021(data, stationLat = null, stationLon = null, requestedEdition = 'auto') {
    try {
        if (!data || data.length < 4) return null;
        if (data[0] !== 21) return null; // Hanya proses ASTERIX CAT 021

        const totalLength = (data[1] << 8) | data[2];
        if (data.length < totalLength || totalLength < 4) return null;

        const requested = normalizeCat021Edition(requestedEdition);

        // Mode eksplisit: hanya decode dengan versi yang dipilih sumber.
        if (requested !== 'auto') {
            return decodeCat021WithMap(
                data,
                totalLength,
                stationLat,
                stationLon,
                getEditionProfile(requested)
            );
        }

        // Mode auto: coba seluruh kandidat edisi lalu pilih skor terbaik.
        // 0.26-compat adalah fallback stream lama non-standar.
        const candidateKeys = ['0.26', '0.23', '2.1', '0.26-compat'];
        let best = null;
        let bestScore = -Infinity;
        for (const key of candidateKeys) {
            const res = decodeCat021WithMap(
                data,
                totalLength,
                stationLat,
                stationLon,
                CAT021_EDITION_PROFILES[key]
            );
            const score = scoreDecodeResult(res);
            const fewerUnknown = best && res.unknownItems.length < best.unknownItems.length;
            if (!best || score > bestScore || (score === bestScore && fewerUnknown)) {
                best = res;
                bestScore = score;
            }
        }
        return best;
    } catch (e) {
        return null;
    }
}

// ── Parser class ──────────────────────────────────────────────────────────────
class AsterixAdsbParser extends BaseParser {
    /**
     * opts:
     *   name      : nama station (e.g. "Surabaya")
     *   lat / lon : koordinat station
     *   sac       : SAC identifier (default dari ADSB_SAC_SIC map)
     *   sic       : SIC identifier (default dari ADSB_SAC_SIC map)
     *   equipt_id : ID equipment (prefix kode bandara mis. warr_xxx)
     *   multicast_ip   : multicast group IP
     *   multicast_port : multicast port
     *   timeout_ms: timeout (default 5000)
     */
    constructor(opts = {}) {
        super(opts);

        const resolvedStation = resolveAdsbStation(
            opts.name,
            opts.location,
            opts.station,
            opts.stationName,
            opts.equipt_id
        );

        this._name = (resolvedStation && resolvedStation.name)
            || opts.name
            || opts.location
            || opts.station
            || 'Unknown';
        this._lat = parseFloat(opts.lat) || 0;
        this._lon = parseFloat(opts.lon) || 0;
        this._hasSourceCoords = Number.isFinite(this._lat) && Number.isFinite(this._lon) &&
            (Math.abs(this._lat) > 0.001 || Math.abs(this._lon) > 0.001);
        const stationRef = (resolvedStation && ADSB_STATION_COORDS[resolvedStation.name]) || null;
        this._refLat = this._hasSourceCoords ? this._lat : (stationRef ? stationRef.lat : 0);
        this._refLon = this._hasSourceCoords ? this._lon : (stationRef ? stationRef.lon : 0);
        this._timeout = parseInt(opts.timeout_ms) || TIMEOUT_MS;
        this._retentionMs = parseInt(process.env.ADSB_TARGET_RETENTION_MS) || DEFAULT_TARGET_RETENTION_MS;

        const parserCfg = (opts.parser_config && typeof opts.parser_config === 'object') ? opts.parser_config : {};
        const rawEdition = opts.cat021_edition
            ?? opts.cat021Edition
            ?? opts.asterix_version
            ?? opts.cat021_version
            ?? parserCfg.cat021_edition
            ?? parserCfg.cat021Edition
            ?? parserCfg.asterix_version
            ?? parserCfg.version
            ?? process.env.ADSB_CAT021_EDITION
            ?? 'auto';
        this._cat021Edition = normalizeCat021Edition(rawEdition);
        const rawEditionLower = String(rawEdition || '').trim().toLowerCase();
        if (rawEditionLower && rawEditionLower !== 'auto' && this._cat021Edition === 'auto') {
            console.warn(`[ASTERIX] source=${this._name} cat021_edition tidak dikenal: "${rawEdition}" — memakai mode auto`);
        }

        const defaults = resolvedStation || { sac: 0, sic: 0 };
        this._sac = parseInt(opts.sac) || defaults.sac;
        this._sic = parseInt(opts.sic) || defaults.sic;
        this._mcastIp = opts.multicast_ip || '239.71.40.2';
        this._mcastPort = parseInt(opts.multicast_port) || 50000;

        this._lastData = null;
        this._lastSeen = null;
        this._connected = false;
        this._recentTargets = new Map();
        this._autoDetectedSacSicLogged = false;
        this._lastUnknownItemWarn = 0;
        this._lastInvalidLogAt = 0;
    }

    setFallbackCoords(lat, lon, name) {
        if (this._hasSourceCoords) return;
        const fLat = parseFloat(lat);
        const fLon = parseFloat(lon);
        if (!Number.isFinite(fLat) || !Number.isFinite(fLon) ||
            (Math.abs(fLat) < 0.001 && Math.abs(fLon) < 0.001)) return;
        this._lat = fLat;
        this._lon = fLon;
        this._refLat = fLat;
        this._refLon = fLon;
        if (name && (!this._name || this._name === 'Unknown')) {
            this._name = name;
        }
    }

    /**
     * Dipanggil oleh network_listener setiap kali ada UDP packet masuk.
     * rawData = Buffer — bisa dari station manapun.
     * Parser hanya proses packet yang SAC/SIC-nya cocok.
     */
    parse(rawData) {
        if (!rawData || rawData.length === 0) return null;

        const decoded = decodeCat021(
            rawData,
            this._refLat || this._lat,
            this._refLon || this._lon,
            this._cat021Edition
        );
        if (!decoded) return null;

        // Filter: hanya proses kalau SAC/SIC cocok dengan station ini.
        // Jika SAC/SIC belum diketahui (0/0) dan station tidak terdaftar, latch
        // dari packet pertama agar source tetap menerima data (dengan log).
        if (this._sac === 0 && this._sic === 0 && (decoded.sac || decoded.sic)) {
            this._sac = decoded.sac;
            this._sic = decoded.sic;
            if (!this._autoDetectedSacSicLogged) {
                this._autoDetectedSacSicLogged = true;
                console.warn(`[ASTERIX] source=${this._name} cat=021 SAC/SIC belum diset, auto-detect SAC=${this._sac} SIC=${this._sic}`);
            }
        }
        if (decoded.sac !== this._sac || decoded.sic !== this._sic) {
            return null; // bukan untuk station ini — abaikan
        }

        const now = Date.now();
        this._lastSeen = now;
        this._connected = true;

        if (!this._recentTargets) this._recentTargets = new Map();
        for (const t of decoded.targets) {
            if (!t || !t.id) continue;
            const prev = this._recentTargets.get(t.id) || {};
            const merged = {
                ...prev,
                ...t,
                icao: t.icao || prev.icao || null,
                callsign: t.callsign || prev.callsign || '',
                squawk: (t.squawk && t.squawk !== '—') ? t.squawk : (prev.squawk || '—'),
                fl: (t.fl !== null && t.fl !== undefined) ? t.fl : (prev.fl ?? null),
                alt: (t.alt !== null && t.alt !== undefined) ? t.alt : (prev.alt ?? null),
                speed: (t.speed !== null && t.speed !== undefined) ? t.speed : (prev.speed ?? null),
                ground_speed_kt: (t.ground_speed_kt !== null && t.ground_speed_kt !== undefined) ? t.ground_speed_kt : (prev.ground_speed_kt ?? null),
                heading: (t.heading !== null && t.heading !== undefined) ? t.heading : (prev.heading ?? null),
                track_angle: (t.track_angle !== null && t.track_angle !== undefined) ? t.track_angle : (prev.track_angle ?? null),
                source_type: 'adsb',
                last_seen: now
            };
            this._recentTargets.set(t.id, merged);
        }

        // Target tanpa posisi (mis. velocity-only report) tidak boleh menambah
        // target posisi baru, tetapi boleh memperbarui target yang sudah punya
        // posisi valid sebelumnya (posisi lama dipertahankan, bukan dikarang).
        if (Array.isArray(decoded.nullTargets)) {
            for (const t of decoded.nullTargets) {
                if (!t || !t.id) continue;
                const prev = this._recentTargets.get(t.id);
                if (!prev) continue;
                this._recentTargets.set(t.id, {
                    ...prev,
                    callsign: t.callsign || prev.callsign || '',
                    squawk: (t.squawk && t.squawk !== '—') ? t.squawk : prev.squawk,
                    fl: (t.fl !== null && t.fl !== undefined) ? t.fl : prev.fl,
                    alt: (t.alt !== null && t.alt !== undefined) ? t.alt : prev.alt,
                    speed: (t.speed !== null && t.speed !== undefined) ? t.speed : prev.speed,
                    ground_speed_kt: (t.ground_speed_kt !== null && t.ground_speed_kt !== undefined) ? t.ground_speed_kt : prev.ground_speed_kt,
                    heading: (t.heading !== null && t.heading !== undefined) ? t.heading : prev.heading,
                    track_angle: (t.track_angle !== null && t.track_angle !== undefined) ? t.track_angle : prev.track_angle,
                    source_type: 'adsb',
                    last_seen: now
                });
            }
        }

        // Bersihkan target > retention (default 30 detik)
        for (const [id, t] of this._recentTargets.entries()) {
            if (now - (t.last_seen || 0) > this._retentionMs) {
                this._recentTargets.delete(id);
            }
        }

        const snapshotTargets = Array.from(this._recentTargets.values());
        const withHdg = decoded.targets.filter(t => t.heading !== null && t.heading !== undefined).length;
        const withSpd = decoded.targets.filter(t => t.speed !== null && t.speed !== undefined).length;
        const sampleTarget = decoded.targets[0] || null;
        const sample = sampleTarget ? {
            icao: sampleTarget.icao,
            callsign: sampleTarget.callsign,
            lat: sampleTarget.lat,
            lon: sampleTarget.lon,
            alt: sampleTarget.alt,
            speed: sampleTarget.speed,
            heading: sampleTarget.heading
        } : null;

        const invalidTotal = decoded.invalidCoordCount || 0;
        console.log(`[ASTERIX] source=${this._name} cat=021 edition=${decoded.edition} version=${decoded.editionVersion || '—'} mode=${this._cat021Edition} records=${decoded.records} targets=${snapshotTargets.length} valid_coord=${decoded.targets.length} invalid_coord=${invalidTotal} null_coord=${decoded.nullCoordCount || 0} with_heading=${withHdg} with_speed=${withSpd} sample=${JSON.stringify(sample)}`);

        if (invalidTotal > 0) {
            // Log detail invalid target (reason + hex) — batasi 5 contoh per scan
            // agar tidak membanjiri log, tetapi tidak pernah menelan alasan.
            const maxDetails = 5;
            for (const inv of decoded.invalidTargets.slice(0, maxDetails)) {
                console.warn(`[ASTERIX] source=${this._name} cat=021 invalid_coord=1 reason=${inv.reason} hex=${inv.hex} decoded=${JSON.stringify(inv.decoded)}`);
            }
            if (decoded.invalidTargets.length > maxDetails) {
                const omitted = decoded.invalidTargets[maxDetails];
                console.warn(`[ASTERIX] source=${this._name} cat=021 invalid_coord=${decoded.invalidTargets.length} detail_truncated=${decoded.invalidTargets.length - maxDetails} reasons=${JSON.stringify(decoded.invalidTargets.reduce((acc, x) => { acc[x.reason] = (acc[x.reason] || 0) + 1; return acc; }, {}))} sample_hex=${omitted ? omitted.hex : ''}`);
            }
        }
        if (decoded.unknownItems && decoded.unknownItems.length > 0) {
            const unknownUnique = Array.from(new Set(decoded.unknownItems));
            console.warn(`[ASTERIX] source=${this._name} cat=021 edition=${decoded.edition} unknown_items=${unknownUnique.join(',')} records=${decoded.records}`);
        }

        this._lastData = {
            station:         this._name,
            sac:             this._sac,
            sic:             this._sic,
            radar_id:        `${String(this._sac).padStart(3, '0')}/${String(this._sic).padStart(3, '0')}`,
            multicast_ip:    this._mcastIp,
            multicast_port:  String(this._mcastPort),
            lat:             this._lat,
            lon:             this._lon,
            last_cat021:     new Date().toISOString(),
            data_source:     'asterix_cat021',
            source_type:     'adsb',
            cat021_edition:  decoded.edition,
            cat021_edition_version: decoded.editionVersion || null,
            cat021_edition_mode: this._cat021Edition,
            cat021_edition_profile: decoded.editionProfile || 'standard',
            target_count:    snapshotTargets.length,
            targets:         snapshotTargets,
            targets_detail:  snapshotTargets,
            invalid_coord:   invalidTotal,
            null_coord:      decoded.nullCoordCount || 0,
        };

        return this._buildResult();
    }

    _buildResult() {
        // Cek stale
        if (this._lastSeen && (Date.now() - this._lastSeen) > this._timeout) {
            this._connected = false;
        }

        const status = this._connected ? 'Normal' : 'Disconnect';
        const targets = this._lastData ? this._lastData.targets.map(t => ({ ...t })) : [];

        return {
            success: this._connected,
            status,
            data: {
                connectivity:    this._connected ? 'Connected' : 'Disconnected',
                station:         this._name,
                sac:             String(this._sac),
                sic:             String(this._sic),
                radar_id:        `${String(this._sac).padStart(3, '0')}/${String(this._sic).padStart(3, '0')}`,
                multicast_ip:    this._mcastIp,
                multicast_port:  String(this._mcastPort),
                lat:             this._lastData ? String(this._lastData.lat) : String(this._lat),
                lon:             this._lastData ? String(this._lastData.lon) : String(this._lon),
                source_type:     'adsb',
                target_count:    String(targets.length),
                targets_list:    targets.map(t => t.id || t.icao || t.callsign || 'UNKNOWN').join(', '),
                targets_detail:  targets,
                last_cat021:     this._lastData ? this._lastData.last_cat021 : '—',
                data_source:     'asterix_cat021',
                cat021_edition:  this._lastData ? this._lastData.cat021_edition : null,
                cat021_edition_version: this._lastData ? this._lastData.cat021_edition_version : null,
                cat021_edition_mode: this._cat021Edition,
                cat021_edition_profile: this._lastData ? this._lastData.cat021_edition_profile : null,
                invalid_coord:   this._lastData ? this._lastData.invalid_coord : 0,
                null_coord:      this._lastData ? this._lastData.null_coord : 0,
            },
            alarms:          [],
            warnings:        [],
            triggeredParams: [],
            timestamp:       new Date().toISOString(),
        };
    }

    checkTimeout() {
        if (this._lastSeen && (Date.now() - this._lastSeen) > this._timeout) {
            if (this._connected) {
                this._connected = false;
                return this._buildResult();
            }
        }
        return null;
    }

    reset() {
        this._lastData = null;
        this._lastSeen = null;
        this._connected = false;
        this._recentTargets.clear();
    }
}

module.exports = AsterixAdsbParser;
module.exports.SIC_TO_STATION = SIC_TO_STATION;
module.exports.ADSB_SAC_SIC = ADSB_SAC_SIC;
module.exports.ADSB_STATION_ALIASES = ADSB_STATION_ALIASES;
module.exports.ADSB_STATION_COORDS = ADSB_STATION_COORDS;
module.exports._internal = {
    decodeCat021,
    decodeCat021WithMap,
    parseCat021Record,
    decode6BitString,
    isValidIndonesiaCoord,
    classifyTargetPosition,
    resolveAdsbStation,
    scoreDecodeResult,
    CAT021_ITEMS_ED023,
    CAT021_ITEMS_ED026,
    CAT021_ITEMS_ED21,
    CAT021_EDITION_PROFILES,
    normalizeCat021Edition,
    getEditionProfile,
};
