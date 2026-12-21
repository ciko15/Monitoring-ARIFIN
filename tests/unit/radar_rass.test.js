import { describe, test, expect } from 'bun:test';

const rass = require('../../src/parsers/radar_rass_engine');

describe('radar_rass_engine', () => {
    test('recordCat034: north marker, missing sector, system fault', () => {
        const key = `radar-${Math.random().toString(36).slice(2)}`;
        rass.resetRassSession(key);

        rass.recordCat034(key, {
            msg_type: 'North Marker',
            antenna_rotation: '4.00 s',
            sector_number: 1,
            system_status: 'Normal'
        });
        rass.recordCat034(key, {
            msg_type: 'Sector Marker',
            sector_number: 4, // lompat 3 sektor -> missing 2
            system_status: 'Jamming'
        });

        const summary = rass.getRassSummary(key);
        expect(summary.scan_count).toBe(1);
        expect(summary.missing_sector_events).toBe(2);
        expect(summary.system_fault_events).toBe(1);
        expect(summary.total_miss_events).toBe(3);
        expect(summary.incidents.some(i => i.type === 'MISSING_SECTOR')).toBe(true);
        expect(summary.incidents.some(i => i.type === 'SYSTEM_FAULT')).toBe(true);
        expect(summary.recommendations.some(r => /Missing Sector/.test(r.title))).toBe(true);
    });

    test('recordCat048 menghitung plot, Mode A/C, coverage, Pd dan dropout', () => {
        const key = `radar-${Math.random().toString(36).slice(2)}`;
        rass.resetRassSession(key);

        // scan 1
        rass.recordCat034(key, { msg_type: 'North Marker', sector_number: 1 });
        rass.recordCat048(key, [
            { id: 'TGT1', squawk: '1234', fl: 120, azimuth_deg: 10, range_nm: 50 },
            { id: 'TGT2', squawk: '—', fl: null, azimuth_deg: 200, range_nm: 120 }
        ]);
        // scan 2: kedua target terdeteksi
        rass.recordCat034(key, { msg_type: 'North Marker', sector_number: 1 });
        rass.recordCat048(key, [
            { id: 'TGT1', squawk: '1234', fl: 120, azimuth_deg: 11, range_nm: 55 },
            { id: 'TGT2', squawk: '—', fl: null, azimuth_deg: 201, range_nm: 118 }
        ]);
        // scan 3: TGT2 hilang 1 scan
        rass.recordCat034(key, { msg_type: 'North Marker', sector_number: 1 });
        rass.recordCat048(key, [
            { id: 'TGT1', squawk: '1234', fl: 120, azimuth_deg: 12, range_nm: 60 }
        ]);
        // scan 4: North Marker berikutnya mencatat TGT2 dropout
        rass.recordCat034(key, { msg_type: 'North Marker', sector_number: 1 });
        rass.recordCat048(key, [
            { id: 'TGT1', squawk: '1234', fl: 120, azimuth_deg: 13, range_nm: 65 }
        ]);

        const summary = rass.getRassSummary(key);
        expect(summary.scan_count).toBe(4);
        expect(summary.total_plots).toBe(6);
        expect(summary.mode_a_valid_pct).toBe(66.7);
        expect(summary.mode_c_valid_pct).toBe(66.7);
        expect(summary.pd_pct).toBe(85.7);
        expect(summary.incidents.some(i => i.type === 'TARGET_DROPOUT' && i.target_id === 'TGT2')).toBe(true);
        expect(summary.avg_observed_range_nm).toBeGreaterThan(0);
        expect(summary.observed_sectors.length).toBe(16);
        expect(summary.recommendations.length).toBeGreaterThan(0);
        expect(summary.recommendations.some(r => /Probability of Detection/.test(r.title))).toBe(true);
    });

    test('resetRassSession mengosongkan state', () => {
        const key = `radar-${Math.random().toString(36).slice(2)}`;
        rass.recordCat034(key, { msg_type: 'North Marker', sector_number: 0 });
        expect(rass.getRassSummary(key).scan_count).toBe(1);
        rass.resetRassSession(key);
        const fresh = rass.getRassSummary(key);
        expect(fresh.scan_count).toBe(0);
        expect(fresh.total_plots).toBe(0);
        expect(fresh.incidents.length).toBe(0);
        expect(fresh.recommendations[0].severity).toBe('normal');
    });
});
