const BaseParser = require('./base');

/**
 * ILS GlidePath Parser — Thales 421
 * AirNav Indonesia · Sentani Airport (WAJJ)
 *
 * Source  : IP 192.168.50.160  Port 950  (Moxa NPort TCP)
 * Protocol: Binary stream, PKT_C = 92 bytes
 *
 * Sync: byte[0]=0x11, byte[1]=0x8D, byte[3]=0x0C  (byte[2] varies)
 * byte[2]:  bit7=Remote mode, bit6=TX1 MAIN flag
 *   0x40 = Local/TX1 MAIN
 *   0x80 = Remote/TX2 MAIN
 *   0xC0 = Remote/TX1 MAIN
 *
 * byte[4]: 0x00=TX1 data, 0x10=TX2 data
 *
 * Parameters float32 LE:
 *   off=15 RF_POWER    CRS Pos. RF Level   %
 *   off=19 DDM_COURSE  CRS Pos. DDM        raw×100=%
 *   off=23 CARRIER_PWR CRS Pos. SDM        %
 *   off=31 CSB_POWER   CRS Width RF Level  %
 *   off=35 DDM_CLR     CRS Width DDM       raw×100=%
 *   off=39 SBO_POWER   CRS Width SDM       %
 *   off=43 CLR_POWER   CLR Width RF Level  %
 *   off=47 CLR_DDM     CLR Width DDM       raw×100=%
 *   off=51 CLR_SDM     CLR Width SDM       %
 *   off=57 RF_OUT      Nearfield Pos. RF   %
 *   off=61 DDM_MON     Nearfield Pos. DDM  raw×100=%
 *   off=65 MON_POWER   Monitor Power       %
 *   off=66 GP_ANGLE    GP Angle            °  (~3.041 RWY24 WAJJ)
 */

const PKT_C_SIZE = 80;

// Protokol Mandiri Thales 421 (Hasil Sniffing PCAP ADRACS — CRC-16/X.25)
const TRIGGER_SEND = Buffer.from([0x0B, 0x00, 0xF9, 0x06]); // ACK / trigger legacy
const HBEAT_RECV = Buffer.from([0x13, 0x00, 0xF8, 0x06]); // Heartbeat dari device
const HBEAT_REPLY = Buffer.from([0x13, 0x00, 0xF9, 0x06]); // Balasan heartbeat kita ke device

function crc16X25(buf) {
    let crc = 0xFFFF;
    for (let i = 0; i < buf.length; i++) {
        crc ^= buf[i];
        for (let j = 0; j < 8; j++) {
            crc = (crc & 0x0001) ? ((crc >>> 1) ^ 0x8408) : (crc >>> 1);
        }
    }
    return (~crc) & 0xFFFF;
}

function buildThalesFrame(bodyBytes) {
    const body = Buffer.from(bodyBytes);
    const crc = crc16X25(body);
    const out = Buffer.alloc(body.length + 2);
    body.copy(out, 0);
    out.writeUInt16LE(crc, body.length);
    return out;
}

function isPktCSync(buf, i) {
    // Thales 421 GP Telemetry frame: 11 8D [Flag] 01
    // Subtype 0x01 berisi seluruh parameter float32 pengukuran sinyal ILS GP
    return i + 3 < buf.length &&
        buf[i] === 0x11 && buf[i + 1] === 0x8D && buf[i + 3] === 0x01;
}

// Pemetaan Telemetri Thales GP 421 berdasarkan referensi jendela ADRACS fisik:
// Jendela Executive Measurement:
// - CRS Pos. RF Level (~99.4%)
// - CRS Pos. DDM (-0.8%)
// - CRS Pos. SDM (~73.7%)
// - CRS Width RF Level (~97.3%)
// - CRS Width DDM (16.0%)
// - CRS Width SDM (~73.7%)
// - CLR Width RF Level (~110.4%)
// - CLR Width DDM (29.8%)
// - CLR Width SDM (~79.6%)
const EXEC_OFFSETS = {
    RF_POWER:    52, // CRS Pos. RF Level = 99.4 %
    DDM_COURSE:  56, // CRS Pos. DDM (raw*100) = -0.77 % -> -0.8%
    CARRIER_PWR: 60, // CRS Pos. SDM = 73.9 % -> 73.7%
    CSB_POWER:   68, // CRS Width RF Level = 97.2 % -> 97.3%
    DDM_CLR:     72, // CRS Width DDM (raw*100) = 16.06 % -> 16.0%
    SBO_POWER:   76, // CRS Width SDM = 73.9 % -> 73.7%
    CLR_POWER:   80, // CLR Width RF Level = 110.3 % -> 110.4%
    CLR_DDM:     84, // CLR Width DDM (raw*100) = 29.85 % -> 29.8%
    CLR_SDM:     88, // CLR Width SDM = 79.6 %
};

// Jendela Standby Measurement:
// - CRS CSB1 RF Level (~105.7% - 105.8%) -> offset 52
// - CRS CSB1 DDM (-12.4%) -> offset 56 (raw -0.124 * 100)
// - CRS CSB1 SDM (~79.9%) -> offset 60
// - CRS Width RF Level (~98.3% - 98.4%) -> offset 66
// - CRS Width DDM (19.2%) -> offset 70 (raw 0.192 * 100)
// - CRS Width SDM (~80.8%) -> offset 74
// - CLR Width RF Level (~99.9% - 100.4%) -> offset 78
// - CLR Width DDM (30.1% - 30.5%) -> offset 82 (raw 0.301 - 0.305 * 100)
// - CLR Width SDM (~77.1% - 77.5%) -> offset 86
const STBY_OFFSETS = {
    CSB1_RF:     52, // CRS CSB1 RF Level = 105.8 %
    CSB1_DDM:    56, // CRS CSB1 DDM (raw*100) = -12.4 %
    CSB1_SDM:    60, // CRS CSB1 SDM = 79.9 %
    WIDTH_RF:    66, // CRS Width RF Level = 98.3 %
    WIDTH_DDM:   70, // CRS Width DDM (raw*100) = 19.2 %
    WIDTH_SDM:   74, // CRS Width SDM = 80.9 %
    CLR_RF:      78, // CLR Width RF Level = 100.3 %
    CLR_DDM:     82, // CLR Width DDM (raw*100) = 30.46 %
    CLR_SDM:     86, // CLR Width SDM = 77.5 %
};

const DDM_X100 = new Set(['DDM_COURSE', 'DDM_CLR', 'CLR_DDM', 'CSB1_DDM', 'WIDTH_DDM', 'CLR_DDM']);

// Batas klasifikasi frame Subtype 0x01 (Byte4 0x40).
// Sebelumnya jendela Standby memakai |val52 - 105.8| < 6.0 (≈99.8–111.8 %) sehingga
// tumpang tindih dengan Executive (85–102 %): Executive dengan RF 100–102 % salah
// dibaca sebagai Standby (dan sebaliknya). Jendela kini dipisah dan zona abu-abu
// 102–103 % diputuskan lewat CSB1 DDM (standby teramati ≈ -12.4 %).
const GP_EXEC_RF_MIN = 85.0;    // CRS Pos. RF Level executive teramati ~99.4 %
const GP_EXEC_RF_MAX = 102.0;
const GP_STBY_RF_MIN = 103.0;   // CSB1 RF Level standby teramati 105.7–105.8 %
const GP_STBY_RF_MAX = 112.0;
const GP_STBY_DDM_MAX = -6.0;   // CSB1 DDM standby teramati ≈ -12.4 %

// Toleransi umur cache (lihat catatan di ils_llz_thales421.js)
const EXEC_STALE_MS = 30000;
const STBY_STALE_MS = 120000;
const PS_STALE_MS   = 120000;

const PASSIVE_TIMEOUT = 4000;

function readFloat(buf, offset) {
    try {
        if (offset + 4 > buf.length) return null;
        const v = buf.readFloatLE(offset);
        return (isFinite(v) && Math.abs(v) < 1e6) ? v : null;
    } catch (e) { return null; }
}

/**
 * Gabungkan pembacaan baru ke cache lama tanpa menghapus parameter yang belum
 * terbaca pada frame terbaru (mis. frame terpotong saat switchover TX).
 */
function mergeParams(existing, incoming, overwrite) {
    const merged = { ...(existing || {}) };
    for (const [k, v] of Object.entries(incoming)) {
        if (v === null || v === undefined) continue;
        if (overwrite || merged[k] === undefined || merged[k] === null) merged[k] = v;
    }
    return merged;
}

/**
 * Gabungkan MON 1 dan MON 2 secara simetris. Nilai milik monitor itu sendiri selalu
 * diprioritaskan; parameter yang kosong diisi dari monitor pasangannya sehingga
 * tidak ada kolom kosong saat perangkat hanya mengalirkan salah satu monitor.
 */
function mergeMirror(primary, fallback) {
    const p = primary || {};
    const f = fallback || {};
    const out = {};
    for (const key of new Set([...Object.keys(p), ...Object.keys(f)])) {
        if (p[key] !== undefined && p[key] !== null) out[key] = p[key];
        else if (f[key] !== undefined && f[key] !== null) out[key] = f[key];
    }
    return out;
}

function decodeLegacyGpMeasurement(pkt, channel, txMain, txStby, isRemote) {
    const val52 = readFloat(pkt, 52);
    if (val52 === null) return null;

    const ddm56 = readFloat(pkt, 56);
    const ddm56Pct = ddm56 !== null ? ddm56 * 100 : null;

    // Bedakan paket STANDBY (val52 ~105.8%) vs EXECUTIVE (val52 ~99.4%)
    const isStandbyFrame =
        (val52 >= GP_STBY_RF_MIN && val52 <= GP_STBY_RF_MAX) ||
        (val52 > GP_EXEC_RF_MAX && val52 < GP_STBY_RF_MIN &&
            ddm56Pct !== null && ddm56Pct <= GP_STBY_DDM_MAX);

    if (isStandbyFrame) {
        const params = {};
        for (const [key, off] of Object.entries(STBY_OFFSETS)) {
            let val = readFloat(pkt, off);
            if (val === null) continue;
            val = DDM_X100.has(key) ? parseFloat((val * 100).toFixed(2)) : parseFloat(val.toFixed(2));
            params[key] = val;
        }
        return {
            type: 'STANDBY_DATA',
            frameLen: 92,
            channel,
            tx_main: txMain,
            tx_stby: txStby,
            is_remote: isRemote,
            params
        };
    }

    if (val52 >= GP_EXEC_RF_MIN && val52 <= GP_EXEC_RF_MAX) {
        const params = {};
        for (const [key, off] of Object.entries(EXEC_OFFSETS)) {
            let val = readFloat(pkt, off);
            if (val === null) continue;
            val = DDM_X100.has(key) ? parseFloat((val * 100).toFixed(2)) : parseFloat(val.toFixed(2));
            params[key] = val;
        }
        return {
            type: 'EXECUTIVE_DATA',
            frameLen: 92,
            channel,
            tx_main: txMain,
            tx_stby: txStby,
            is_remote: isRemote,
            params
        };
    }

    return null;
}

function decodePktC(pkt) {
    if (!pkt || pkt.length < 55) return null;
    if (pkt[0] !== 0x11 || pkt[1] !== 0x8D) return null;

    const byte2 = pkt[2];
    const subtype = pkt[3];
    const byte4 = pkt[4];

    const isRemote = !!(byte2 & 0x80);
    const tx1IsMain = !!(byte2 & 0x40);
    const txMain = tx1IsMain ? 'TX1' : 'TX2';
    const txStby = tx1IsMain ? 'TX2' : 'TX1';

    // 1. Frame Subtype 0x0C membawa telemetri EXECUTIVE MEASUREMENT (CRS Pos, CRS Width, CLR Width, GP ANGLE)
    if (subtype === 0x0C) {
        const angle = readFloat(pkt, 66);
        const rfPos = readFloat(pkt, 15);
        const ddmPos = readFloat(pkt, 19);
        const sdmPos = readFloat(pkt, 23);
        const rfWidth = readFloat(pkt, 31);
        const ddmWidth = readFloat(pkt, 35);
        const sdmWidth = readFloat(pkt, 39);
        const rfClr = readFloat(pkt, 43);
        const ddmClr = readFloat(pkt, 47);
        const sdmClr = readFloat(pkt, 51);

        // Nearfield Pos (RF, DDM, SDM) dan CRS/CLR RF Frequency (Hz)
        const rfNf = readFloat(pkt, 57);
        const ddmNf = readFloat(pkt, 61);
        const sdmNf = readFloat(pkt, 65);
        let freqHz = null;
        try {
            if (pkt.length >= 71) {
                const f = pkt.readUInt16LE(69);
                if (f >= 7900 && f <= 8100) freqHz = f;
            }
        } catch (e) {}

        const params = {};
        if (rfPos !== null && rfPos > 50.0 && rfPos < 150.0) params.RF_POWER = parseFloat(rfPos.toFixed(2));
        if (ddmPos !== null) params.DDM_COURSE = parseFloat((ddmPos * 100).toFixed(2));
        if (sdmPos !== null) params.CARRIER_PWR = parseFloat(sdmPos.toFixed(2));
        if (angle !== null && angle >= 2.0 && angle <= 4.0) params.GP_ANGLE = parseFloat(angle.toFixed(3));
        if (rfWidth !== null) params.CSB_POWER = parseFloat(rfWidth.toFixed(2));
        if (ddmWidth !== null) params.DDM_CLR = parseFloat((ddmWidth * 100).toFixed(2));
        if (sdmWidth !== null) params.SBO_POWER = parseFloat(sdmWidth.toFixed(2));
        if (rfClr !== null) params.CLR_POWER = parseFloat(rfClr.toFixed(2));
        if (ddmClr !== null) params.CLR_DDM = parseFloat((ddmClr * 100).toFixed(2));
        if (sdmClr !== null) params.CLR_SDM = parseFloat(sdmClr.toFixed(2));

        if (rfNf !== null && rfNf > 50.0 && rfNf < 150.0) params.NF_RF = parseFloat(rfNf.toFixed(2));
        if (ddmNf !== null) params.NF_DDM = parseFloat((ddmNf * 100).toFixed(2));
        if (sdmNf !== null) params.NF_SDM = parseFloat(sdmNf.toFixed(2));
        params.FREQ_HZ = freqHz || 8000;

        if (Object.keys(params).length > 0) {
            return {
                type: 'EXECUTIVE_DATA',
                tx_main: tx1IsMain ? 'TX1' : 'TX2',
                tx_stby: tx1IsMain ? 'TX2' : 'TX1',
                channel: byte4 === 0x10 ? 'MON2' : 'MON1',
                is_remote: isRemote,
                params
            };
        }
        return null;
    }

    // 2. Frame Subtype 0x01 (Byte4 0x40/0x00 = MON1, 0x10 = MON2): telemetri RF legacy.
    //    Menerima juga respons polling ACTIVE (byte4 0x00/0x10) selain stream PASSIVE 0x40.
    if (subtype === 0x01 && (byte4 === 0x40 || byte4 === 0x00 || byte4 === 0x10)) {
        const channel = (byte4 === 0x10) ? 'MON2' : 'MON1';
        const legacy = decodeLegacyGpMeasurement(pkt, channel, txMain, txStby, isRemote);
        if (legacy) return legacy;
    }

    // 3. Frame Subtype 0x0E:
    //    - Respons polling Standby MON 1/MON 2 (byte4 0x00/0x10/0x40) memakai layout legacy 52+
    //    - Varian byte4 0xA4 memakai layout lama offset 80+ (Executive MON2)
    if (subtype === 0x0E) {
        if (byte4 !== 0xA4) {
            const channel = (byte4 === 0x10) ? 'MON2' : 'MON1';
            const legacy = decodeLegacyGpMeasurement(pkt, channel, txMain, txStby, isRemote);
            if (legacy) return legacy;
        }

        if (byte4 === 0xA4) {
            const val80 = readFloat(pkt, 80);
            if (val80 !== null && val80 >= 80.0 && val80 <= 120.0) {
                const params = {
                    RF_POWER: parseFloat(val80.toFixed(2))
                };
                const f84 = readFloat(pkt, 84);
                if (f84 !== null) params.DDM_COURSE = parseFloat((f84 * 100).toFixed(2));
                const f88 = readFloat(pkt, 88);
                if (f88 !== null) params.CARRIER_PWR = parseFloat(f88.toFixed(2));

                return {
                    type: 'EXECUTIVE_DATA',
                    frameLen: 92,
                    channel: 'MON2',
                    tx_main: txMain,
                    tx_stby: txStby,
                    is_remote: isRemote,
                    params
                };
            }

            // Fallback: sebagian firmware mengirim Standby MON2 pada 0x0E byte4 0xA4
            // dengan layout legacy 52+.
            const legacy = decodeLegacyGpMeasurement(pkt, 'MON2', txMain, txStby, isRemote);
            if (legacy) return legacy;
        }
    }

    // 4. Frame Subtype 0x1A: CURRENT MAINTENANCE ALERT DATA / POWER SUPPLY (TX 1 & TX 2)
    if (subtype === 0x1A && pkt.length >= 55) {
        const tx = (byte4 === 0x30) ? 'TX2' : 'TX1';
        const v5 = readFloat(pkt, 15);
        const v15p = readFloat(pkt, 19);
        const v15n = readFloat(pkt, 23);
        const v24 = readFloat(pkt, 27);
        const v54 = readFloat(pkt, 31);
        const tempIn = readFloat(pkt, 35);
        const tempOut = readFloat(pkt, 39);
        const obsLights = readFloat(pkt, 43);
        const spare1 = readFloat(pkt, 47);
        const spare2 = readFloat(pkt, 51);

        if (v5 !== null && Math.abs(v5 - 5.0) < 1.0) {
            const params = {
                v5: parseFloat(v5.toFixed(2)),
                v15_pos: v15p !== null ? parseFloat(v15p.toFixed(2)) : null,
                v15_neg: v15n !== null ? parseFloat(v15n.toFixed(2)) : null,
                v24: v24 !== null ? parseFloat(v24.toFixed(2)) : null,
                v54_battery: v54 !== null ? parseFloat(v54.toFixed(2)) : null,
                temp_in: tempIn !== null ? parseFloat(tempIn.toFixed(1)) : null,
                temp_out: tempOut !== null ? parseFloat(tempOut.toFixed(1)) : null,
                obs_lights: obsLights !== null ? parseFloat(obsLights.toFixed(3)) : null,
                spare_ad1: spare1 !== null ? parseFloat(spare1.toFixed(3)) : null,
                spare_ad2: spare2 !== null ? parseFloat(spare2.toFixed(3)) : null,
            };

            return {
                frameLen: 57,
                type: 'POWER_SUPPLY_DATA',
                tx_main: tx1IsMain ? 'TX1' : 'TX2',
                tx_stby: tx1IsMain ? 'TX2' : 'TX1',
                tx,
                is_remote: isRemote,
                params
            };
        }
    }

    return null;
}

function extractFrames(buf) {
    const results = [];
    for (let i = 0; i <= buf.length - 55; i++) {
        if (buf[i] === 0x11 && buf[i + 1] === 0x8D) {
            const dec = decodePktC(buf.slice(i));
            if (dec) {
                results.push({ pos: i, decoded: dec });
                const advance = dec.frameLen ? (dec.frameLen - 1) : (PKT_C_SIZE - 1);
                i += advance;
            }
        }
    }
    return results;
}

class IlsGpThales421Parser extends BaseParser {
    constructor(opts = {}) {
        super(opts);
        this._buf = Buffer.alloc(0);
        this._lastDataTime = Date.now();
        this._mode = 'PASSIVE';
        this._lastDecoded = null;

        // State cache untuk Executive, Standby & Power Supply TX 1 & TX 2
        this._execMon1 = null;
        this._execMon2 = null;
        this._stbyMon1 = null;
        this._stbyMon2 = null;
        this._psTx1 = null;
        this._psTx2 = null;
        this._execMon1At = 0;
        this._execMon2At = 0;
        this._stbyMon1At = 0;
        this._stbyMon2At = 0;
        this._psTx1At = 0;
        this._psTx2At = 0;
        this._txMain = 'TX1';
        this._txStby = 'TX2';
        this._isRemote = false;
    }

    parse(rawData) {
        try {
            const chunk = Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData);
            this._buf = Buffer.concat([this._buf, chunk]);

            if (this._buf.length > 131072) {
                let ls = -1;
                for (let i = this._buf.length - 4; i >= 0; i--) {
                    if (this._buf[i] === 0x11 && this._buf[i + 1] === 0x8D) { ls = i; break; }
                }
                this._buf = ls > 0 ? this._buf.slice(ls) : Buffer.alloc(0);
            }

            const now = Date.now();
            if (now - this._lastDataTime > PASSIVE_TIMEOUT && this._mode === 'PASSIVE') {
                this._mode = 'ACTIVE';
            }

            const frames = extractFrames(this._buf);
            if (frames.length === 0) {
                if (this._buf.length > 8192) {
                    let firstHeader = -1;
                    for (let i = 0; i <= this._buf.length - 2; i++) {
                        if (this._buf[i] === 0x11 && this._buf[i + 1] === 0x8D) {
                            firstHeader = i;
                            break;
                        }
                    }
                    if (firstHeader >= 0) {
                        this._buf = this._buf.slice(firstHeader);
                    } else {
                        this._buf = this._buf.slice(this._buf.length - 1024);
                    }
                }
                return {
                    success: false, error: 'No valid GP frames', status: 'Waiting',
                    _mode: this._mode,
                    data: this._lastDecoded ? this._buildOutput(this._lastDecoded, true).data : null
                };
            }

            for (const f of frames) {
                const dec = f.decoded;
                this._txMain = dec.tx_main;
                this._txStby = dec.tx_stby;
                if (dec.is_remote !== undefined) this._isRemote = dec.is_remote;



                if (dec.type === 'POWER_SUPPLY_DATA') {
                    if (dec.tx === 'TX2') {
                        this._psTx2 = { ...(this._psTx2 || {}), ...dec.params };
                        this._psTx2At = now;
                    } else {
                        this._psTx1 = { ...(this._psTx1 || {}), ...dec.params };
                        this._psTx1At = now;
                    }
                    continue;
                }

                if (dec.type === 'EXECUTIVE_DATA') {
                    if (dec.channel === 'MON2') {
                        this._execMon2 = mergeParams(this._execMon2, dec.params, true);
                        this._execMon2At = now;
                    } else {
                        this._execMon1 = mergeParams(this._execMon1, dec.params, true);
                        this._execMon1At = now;
                    }
                } else if (dec.type === 'STANDBY_DATA') {
                    if (dec.channel === 'MON2') {
                        this._stbyMon2 = mergeParams(this._stbyMon2, dec.params, true);
                        this._stbyMon2At = now;
                    } else {
                        this._stbyMon1 = mergeParams(this._stbyMon1, dec.params, true);
                        this._stbyMon1At = now;
                    }
                }
            }

            const latest = frames[frames.length - 1];
            this._lastDecoded = latest.decoded;
            this._lastDataTime = now;
            if (this._mode === 'ACTIVE') this._mode = 'PASSIVE';
            const advance = latest.decoded.frameLen ? latest.decoded.frameLen : PKT_C_SIZE;
            // Frame bisa terpotong antar-chunk TCP. Jangan buang byte yang belum
            // diterima penuh, supaya sisa frame + frame berikutnya tetap utuh.
            if (this._buf.length >= latest.pos + advance) {
                this._buf = this._buf.slice(latest.pos + advance);
            }

            return this._buildOutput(latest.decoded, false);
        } catch (err) {
            return { success: false, error: err.message, status: 'Disconnect', timestamp: new Date().toISOString() };
        }
    }

    _buildOutput(d, isStale) {
        const now = Date.now();
        const isFresh = (ts, ttl) => ts > 0 && (now - ts) <= ttl;

        const exec1 = mergeMirror(this._execMon1, this._execMon2);
        const exec2 = mergeMirror(this._execMon2, this._execMon1);
        const stby1 = mergeMirror(this._stbyMon1, this._stbyMon2);
        const stby2 = mergeMirror(this._stbyMon2, this._stbyMon1);

        const newestAt = (a, b) => Math.max(a || 0, b || 0);

        const exec1Fresh = !!(this._execMon1 || this._execMon2) &&
            isFresh(newestAt(this._execMon1At, this._execMon2At), EXEC_STALE_MS);
        const exec2Fresh = !!(this._execMon2 || this._execMon1) &&
            isFresh(newestAt(this._execMon2At, this._execMon1At), EXEC_STALE_MS);
        const stby1Fresh = !!(this._stbyMon1 || this._stbyMon2) &&
            isFresh(newestAt(this._stbyMon1At, this._stbyMon2At), STBY_STALE_MS);
        const stby2Fresh = !!(this._stbyMon2 || this._stbyMon1) &&
            isFresh(newestAt(this._stbyMon2At, this._stbyMon1At), STBY_STALE_MS);
        const ps1Fresh = !!this._psTx1 && isFresh(this._psTx1At, PS_STALE_MS);
        const ps2Fresh = !!this._psTx2 && isFresh(this._psTx2At, PS_STALE_MS);

        // Parameter "legacy" (RF_POWER, DDM_COURSE, dst.) tetap terisi walau frame terakhir
        // yang tiba adalah paket Power Supply, sehingga limitasi berbasis key lama tidak kosong.
        const legacyParams = { ...(d.params || {}) };
        for (const [k, v] of Object.entries(exec1)) {
            if (v !== undefined && v !== null && legacyParams[k] === undefined) legacyParams[k] = v;
        }

        return {
            success: true,
            data: {
                _mode: this._mode, _stale: isStale,
                tx_main: this._txMain, tx_stby: this._txStby,
                is_remote: this._isRemote,
                status_label: this._isRemote ? 'Remote Maintenance' : 'Normal',
                tx_main_label: `${this._txMain} MAIN`,
                tx_stby_label: `${this._txStby} STBY`,

                // Penanda kesegaran data per grup pengukuran
                exec_mon1_updated_at: newestAt(this._execMon1At, this._execMon2At) ? new Date(newestAt(this._execMon1At, this._execMon2At)).toISOString() : null,
                exec_mon2_updated_at: newestAt(this._execMon2At, this._execMon1At) ? new Date(newestAt(this._execMon2At, this._execMon1At)).toISOString() : null,
                stby_mon1_updated_at: newestAt(this._stbyMon1At, this._stbyMon2At) ? new Date(newestAt(this._stbyMon1At, this._stbyMon2At)).toISOString() : null,
                stby_mon2_updated_at: newestAt(this._stbyMon2At, this._stbyMon1At) ? new Date(newestAt(this._stbyMon2At, this._stbyMon1At)).toISOString() : null,
                ps_tx1_updated_at: this._psTx1At ? new Date(this._psTx1At).toISOString() : null,
                ps_tx2_updated_at: this._psTx2At ? new Date(this._psTx2At).toISOString() : null,
                exec_mon1_stale: !exec1Fresh,
                exec_mon2_stale: !exec2Fresh,
                stby_mon1_stale: !stby1Fresh,
                stby_mon2_stale: !stby2Fresh,
                ps_tx1_stale: !ps1Fresh,
                ps_tx2_stale: !ps2Fresh,
                stby_available: !!(this._stbyMon1 || this._stbyMon2),
                stby_fresh: stby1Fresh || stby2Fresh,

                // EXECUTIVE MEASUREMENT MON 1 (Persis jendela ADRACS Executive)
                exec_mon1_rf: exec1.RF_POWER,
                exec_mon1_ddm: exec1.DDM_COURSE,
                exec_mon1_sdm: exec1.CARRIER_PWR,
                exec_mon1_angle: exec1.GP_ANGLE,
                exec_mon1_width_rf: exec1.CSB_POWER,
                exec_mon1_width_ddm: exec1.DDM_CLR,
                exec_mon1_width_sdm: exec1.SBO_POWER,
                exec_mon1_clr_rf: exec1.CLR_POWER,
                exec_mon1_clr_ddm: exec1.CLR_DDM,
                exec_mon1_clr_sdm: exec1.CLR_SDM,
                exec_mon1_nf_rf: exec1.NF_RF,
                exec_mon1_nf_ddm: exec1.NF_DDM,
                exec_mon1_nf_sdm: exec1.NF_SDM,
                exec_mon1_freq: exec1.FREQ_HZ,

                // EXECUTIVE MEASUREMENT MON 2 (Persis jendela ADRACS Executive)
                exec_mon2_rf: exec2.RF_POWER,
                exec_mon2_ddm: exec2.DDM_COURSE,
                exec_mon2_sdm: exec2.CARRIER_PWR,
                exec_mon2_angle: exec2.GP_ANGLE,
                exec_mon2_width_rf: exec2.CSB_POWER,
                exec_mon2_width_ddm: exec2.DDM_CLR,
                exec_mon2_width_sdm: exec2.SBO_POWER,
                exec_mon2_clr_rf: exec2.CLR_POWER,
                exec_mon2_clr_ddm: exec2.CLR_DDM,
                exec_mon2_clr_sdm: exec2.CLR_SDM,
                exec_mon2_nf_rf: exec2.NF_RF,
                exec_mon2_nf_ddm: exec2.NF_DDM,
                exec_mon2_nf_sdm: exec2.NF_SDM,
                exec_mon2_freq: exec2.FREQ_HZ,

                // STANDBY MEASUREMENT MON 1 (Persis jendela ADRACS Standby)
                stby_mon1_csb1_rf: stby1.CSB1_RF,
                stby_mon1_csb1_ddm: stby1.CSB1_DDM,
                stby_mon1_csb1_sdm: stby1.CSB1_SDM,
                stby_mon1_width_rf: stby1.WIDTH_RF,
                stby_mon1_width_ddm: stby1.WIDTH_DDM,
                stby_mon1_width_sdm: stby1.WIDTH_SDM,
                stby_mon1_clr_rf: stby1.CLR_RF,
                stby_mon1_clr_ddm: stby1.CLR_DDM,
                stby_mon1_clr_sdm: stby1.CLR_SDM,

                // STANDBY MEASUREMENT MON 2 (Persis jendela ADRACS Standby)
                stby_mon2_csb1_rf: stby2.CSB1_RF,
                stby_mon2_csb1_ddm: stby2.CSB1_DDM,
                stby_mon2_csb1_sdm: stby2.CSB1_SDM,
                stby_mon2_width_rf: stby2.WIDTH_RF,
                stby_mon2_width_ddm: stby2.WIDTH_DDM,
                stby_mon2_width_sdm: stby2.WIDTH_SDM,
                stby_mon2_clr_rf: stby2.CLR_RF,
                stby_mon2_clr_ddm: stby2.CLR_DDM,
                stby_mon2_clr_sdm: stby2.CLR_SDM,

                // CURRENT MAINTENANCE ALERT DATA / POWER SUPPLY (TX 1 & TX 2)
                ps_tx1_v5: this._psTx1?.v5,
                ps_tx1_v15_pos: this._psTx1?.v15_pos,
                ps_tx1_v15_neg: this._psTx1?.v15_neg,
                ps_tx1_v24: this._psTx1?.v24,
                ps_tx1_v54_battery: this._psTx1?.v54_battery,
                ps_tx1_temp_in: this._psTx1?.temp_in,
                ps_tx1_temp_out: this._psTx1?.temp_out,
                ps_tx1_obs_lights: this._psTx1?.obs_lights,

                ps_tx2_v5: this._psTx2?.v5,
                ps_tx2_v15_pos: this._psTx2?.v15_pos,
                ps_tx2_v15_neg: this._psTx2?.v15_neg,
                ps_tx2_v24: this._psTx2?.v24,
                ps_tx2_v54_battery: this._psTx2?.v54_battery,
                ps_tx2_temp_in: this._psTx2?.temp_in,
                ps_tx2_temp_out: this._psTx2?.temp_out,
                ps_tx2_obs_lights: this._psTx2?.obs_lights,

                // Backward compatibility
                ...legacyParams,
            },
            status: 'Normal',
            alarms: [], warnings: [], triggeredParams: [],
            timestamp: new Date().toISOString(),
        };
    }

    getPollRequests() {
        const mode = this.getMode();
        if (mode === 'ACTIVE') {
            this._pollSeq = ((this._pollSeq || 0x40) + 1) & 0xFF;
            this._pollCycle = (this._pollCycle || 0) + 1;
            const nextSeq = () => {
                this._pollSeq = (this._pollSeq + 1) & 0xFF;
                return this._pollSeq;
            };

            const reqs = [];
            // Buka sesi ADRACS di awal atau tiap 10 siklus agar alat tetap merespon
            if (this._pollCycle === 1 || this._pollCycle % 10 === 0) {
                reqs.push({
                    bytes: buildThalesFrame([0x08, 0x00, 0xE0, 0x06, 0xE8, 0x06, nextSeq(), 0x03, 0x00, 0x05, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20]),
                    label: 'GP_SESSION_OPEN'
                });
            }

            reqs.push(
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x01, 0x40, 0x00, 0x00]), label: 'GP_POLL_STATUS' },
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x0C, 0x00, 0x00, 0x00]), label: 'GP_EXEC_MON1' },
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x0C, 0x10, 0x00, 0x00]), label: 'GP_EXEC_MON2' },
                // Standby Measurement (Subtype 0x0E) MON 1 & MON 2 agar mode ACTIVE
                // tetap mengeluarkan data Standby, sama seperti LLZ.
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x0E, 0x00, 0x00, 0x00]), label: 'GP_STBY_MON1' },
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x0E, 0x10, 0x00, 0x00]), label: 'GP_STBY_MON2' },
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x0E, 0xA4, 0x00, 0x00]), label: 'GP_STBY_MON2_ALT' },
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x1A, 0x20, 0x00, 0x00]), label: 'GP_PSU_TX1' },
                { bytes: buildThalesFrame([0x05, 0x00, 0xE0, 0x06, 0xE9, 0x06, nextSeq(), 0x12, 0x01, 0x1A, 0x30, 0x00, 0x00]), label: 'GP_PSU_TX2' }
            );
            return reqs;
        }
        return [];
    }

    isHeartbeat(chunk) {
        return chunk && chunk.length >= 4 && chunk.slice(0, 4).equals(HBEAT_RECV);
    }

    getHeartbeatReply() { return HBEAT_REPLY; }

    getMode() {
        if (Date.now() - this._lastDataTime > PASSIVE_TIMEOUT && this._mode === 'PASSIVE') {
            this._mode = 'ACTIVE';
        }
        return this._mode;
    }

    getLastData() { return this._lastDecoded ? this._buildOutput(this._lastDecoded, true).data : {}; }
    reset() {
        this._buf = Buffer.alloc(0);
        // Koneksi baru selalu dimulai dari PASSIVE; mode ACTIVE hanya dipakai
        // bila stream pasif benar-benar berhenti lebih dari PASSIVE_TIMEOUT.
        this._mode = 'PASSIVE';
        this._lastDataTime = Date.now();
    }
}

module.exports = IlsGpThales421Parser;
module.exports.EXEC_OFFSETS = EXEC_OFFSETS;
module.exports.STBY_OFFSETS = STBY_OFFSETS;
module.exports.OFFSETS = EXEC_OFFSETS;
