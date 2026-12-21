/**
 * asterix_adsb.js — Parser ASTERIX CAT021 untuk ADS-B
 * AirNav Indonesia — Papua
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

// ── SAC/SIC map sesuai backup_radar_receiver.py ───────────────────────────────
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
    'Surabaya':  { sac: 32, sic: 157 }, // Ditambahkan dari file adsb sby.pcapng
};

// Reverse lookup SIC → station name
const SIC_TO_STATION = {};
for (const [name, ids] of Object.entries(ADSB_SAC_SIC)) {
    SIC_TO_STATION[ids.sic] = name;
}

// Urutan item FSPEC CAT021 Edisi 0.23 / 0.26 (stream live ADS-B Papua).
const CAT021_ITEMS_ED026 = [
    ['010', '040', '030', '130', '080', '140', '090'],
    ['210', '230', '145', '150', '151', '152', '155'],
    ['157', '160', '165', '170', '095', '032', '200'],
    ['020', '220', '146', '148', '110', '070', '131']
];

// Urutan item FSPEC CAT021 Edisi 2.1 (standar terbaru).
const CAT021_ITEMS_ED21 = [
    ['010', '040', '161', '015', '071', '130', '131'],
    ['072', '150', '151', '080', '073', '074', '075'],
    ['076', '140', '090', '210', '070', '230', '145'],
    ['152', '200', '155', '157', '160', '165', '077'],
    ['170', '020', '220', '146', '148', '110', '016'],
    ['008', '271', '132', '250', '260', '400', '295']
];

function decode6BitString(bytes) {
    const chars = ' ???????????????' +
        ' 0123456789?????' +
        '?ABCDEFGHIJKLMNOP' +
        'QRSTUVWXYZ??????';
    let str = '';
    let bitBuffer = 0;
    let bitCount = 0;
    for (const b of bytes) {
        bitBuffer = (bitBuffer << 8) | b;
        bitCount += 8;
        while (bitCount >= 6) {
            bitCount -= 6;
            const code = (bitBuffer >> bitCount) & 0x3F;
            const ch = chars[code] || '';
            if (ch && ch !== '?') str += ch;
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

// ── CAT021 Decoder (Position, velocity, identity) ────────────────────────────
function parseCat021Record(data, offset, totalLength, stationLat, stationLon, itemMap = CAT021_ITEMS_ED026) {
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
        const names = itemMap[byteIndex] || [];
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

    for (const item of items) {
        if (offset >= totalLength) break;
        try {
            switch (item) {
                case '010':
                    if (offset + 2 <= totalLength) {
                        target.sac = data[offset];
                        target.sic = data[offset + 1];
                    }
                    offset += 2;
                    break;
                case '040': {
                    let ext = true;
                    while (ext && offset < totalLength) ext = (data[offset++] & 0x01) !== 0;
                    break;
                }
                case '161':
                    if (offset + 2 <= totalLength) target.track_number = (data[offset] << 8) | data[offset + 1];
                    offset += 2;
                    break;
                case '015':
                    offset += 1;
                    break;
                case '030':
                case '071':
                    if (offset + 3 <= totalLength) {
                        const raw = (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
                        target.time_of_day = Number((raw / 128).toFixed(3));
                    }
                    offset += 3;
                    break;
                case '130':
                    if (offset + 6 <= totalLength) {
                        const latRaw = readSigned24(data, offset);
                        const lonRaw = readSigned24(data, offset + 3);
                        target.lat = Number((latRaw * 180 / 8388608).toFixed(6));
                        target.lon = Number((lonRaw * 180 / 8388608).toFixed(6));
                    }
                    offset += 6;
                    break;
                case '131':
                    if (offset + 8 <= totalLength) {
                        const latRaw = data.readInt32BE(offset);
                        const lonRaw = data.readInt32BE(offset + 4);
                        target.lat = Number((latRaw * 180 / 1073741824).toFixed(6));
                        target.lon = Number((lonRaw * 180 / 1073741824).toFixed(6));
                    }
                    offset += 8;
                    break;
                case '072':
                case '073':
                case '075':
                case '077':
                    offset += 3;
                    break;
                case '074':
                case '076':
                    offset += 4;
                    break;
                case '150':
                case '151':
                    offset += 2;
                    break;
                case '080':
                    if (offset + 3 <= totalLength) {
                        target.icao = ((data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2])
                            .toString(16).toUpperCase().padStart(6, '0');
                    }
                    offset += 3;
                    break;
                case '140':
                    if (offset + 2 <= totalLength) {
                        const raw = data.readInt16BE(offset);
                        target.alt = Number((raw * 6.25).toFixed(0));
                    }
                    offset += 2;
                    break;
                case '090': {
                    let ext = true;
                    while (ext && offset < totalLength) ext = (data[offset++] & 0x01) !== 0;
                    break;
                }
                case '210':
                    offset += 1;
                    break;
                case '070':
                    if (offset + 2 <= totalLength) {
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
                    offset += 2;
                    break;
                case '145':
                    if (offset + 2 <= totalLength) {
                        const raw = data.readInt16BE(offset);
                        target.fl = Number((raw * 0.25).toFixed(0));
                        target.alt = Math.round(target.fl * 100);
                    }
                    offset += 2;
                    break;
                case '152':
                    if (offset + 2 <= totalLength) {
                        target.magnetic_heading = Number((data.readUInt16BE(offset) * 360 / 65536).toFixed(1));
                    }
                    offset += 2;
                    break;
                case '200':
                    offset += 1;
                    break;
                case '155':
                case '157':
                    offset += 2;
                    break;
                case '160':
                    if (offset + 4 <= totalLength) {
                        const gsRaw = data.readUInt16BE(offset);
                        const hdgRaw = data.readUInt16BE(offset + 2);
                        target.ground_speed_kt = Number((gsRaw * (3600 / 16384)).toFixed(1));
                        target.speed = target.ground_speed_kt;
                        target.track_angle = Number((hdgRaw * 360 / 65536).toFixed(1));
                        target.heading = target.track_angle;
                    }
                    offset += 4;
                    break;
                case '165':
                    offset += 2;
                    break;
                case '170':
                    if (offset + 6 <= totalLength) {
                        target.callsign = decode6BitString(data.subarray(offset, offset + 6));
                    }
                    offset += 6;
                    break;
                case '020':
                    offset += 1;
                    break;
                case '220': {
                    // MET Information: spec byte + optional fixed fields.
                    const spec = data[offset++] || 0;
                    if (spec & 0x80) offset += 2; // wind speed
                    if (spec & 0x40) offset += 2; // wind direction
                    if (spec & 0x20) offset += 2; // temperature
                    if (spec & 0x10) offset += 1; // turbulence
                    // Extension MET tidak umum; hentikan record agar offset tidak salah.
                    if (spec & 0x01) return { target: target.id ? target : null, nextOffset: totalLength };
                    break;
                }
                case '146':
                case '148':
                    offset += 2;
                    break;
                case '110': {
                    const nc = offset + 1 < totalLength ? data[offset + 1] : 0;
                    offset += 2;
                    if (nc > 0 && offset < totalLength) {
                        const rep = data[offset++];
                        offset += rep * 15;
                    }
                    break;
                }
                case '016':
                case '008':
                case '132':
                case '400':
                    offset += 1;
                    break;
                case '271': {
                    const first = data[offset++] || 0;
                    if (first & 0x01) return { target: target.id ? target : null, nextOffset: totalLength };
                    break;
                }
                case '250': {
                    if (offset < totalLength) {
                        const rep = data[offset++];
                        offset += rep * 8;
                    }
                    break;
                }
                case '260':
                    offset += 7;
                    break;
                case '295': {
                    let ext = true;
                    while (ext && offset < totalLength) ext = (data[offset++] & 0x01) !== 0;
                    break;
                }
                default:
                    return { target: target.id ? target : null, nextOffset: totalLength };
            }
        } catch (itemError) {
            return { target: target.id ? target : null, nextOffset: totalLength };
        }
    }

    if (!target.heading && target.magnetic_heading !== null) {
        target.heading = target.magnetic_heading;
        target.track_angle = target.magnetic_heading;
    }
    target.id = target.icao || target.callsign || (target.squawk !== '—' ? `SQ${target.squawk}` : '');
    if (Number.isFinite(Number(stationLat)) && Number.isFinite(Number(stationLon)) &&
        target.lat !== null && target.lon !== null) {
        target.range_nm = Number(distanceNm(stationLat, stationLon, target.lat, target.lon).toFixed(2));
        target.azimuth_deg = Number(bearingDeg(stationLat, stationLon, target.lat, target.lon).toFixed(1));
    }

    return {
        target: target.id ? target : null,
        nextOffset: offset,
        sac: target.sac,
        sic: target.sic
    };
}

function isValidIndonesiaCoord(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    return lat >= -20 && lat <= 15 && lon >= 85 && lon <= 155;
}

function decodeCat021WithMap(data, totalLength, stationLat, stationLon, itemMap) {
    const targets = [];
    let invalidCoordCount = 0;
    let sac = 0;
    let sic = 0;
    let offset = 3;

    while (offset < totalLength) {
        const parsed = parseCat021Record(data, offset, totalLength, stationLat, stationLon, itemMap);
        if (!parsed) break;
        if (parsed.target) {
            if (parsed.target.lat !== null && parsed.target.lon !== null && !isValidIndonesiaCoord(parsed.target.lat, parsed.target.lon)) {
                invalidCoordCount++;
            } else {
                targets.push(parsed.target);
            }
        }
        if (sac === 0 && parsed.sac !== null && parsed.sac !== undefined) sac = parsed.sac;
        if (sic === 0 && parsed.sic !== null && parsed.sic !== undefined) sic = parsed.sic;
        if (!Number.isFinite(parsed.nextOffset) || parsed.nextOffset <= offset) break;
        offset = parsed.nextOffset;
    }

    return { sac, sic, targets, invalidCoordCount };
}

function decodeCat021(data, stationLat = null, stationLon = null) {
    try {
        if (!data || data.length < 4) return null;
        if (data[0] !== 21) return null; // Hanya proses ASTERIX CAT 021

        const totalLength = (data[1] << 8) | data[2];
        if (data.length < totalLength || totalLength < 4) return null;

        // Coba Edisi 0.23/0.26 terlebih dahulu, lalu fallback ke Edisi 2.1 jika hasilnya lebih baik
        const res026 = decodeCat021WithMap(data, totalLength, stationLat, stationLon, CAT021_ITEMS_ED026);
        if (res026.targets.length > 0 && res026.invalidCoordCount === 0) {
            return res026;
        }

        const res21 = decodeCat021WithMap(data, totalLength, stationLat, stationLon, CAT021_ITEMS_ED21);
        if (res21.targets.length > res026.targets.length) {
            return res21;
        }

        return res026;
    } catch (e) {
        return null;
    }
}

// ── Parser class ──────────────────────────────────────────────────────────────
class AsterixAdsbParser extends BaseParser {
    /**
     * opts:
     *   name      : nama station (e.g. "Sentani")
     *   lat / lon : koordinat station
     *   sac       : SAC identifier (default dari ADSB_SAC_SIC map)
     *   sic       : SIC identifier (default dari ADSB_SAC_SIC map)
     *   multicast_ip   : multicast group IP
     *   multicast_port : multicast port
     *   timeout_ms: timeout (default 5000)
     */
    constructor(opts = {}) {
        super(opts);
        this._name    = opts.name    || opts.location || 'Unknown';
        this._lat     = parseFloat(opts.lat) || 0;
        this._lon     = parseFloat(opts.lon) || 0;
        this._timeout = parseInt(opts.timeout_ms) || TIMEOUT_MS;

        // SAC/SIC dari config atau dari map
        const defaults = ADSB_SAC_SIC[this._name] || { sac: 0, sic: 0 };
        this._sac  = parseInt(opts.sac)  || defaults.sac;
        this._sic  = parseInt(opts.sic)  || defaults.sic;
        this._mcastIp   = opts.multicast_ip   || '239.71.40.2';
        this._mcastPort = parseInt(opts.multicast_port) || 50000;

        this._lastData  = null;
        this._lastSeen  = null;
        this._connected = false;
        this._recentTargets = new Map();
    }

    /**
     * Dipanggil oleh network_listener setiap kali ada UDP packet masuk.
     * rawData = Buffer — bisa dari station manapun.
     * Parser hanya proses packet yang SAC/SIC-nya cocok.
     */
    parse(rawData) {
        if (!rawData || rawData.length === 0) return null;

        // Decode minimal untuk cek SAC/SIC
        const decoded = decodeCat021(rawData, this._lat, this._lon);
        if (!decoded) return null;

        // Filter: hanya proses kalau SAC/SIC cocok dengan station ini
        if (decoded.sac !== this._sac || decoded.sic !== this._sic) {
            return null; // bukan untuk station ini — abaikan
        }

        const now = Date.now();
        this._lastSeen  = now;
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

        // Bersihkan target > 30 detik
        for (const [id, t] of this._recentTargets.entries()) {
            if (now - (t.last_seen || 0) > 30000) {
                this._recentTargets.delete(id);
            }
        }

        const snapshotTargets = Array.from(this._recentTargets.values());
        const withHdg = decoded.targets.filter(t => t.heading !== null && t.heading !== undefined).length;
        const withSpd = decoded.targets.filter(t => t.speed !== null && t.speed !== undefined).length;
        const sample = decoded.targets[0] ? { icao: decoded.targets[0].icao, lat: decoded.targets[0].lat, lon: decoded.targets[0].lon, alt: decoded.targets[0].alt, speed: decoded.targets[0].speed, heading: decoded.targets[0].heading } : null;
        if (decoded.invalidCoordCount > 0) {
            console.warn(`[ASTERIX] source=${this._name} cat=021 invalid_coord=${decoded.invalidCoordCount} sample_hex=${rawData.slice(0, 32).toString('hex')}`);
        }
        console.log(`[ASTERIX] source=${this._name} cat=021 records=${decoded.targets.length + (decoded.invalidCoordCount || 0)} targets=${snapshotTargets.length} valid_coord=${decoded.targets.length} invalid_coord=${decoded.invalidCoordCount || 0} with_heading=${withHdg} with_speed=${withSpd} sample=${JSON.stringify(sample)}`);

        this._lastData  = {
            station:         this._name,
            sac:             this._sac,
            sic:             this._sic,
            radar_id:        `${String(this._sac).padStart(3,'0')}/${String(this._sic).padStart(3,'0')}`,
            multicast_ip:    this._mcastIp,
            multicast_port:  String(this._mcastPort),
            lat:             this._lat,
            lon:             this._lon,
            last_cat021:     new Date().toISOString(),
            data_source:     'asterix_cat021',
            target_count:    snapshotTargets.length,
            targets:         snapshotTargets,
            targets_detail:  snapshotTargets
        };

        return this._buildResult();
    }

    _buildResult() {
        // Cek stale
        if (this._lastSeen && (Date.now() - this._lastSeen) > this._timeout) {
            this._connected = false;
        }

        const status = this._connected ? 'Normal' : 'Disconnect';

        return {
            success: this._connected,
            status,
            data: {
                connectivity:    this._connected ? 'Connected' : 'Disconnected',
                station:         this._name,
                sac:             String(this._sac),
                sic:             String(this._sic),
                radar_id:        `${String(this._sac).padStart(3,'0')}/${String(this._sic).padStart(3,'0')}`,
                multicast_ip:    this._mcastIp,
                multicast_port:  String(this._mcastPort),
                lat:             this._lastData ? String(this._lastData.lat) : String(this._lat),
                lon:             this._lastData ? String(this._lastData.lon) : String(this._lon),
                target_count:    this._lastData ? String(this._lastData.target_count) : '0',
                targets_list:    this._lastData
                    ? this._lastData.targets.map(t => t.id || t.icao || t.callsign || 'UNKNOWN').join(', ')
                    : '',
                targets_detail:  this._lastData ? this._lastData.targets : [],
                last_cat021:     this._lastData ? this._lastData.last_cat021 : '—',
                data_source:     'asterix_cat021',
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
        this._lastData  = null;
        this._lastSeen  = null;
        this._connected = false;
    }
}

module.exports = AsterixAdsbParser;
module.exports.SIC_TO_STATION = SIC_TO_STATION;
module.exports.ADSB_SAC_SIC   = ADSB_SAC_SIC;
