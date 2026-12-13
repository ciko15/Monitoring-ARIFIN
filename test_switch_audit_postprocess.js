/**
 * test_switch_audit_postprocess.js
 *
 * Uji regresi untuk perbaikan Switch Audit:
 * - deepMerge harus bisa memulihkan objek nested yang sebelumnya menjadi "—".
 * - dashifyTelemetry harus mempertahankan struktur objek (bukan mengubah objek
 *   menjadi string), agar data audit bisa pulih setelah perangkat online lagi.
 *
 * Jalankan: node test_switch_audit_postprocess.js
 */
const assert = require('assert');
const EquipmentService = require('./src/services/equipment');

const { deepMerge, dashifyTelemetry } = EquipmentService;

let passed = 0;
function ok(name, cond, extra = '') {
    assert.ok(cond, name);
    passed++;
    console.log(`  [PASS] ${name} ${extra}`);
}

console.log('\n=== deepMerge: memulihkan objek nested dari "—" ===');
{
    const cached = { health_score: 'Normal', audit_switch: '—' };
    const incoming = {
        health_score: 'Peringatan',
        audit_switch: { health_score: 'Peringatan', interfaces: [{ name: '1/1', inBps: 1200 }] }
    };
    const merged = deepMerge({}, cached, incoming);
    ok('audit_switch kembali menjadi objek', typeof merged.audit_switch === 'object' && merged.audit_switch !== null);
    ok('interfaces terisi lagi', Array.isArray(merged.audit_switch.interfaces) && merged.audit_switch.interfaces.length === 1);
    ok('health_score terbaru dipakai', merged.audit_switch.health_score === 'Peringatan');

    const iologik = deepMerge({ DME: '—' }, { DME: { TX: 'TX 1', RX: 'TX 2' } });
    ok('objek nested lain juga pulih', iologik.DME && iologik.DME.TX === 'TX 1' && iologik.DME.RX === 'TX 2');
}

console.log('\n=== dashifyTelemetry: struktur tetap utuh ===');
{
    const telemetry = {
        connectivity: 'Connected',
        source_name: 'Switch ATS LT 2',
        _parsing_id: 'snmp_network_basic',
        health_score: 'Normal',
        cpu_usage: '39',
        active_interfaces: [{ name: '1/1' }],
        audit_switch: {
            health_score: 'Normal',
            total_interfaces: 54,
            interfaces: [{ name: '1/1', inBps: 1000, inErrors: 0 }],
            findings: [],
            hardware_health: { psuFault: false, fanFault: false },
            evaluated_at: '2026-12-13T19:00:00.000Z'
        }
    };
    dashifyTelemetry(telemetry);

    ok('connectivity tidak di-dash', telemetry.connectivity === 'Connected');
    ok('source_name tidak di-dash', telemetry.source_name === 'Switch ATS LT 2');
    ok('key _internal tidak di-dash', telemetry._parsing_id === 'snmp_network_basic');
    ok('nilai skalar menjadi "—"', telemetry.health_score === '—' && telemetry.cpu_usage === '—');
    ok('audit_switch tetap objek', typeof telemetry.audit_switch === 'object' && telemetry.audit_switch !== null);
    ok('leaf audit_switch menjadi "—"', telemetry.audit_switch.health_score === '—' && telemetry.audit_switch.total_interfaces === '—');
    ok('hardware_health tetap objek', typeof telemetry.audit_switch.hardware_health === 'object');
    ok('leaf hardware_health menjadi "—"', telemetry.audit_switch.hardware_health.psuFault === '—');
    ok('array menjadi "—" (akan diganti saat online)', telemetry.audit_switch.interfaces === '—');
}

console.log('\n=== siklus penuh: disconnect -> online ===');
{
    const cache = {
        connectivity: 'Connected',
        health_score: 'Normal',
        audit_switch: { health_score: 'Normal', interfaces: [{ name: '1/1' }], findings: [{ severity: 'warning' }] }
    };

    dashifyTelemetry(cache);
    ok('setelah disconnect, audit_switch masih objek', typeof cache.audit_switch === 'object');
    ok('setelah disconnect, interface di-dash', cache.audit_switch.interfaces === '—');

    const fresh = {
        connectivity: 'Connected',
        health_score: 'Normal',
        audit_switch: {
            health_score: 'Normal',
            interfaces: [{ name: '1/1', inBps: 2400, inErrors: 0 }],
            findings: []
        }
    };
    const recovered = deepMerge({}, cache, fresh);
    ok('interface pulih setelah online', Array.isArray(recovered.audit_switch.interfaces) && recovered.audit_switch.interfaces.length === 1);
    ok('nilai inBps pulih', recovered.audit_switch.interfaces[0].inBps === 2400);
    ok('findings pulih menjadi array', Array.isArray(recovered.audit_switch.findings));
    ok('health_score pulih', recovered.audit_switch.health_score === 'Normal');
}

console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
