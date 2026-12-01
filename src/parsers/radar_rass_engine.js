'use strict';

/**
 * radar_rass_engine.js
 * In-memory RASS-style Radar Health & Miss-Data Analyzer for ASTERIX CAT034 & CAT048.
 * Uses sliding time-windows / ring buffers in RAM (no heavy DB/disk storage).
 */

const MAX_INCIDENTS = 100;
const MAX_SCAN_HISTORY = 300;
const SECTORS_COUNT = 16;

const _radarSessions = new Map();

function getOrCreateState(radarKey) {
    if (!_radarSessions.has(radarKey)) {
        _radarSessions.set(radarKey, {
            startedAt: Date.now(),
            // CAT034 tracking
            scanCount: 0,
            lastNorthMarkerAt: null,
            expectedScanPeriodMs: 4000, // default 15 RPM
            scanPeriodsMs: [],          // ring buffer
            lastSectorNum: null,
            lastSectorAt: null,
            missingSectorEvents: 0,
            scanGapEvents: 0,
            systemFaultEvents: 0,
            // CAT048 tracking
            lastCat048At: null,
            cat048JittersMs: [],        // ring buffer
            totalPlots: 0,
            validModeAPlots: 0,
            validModeCPlots: 0,
            // Target Pd tracking: id -> { firstScan, lastScan, detectedScans, missedScans, lastAz, lastRange }
            targets: new Map(),
            // Real observed coverage per 16 sectors (22.5 deg each)
            sectors: Array.from({ length: SECTORS_COUNT }, (_, i) => ({
                sector_index: i + 1,
                start_deg: i * (360 / SECTORS_COUNT),
                end_deg: (i + 1) * (360 / SECTORS_COUNT),
                azimuth_label: `${(i * 22.5).toFixed(0)}° - ${((i + 1) * 22.5).toFixed(0)}°`,
                observed_max_nm: 0,
                low_alt_max_nm: 0,   // < FL100
                mid_alt_max_nm: 0,   // FL100 - FL250
                high_alt_max_nm: 0,  // > FL250
                plot_count: 0,
                dropout_count: 0,
                last_seen: 0
            })),
            // Ring buffer of miss-data & anomaly events
            incidents: []
        });
    }
    return _radarSessions.get(radarKey);
}

function pushRing(arr, val, maxLen) {
    arr.push(val);
    if (arr.length > maxLen) arr.shift();
}

function recordIncident(state, type, severity, detail, meta = {}) {
    const entry = {
        timestamp: new Date().toISOString(),
        type,       // 'MISSING_SECTOR' | 'SCAN_GAP' | 'TARGET_DROPOUT' | 'MODE_INVALID' | 'SYSTEM_FAULT'
        severity,   // 'critical' | 'warning' | 'info'
        detail,
        ...meta
    };
    state.incidents.unshift(entry);
    if (state.incidents.length > MAX_INCIDENTS) {
        state.incidents.pop();
    }
}

/**
 * Record incoming CAT034 packet for scan period, jitter, missing sector, and system faults
 */
function recordCat034(radarKey, decoded) {
    if (!decoded) return;
    const state = getOrCreateState(radarKey);
    const now = Date.now();

    // 1. Update expected scan period if provided by I034/041
    if (decoded.antenna_rotation && decoded.antenna_rotation !== '—') {
        const sec = parseFloat(decoded.antenna_rotation);
        if (!isNaN(sec) && sec > 0.5 && sec < 30) {
            state.expectedScanPeriodMs = sec * 1000;
        }
    }

    // 2. North Marker / Scan Gap detection
    if (decoded.msg_type === 'North Marker') {
        state.scanCount++;
        if (state.lastNorthMarkerAt) {
            const dt = now - state.lastNorthMarkerAt;
            pushRing(state.scanPeriodsMs, dt, MAX_SCAN_HISTORY);

            if (dt > state.expectedScanPeriodMs * 1.5) {
                const missedScans = Math.max(1, Math.round(dt / state.expectedScanPeriodMs) - 1);
                state.scanGapEvents += missedScans;
                recordIncident(
                    state,
                    'SCAN_GAP',
                    missedScans >= 2 ? 'critical' : 'warning',
                    `North Marker terlambat ${(dt / 1000).toFixed(2)}s (${missedScans} putaran scan terlewat)`,
                    { duration_ms: dt, missed_scans: missedScans }
                );
            }
        }
        state.lastNorthMarkerAt = now;
        evaluateTargetDropouts(state);
    }

    // 3. Sector Crossing sequence check (I034/020)
    if (decoded.sector_number !== '—' && decoded.sector_number !== null && decoded.sector_number !== undefined) {
        const secNum = Number(decoded.sector_number);
        if (Number.isFinite(secNum) && secNum >= 0 && secNum <= 31) {
            if (state.lastSectorNum !== null && secNum !== state.lastSectorNum) {
                const expectedNext = (state.lastSectorNum + 1) % 32;
                if (secNum !== expectedNext) {
                    const gap = (secNum - state.lastSectorNum + 32) % 32 - 1;
                    if (gap > 0 && gap < 16) {
                        state.missingSectorEvents += gap;
                        recordIncident(
                            state,
                            'MISSING_SECTOR',
                            gap >= 3 ? 'critical' : 'warning',
                            `Sektor CAT034 melompat dari ${state.lastSectorNum} ke ${secNum} (${gap} sektor hilang)`,
                            { from_sector: state.lastSectorNum, to_sector: secNum, missing_count: gap }
                        );
                    }
                }
            }
            state.lastSectorNum = secNum;
            state.lastSectorAt = now;
        }
    }

    // 4. System status faults (I034/050)
    if (decoded.system_status && decoded.system_status !== 'Normal') {
        state.systemFaultEvents++;
        recordIncident(
            state,
            'SYSTEM_FAULT',
            'critical',
            `Status sistem radar CAT034: ${decoded.system_status} (${decoded.tx_operational_status || 'Unknown'})`
        );
    }
}

/**
 * Evaluate which active targets missed the just-completed scan
 */
function evaluateTargetDropouts(state) {
    const currentScan = state.scanCount;
    for (const [id, tgt] of state.targets.entries()) {
        // If target was seen 2 scans ago, and NOT seen in the scan that just finished (currentScan - 1)
        const missed = currentScan - tgt.lastScan;
        if (missed === 2 && tgt.detectedScans >= 2) {
            tgt.missedScans++;
            const secIdx = Math.min(SECTORS_COUNT - 1, Math.max(0, Math.floor((tgt.lastAz || 0) / 22.5)));
            state.sectors[secIdx].dropout_count++;
            recordIncident(
                state,
                'TARGET_DROPOUT',
                'warning',
                `Target ${id} miss 1 scan di Azimuth ${(tgt.lastAz || 0).toFixed(1)}° / ${(tgt.lastRange || 0).toFixed(1)} NM`,
                { target_id: id, azimuth_deg: tgt.lastAz, range_nm: tgt.lastRange, sector: secIdx + 1 }
            );
        } else if (missed > 6) {
            // Target has left coverage; keep its stats or prune if map gets large
            if (state.targets.size > 500) {
                state.targets.delete(id);
            }
        }
    }
}

/**
 * Record incoming CAT048 target plots for Pd, Mode-A/C validity, jitter, and real coverage
 */
function recordCat048(radarKey, targets = []) {
    const state = getOrCreateState(radarKey);
    const now = Date.now();

    if (state.lastCat048At) {
        const dt = now - state.lastCat048At;
        if (dt < 10000) {
            pushRing(state.cat048JittersMs, dt, MAX_SCAN_HISTORY);
        }
    }
    state.lastCat048At = now;

    // Fallback scan counter if CAT034 North Marker is not present in stream
    if (state.scanCount === 0 && targets.length > 0) {
        state.scanCount = 1;
    }

    for (const t of targets) {
        if (!t) continue;
        state.totalPlots++;

        const hasValidModeA = t.squawk && t.squawk !== '—' && t.squawk !== '0000';
        const hasValidModeC = t.fl !== null && t.fl !== undefined && !isNaN(Number(t.fl));
        if (hasValidModeA) state.validModeAPlots++;
        if (hasValidModeC) state.validModeCPlots++;

        const az = Number(t.azimuth_deg);
        const rng = Number(t.range_nm);
        if (Number.isFinite(az) && Number.isFinite(rng) && rng > 0) {
            const secIdx = Math.min(SECTORS_COUNT - 1, Math.max(0, Math.floor(((az % 360) + 360) % 360 / 22.5)));
            const sec = state.sectors[secIdx];
            sec.plot_count++;
            sec.last_seen = now;
            if (rng > sec.observed_max_nm) sec.observed_max_nm = Number(rng.toFixed(1));

            const fl = Number(t.fl);
            if (Number.isFinite(fl)) {
                if (fl < 100 && rng > sec.low_alt_max_nm) sec.low_alt_max_nm = Number(rng.toFixed(1));
                else if (fl >= 100 && fl <= 250 && rng > sec.mid_alt_max_nm) sec.mid_alt_max_nm = Number(rng.toFixed(1));
                else if (fl > 250 && rng > sec.high_alt_max_nm) sec.high_alt_max_nm = Number(rng.toFixed(1));
            }
        }

        const tid = t.id || (t.squawk && t.squawk !== '—' ? `SQ${t.squawk}` : null);
        if (tid) {
            let entry = state.targets.get(tid);
            if (!entry) {
                entry = {
                    firstScan: state.scanCount,
                    lastScan: state.scanCount,
                    detectedScans: 1,
                    missedScans: 0,
                    lastAz: Number.isFinite(az) ? az : 0,
                    lastRange: Number.isFinite(rng) ? rng : 0
                };
                state.targets.set(tid, entry);
            } else {
                if (entry.lastScan !== state.scanCount) {
                    entry.detectedScans++;
                    entry.lastScan = state.scanCount;
                }
                if (Number.isFinite(az)) entry.lastAz = az;
                if (Number.isFinite(rng)) entry.lastRange = rng;
            }
        }
    }
}

/**
 * Compute RASS summary metrics & actionable recommendations
 */
function getRassSummary(radarKey) {
    const state = getOrCreateState(radarKey);

    // 1. Probability of Detection (Pd %)
    let totalExpected = 0;
    let totalDetected = 0;
    for (const tgt of state.targets.values()) {
        if (tgt.detectedScans + tgt.missedScans >= 2) {
            totalDetected += tgt.detectedScans;
            totalExpected += (tgt.detectedScans + tgt.missedScans);
        }
    }
    const pdPct = totalExpected > 0 ? Number(((totalDetected / totalExpected) * 100).toFixed(1)) : null;

    // 2. Scan Jitter (ms)
    let avgJitterMs = null;
    if (state.scanPeriodsMs.length >= 2) {
        const diffs = state.scanPeriodsMs.map(p => Math.abs(p - state.expectedScanPeriodMs));
        avgJitterMs = Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length);
    }

    // 3. Mode-A & Mode-C Validity (%)
    const modeAValidPct = state.totalPlots > 0 ? Number(((state.validModeAPlots / state.totalPlots) * 100).toFixed(1)) : null;
    const modeCValidPct = state.totalPlots > 0 ? Number(((state.validModeCPlots / state.totalPlots) * 100).toFixed(1)) : null;

    // 4. Observed Coverage
    const observedRanges = state.sectors.map(s => s.observed_max_nm).filter(r => r > 0);
    const avgObservedRangeNm = observedRanges.length > 0
        ? Number((observedRanges.reduce((a, b) => a + b, 0) / observedRanges.length).toFixed(1))
        : 0;

    // 5. Recommendations
    const recommendations = [];
    if (state.missingSectorEvents > 0) {
        recommendations.push({
            severity: state.missingSectorEvents >= 5 ? 'critical' : 'warning',
            title: 'Terdeteksi Missing Sector pada Stream CAT034',
            action: 'Periksa koneksi multicast switch, kabel LAN menuju Plot Extractor, atau beban CPU extractor.'
        });
    }
    if (state.scanGapEvents > 0) {
        recommendations.push({
            severity: state.scanGapEvents >= 3 ? 'critical' : 'warning',
            title: 'Jeda North Marker / Putaran Antena Tidak Stabil',
            action: 'Periksa encoder azimuth antena, motor drive, atau kestabilan suplai daya pedestal radar.'
        });
    }
    if (pdPct !== null && pdPct < 95) {
        recommendations.push({
            severity: pdPct < 90 ? 'critical' : 'warning',
            title: `Probability of Detection (Pd) Rendah (${pdPct}%)`,
            action: 'Periksa sensitivitas receiver SSR, pola interferensi 1030/1090 MHz, atau sektor dengan dropout tertinggi.'
        });
    }
    if (modeAValidPct !== null && modeAValidPct < 95) {
        recommendations.push({
            severity: 'warning',
            title: `Validitas Mode-A (Squawk) Menurun (${modeAValidPct}%)`,
            action: 'Periksa decoder reply dan sinkronisasi pulsa P1-P2-P3 pada interrogator.'
        });
    }
    if (recommendations.length === 0) {
        recommendations.push({
            severity: 'normal',
            title: 'Kinerja Stream & Deteksi Radar Optimal',
            action: 'Tidak ditemukan miss data atau degradasi deteksi signifikan pada window pengamatan saat ini.'
        });
    }

    return {
        started_at: new Date(state.startedAt).toISOString(),
        uptime_window_sec: Math.round((Date.now() - state.startedAt) / 1000),
        scan_count: state.scanCount,
        pd_pct: pdPct,
        jitter_ms: avgJitterMs,
        missing_sector_events: state.missingSectorEvents,
        scan_gap_events: state.scanGapEvents,
        system_fault_events: state.systemFaultEvents,
        total_miss_events: state.missingSectorEvents + state.scanGapEvents + state.systemFaultEvents,
        total_plots: state.totalPlots,
        mode_a_valid_pct: modeAValidPct,
        mode_c_valid_pct: modeCValidPct,
        avg_observed_range_nm: avgObservedRangeNm,
        observed_sectors: state.sectors,
        incidents: state.incidents.slice(0, 30),
        recommendations
    };
}

function resetRassSession(radarKey) {
    _radarSessions.delete(radarKey);
    return getOrCreateState(radarKey);
}

module.exports = {
    recordCat034,
    recordCat048,
    getRassSummary,
    resetRassSession
};
