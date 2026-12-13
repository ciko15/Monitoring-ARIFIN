/**
 * test_activity_publish.js
 *
 * Uji pembentukan payload Activity Log ke pusat (tanpa koneksi Solace).
 * Jalankan: node test_activity_publish.js
 */
const assert = require('assert');

const emsPath = require.resolve('./src/connection/ems');
const originalEms = require.cache[emsPath];

let captured = null;
require.cache[emsPath] = {
    id: emsPath,
    filename: emsPath,
    loaded: true,
    exports: {
        normalizeSiteId: value => String(value || 'UNKNOWN').toUpperCase(),
        publishMessage: async () => null,
        publishCategorizedEvent: async (category, messageName, payload, options) => {
            captured = { category, messageName, payload, options };
            return { ok: true };
        }
    }
};

process.env.ACTIVITY_PUBLISH_ENABLED = 'true';
process.env.EMS_ENABLED = 'true';

const messageBus = require('./src/services/message_bus');

let passed = 0;
function ok(name, cond, extra = '') {
    assert.ok(cond, name);
    passed++;
    console.log(`  [PASS] ${name} ${extra}`);
}

(async () => {
    const event = {
        id: 'evt-1',
        timestamp: '2026-12-14T02:00:00.000Z',
        first_seen: '2026-12-14T02:00:00.000Z',
        last_seen: '2026-12-14T02:00:00.000Z',
        count: 1,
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
        details: {
            trap_oid: '1.3.6.1.6.3.1.1.5.3',
            if_index: '5'
        }
    };

    await messageBus.publishActivityEvent(event);
    ok('message name benar', captured && captured.messageName === 'equipment.activity.received');
    ok('kategori queue Support', captured.category === 'Support');
    ok('equipment_id terkirim', captured.payload.equipment_id === event.equipment_id);
    ok('source_ip terkirim', captured.payload.source_ip === '172.20.0.53');
    ok('type trap terkirim', captured.payload.type === 'trap');
    ok('severity warning terkirim', captured.payload.severity === 'warning');
    ok('activity_category terkirim', captured.payload.activity_category === 'linkDown');
    ok('message terkirim', /Link DOWN/.test(captured.payload.message));
    ok('details terkirim', captured.payload.details && captured.payload.details.if_index === '5');
    ok('event_type activity', captured.options.eventType === 'activity');
    ok('target pusat', captured.options.targetSiteId === 'PUSAT');

    captured = null;
    process.env.ACTIVITY_PUBLISH_ENABLED = 'false';
    const disabled = await messageBus.publishActivityEvent(event);
    ok('publish bisa dinonaktifkan', disabled === null && captured === null);

    process.env.ACTIVITY_PUBLISH_ENABLED = 'true';
    process.env.EMS_ENABLED = 'false';
    const emsDisabled = await messageBus.publishActivityEvent(event);
    ok('tidak publish saat EMS_ENABLED=false', emsDisabled === null && captured === null);

    process.env.EMS_ENABLED = 'true';
    process.env.ACTIVITY_PUBLISH_ENABLED = 'true';

    if (originalEms) require.cache[emsPath] = originalEms;
    else delete require.cache[emsPath];

    console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
})().catch(err => {
    console.error('\nFAILED:', err.stack || err.message);
    process.exit(1);
});
