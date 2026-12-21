import { describe, test, expect, afterAll } from 'bun:test';

// Stub modul EMS SEBELUM message_bus dimuat agar tidak membuka koneksi Solace.
const emsPath = require.resolve('../../src/connection/ems');
let captured = null;
const originalEmsCache = require.cache[emsPath] || null;
require.cache[emsPath] = {
    id: emsPath,
    filename: emsPath,
    loaded: true,
    exports: {
        normalizeSiteId: value => String(value || 'UNKNOWN').trim().toUpperCase(),
        publishMessage: async () => null,
        publishCategorizedEvent: async (category, messageName, payload, options) => {
            captured = { category, messageName, payload, options };
            return { ok: true };
        }
    }
};

afterAll(() => {
    if (originalEmsCache) require.cache[emsPath] = originalEmsCache;
    else delete require.cache[emsPath];
    process.env.ACTIVITY_PUBLISH_ENABLED = 'false';
});

const messageBus = require('../../src/services/message_bus');

describe('message_bus.publishActivityEvent', () => {
    test('membentuk payload dan opsi event activity untuk pusat', async () => {
        process.env.ACTIVITY_PUBLISH_ENABLED = 'true';
        process.env.EMS_ENABLED = 'true';
        captured = null;

        const event = {
            id: 'evt-1',
            timestamp: '2026-12-14T02:00:00.000Z',
            first_seen: '2026-12-14T02:00:00.000Z',
            last_seen: '2026-12-14T02:00:00.000Z',
            count: 2,
            type: 'trap',
            severity: 'warning',
            category: 'linkDown',
            message: 'Link DOWN (ifIndex 5)',
            source_ip: '172.20.0.53',
            source_id: 1779000010053,
            source_name: 'Switch ATS LT 2',
            equipment_id: 1779000000053,
            equipment_name: 'Switch ATS LT 2',
            equipment_category: 'Support',
            details: { trap_oid: '1.3.6.1.6.3.1.1.5.3', if_index: '5' }
        };

        const res = await messageBus.publishActivityEvent(event);
        expect(res).toEqual({ ok: true });
        expect(captured.messageName).toBe('equipment.activity.received');
        expect(captured.category).toBe('Support');
        expect(captured.options.eventType).toBe('activity');
        expect(captured.options.domain).toBe('equipment');
        expect(captured.options.targetSiteId).toBe('PUSAT');
        expect(captured.options.targetService).toBe('EMS');
        expect(captured.payload.activity_id).toBe('evt-1');
        expect(captured.payload.count).toBe(2);
        expect(captured.payload.equipment_id).toBe(event.equipment_id);
        expect(captured.payload.source_ip).toBe('172.20.0.53');
        expect(captured.payload.type).toBe('trap');
        expect(captured.payload.severity).toBe('warning');
        expect(captured.payload.activity_category).toBe('linkDown');
        expect(captured.payload.message).toContain('Link DOWN');
        expect(captured.payload.details.if_index).toBe('5');
        expect(typeof captured.payload.airport_code).toBe('string');
    });

    test('dapat dinonaktifkan lewat env', async () => {
        captured = null;
        process.env.ACTIVITY_PUBLISH_ENABLED = 'false';
        expect(await messageBus.publishActivityEvent({ message: 'x' })).toBeNull();
        expect(captured).toBeNull();

        process.env.ACTIVITY_PUBLISH_ENABLED = 'true';
        process.env.EMS_ENABLED = 'false';
        expect(await messageBus.publishActivityEvent({ message: 'x' })).toBeNull();
        expect(captured).toBeNull();
    });
});

describe('message_bus.publishEquipmentTelemetry (ADS-B payload)', () => {
    test('mempertahankan targets_detail/target_count dan parsing_id/connection_type/source_type', async () => {
        process.env.EMS_ENABLED = 'true';
        captured = null;
        const targetsDetail = [
            {
                id: '8A099F', icao: '8A099F', callsign: 'E', squawk: '1200',
                lat: -7.38013, lon: 112.799699, alt: 30000, fl: 300,
                speed: 450, ground_speed_kt: 450, heading: 0.4, track_angle: 0.4,
                last_seen: 1797846383336, source_type: 'adsb'
            }
        ];
        const datalog = {
            equipmentId: 'warr_1791549537435',
            equipment_name: 'ADSB Surabaya',
            status: 'Normal',
            source_status: 'Normal',
            data: {
                connectivity: 'Connected',
                station: 'Surabaya',
                source_type: 'adsb',
                target_count: '1',
                targets_detail: targetsDetail,
                last_cat021: '2026-12-21T00:00:00.000Z',
                _parsing_id: 'asterix_adsb'
            },
            source: 'ADSB',
            source_id: 1791549737899,
            source_name: 'ADSB',
            source_parsing_id: 'asterix_adsb',
            parsing_id: 'asterix_adsb',
            connection_type: 'asterix_adsb',
            airport_name: 'Bandara Sentani',
            airport_city: 'Jayapura',
            logged_at: '2026-12-21T00:00:00.000Z'
        };
        const equipment = { id: 'warr_1791549537435', name: 'ADSB Surabaya', category: 'Surveillance', status: 'Normal' };

        const res = await messageBus.publishEquipmentTelemetry(datalog, equipment);
        expect(res).toEqual({ ok: true });
        expect(captured.messageName).toBe('equipment.telemetry.received');
        expect(captured.payload.parsing_id).toBe('asterix_adsb');
        expect(captured.payload.source_parsing_id).toBe('asterix_adsb');
        expect(captured.payload.connection_type).toBe('asterix_adsb');
        expect(captured.payload.source_type).toBe('adsb');
        expect(captured.payload.data._parsing_id).toBe('asterix_adsb');
        expect(captured.payload.data.target_count).toBe('1');
        expect(captured.payload.data.targets_detail.length).toBe(1);
        expect(captured.payload.data.targets_detail[0].lat).toBeCloseTo(-7.38013, 5);
        expect(captured.payload.data.targets_detail[0].lon).toBeCloseTo(112.799699, 5);
        expect(captured.payload.data.targets_detail[0].heading).toBeCloseTo(0.4, 1);
        expect(captured.payload.data.targets_detail[0].speed).toBe(450);
    });
});
