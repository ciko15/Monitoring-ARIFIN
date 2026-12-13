/**
 * test_switch_audit_oids.js
 *
 * Uji konfigurasi OID Switch Audit + perhitungan delta/pps/findings.
 * Jalankan: node test_switch_audit_oids.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Gunakan file sementara agar pengujian tidak mengubah konfigurasi runtime.
const TEMP_CONFIG = path.join(os.tmpdir(), `opencode-switch-audit-oids-${process.pid}.json`);
process.env.SWITCH_AUDIT_OIDS_PATH = TEMP_CONFIG;

const {
    normalizeOid,
    normalizeEntry,
    getDefaultSwitchAuditConfig,
    getSwitchAuditConfig,
    getEffectiveOidConfig,
    saveSwitchAuditConfig,
    resetSwitchAuditConfig
} = require('./src/config/switch_audit_oids');
const { computeSwitchAudit } = require('./src/parsers/switch_audit_engine');

let passed = 0;
function ok(name, cond, extra = '') {
    assert.ok(cond, name);
    passed++;
    console.log(`  [PASS] ${name} ${extra}`);
}

(async () => {
    console.log('\n=== Konfigurasi OID ===');
    {
        ok('normalizeOid menerima leading dot', normalizeOid('.1.3.6.1.2.1') === '1.3.6.1.2.1');
        ok('normalizeOid menolak teks', normalizeOid('sysDescr') === '');
        ok('normalizeOid menolak OID tidak lengkap', normalizeOid('1.3.6') === '1.3.6' && normalizeOid('1') === '');

        const entry = normalizeEntry({ key: 'my key!', label: 'Test', oid: '1.3.6.1.4.1.1', type: 'gauge', warning: '2' });
        ok('key disanitasi', entry.key === 'mykey');
        ok('warning dikonversi ke angka', entry.warning === 2);
        ok('type gauge dipertahankan', entry.type === 'gauge');

        const defaults = getDefaultSwitchAuditConfig();
        ok('default punya OID counter paket & CRC', defaults.interfaceOids.length >= 8);
        ok('default punya inUcastPkts', defaults.interfaceOids.some(e => e.key === 'inUcastPkts'));
        ok('default punya crcErrors', defaults.interfaceOids.some(e => e.key === 'crcErrors'));

        const base = await getSwitchAuditConfig();
        const effective = await getEffectiveOidConfig({
            switchAuditOids: [
                { key: 'vtest', label: 'Vendor Test', oid: '1.3.6.1.4.1.999.1', type: 'gauge' }
            ]
        });
        ok('extra_config menambah OID custom', effective.customOids.some(e => e.key === 'vtest'));
        ok('jumlah custom bertambah satu', effective.customOids.length === base.customOids.length + 1);

        // Simpan & reset konfigurasi (memakai file sementara)
        await saveSwitchAuditConfig({
            interfaceOids: [
                { key: 'testPkt', label: 'Test Packet', oid: '1.3.6.1.2.1.2.2.1.11', type: 'counter', unit: 'pkt', enabled: true, warning: 5, critical: 20 }
            ],
            customOids: [
                { key: 'testGauge', label: 'Test Gauge', oid: '1.3.6.1.4.1.999.2.0', type: 'gauge', warning: 1, critical: 2 }
            ]
        });
        let saved = await getSwitchAuditConfig();
        ok('konfigurasi tersimpan', saved.interfaceOids.length === 1 && saved.interfaceOids[0].key === 'testPkt');
        ok('OID custom tersimpan', saved.customOids.length === 1 && saved.customOids[0].warning === 1);

        let duplicateRejected = false;
        try {
            await saveSwitchAuditConfig({
                interfaceOids: [{ key: 'dupe', oid: '1.3.6.1.4.1.1' }],
                customOids: [{ key: 'dupe', oid: '1.3.6.1.4.1.2' }]
            });
        } catch (e) {
            duplicateRejected = /duplikat/i.test(e.message);
        }
        ok('key duplikat ditolak', duplicateRejected);

        await resetSwitchAuditConfig();
        saved = await getSwitchAuditConfig();
        ok('reset mengembalikan default', saved.interfaceOids.some(e => e.key === 'inUcastPkts') && !saved.interfaceOids.some(e => e.key === 'testPkt'));
    }

    console.log('\n=== Engine: delta counter, pps, findings ===');
    {
        const realNow = Date.now;
        let clock = 1700000000000;
        Date.now = () => clock;

        try {
            const host = `test-switch-${Math.random().toString(36).slice(2)}`;

            const payload = (pkts, crc, psu) => ({
                sysUpTimeTicks: 100000000,
                interfaces: [{
                    index: '1',
                    name: '1/1',
                    adminStatus: 1,
                    operStatus: 1,
                    lastChange: 0,
                    inOctets: 0,
                    outOctets: 0,
                    inErrors: 0,
                    outErrors: 0,
                    inDiscards: 0,
                    outDiscards: 0,
                    inUcastPkts: pkts,
                    crcErrors: crc
                }],
                extraInterfaceOids: [
                    { key: 'inUcastPkts', label: 'Inbound Unicast', unit: 'pkt', warning: null, critical: null },
                    { key: 'crcErrors', label: 'CRC / FCS Errors', unit: 'err', warning: 1, critical: 10 }
                ],
                customMetrics: [
                    { key: 'psu1', label: 'PSU 1', oid: '1.3.6.1.4.1.999.1', unit: '', value: psu, warning: 2, critical: 4 }
                ]
            });

            let result = computeSwitchAudit(host, payload(1000, 0, 0));
            ok('counter mentah tersimpan', result.interfaces[0].inUcastPkts === 1000);
            ok('polling pertama belum ada delta', result.interfaces[0].inUcastPkts_delta === 0);
            ok('extra_metrics dikembalikan', Array.isArray(result.extra_metrics.interface_oids) && result.extra_metrics.custom.length === 1);

            clock += 30000;
            result = computeSwitchAudit(host, payload(4000, 2, 1));
            ok('delta paket = 3000', result.interfaces[0].inUcastPkts_delta === 3000);
            ok('pps paket = 100', Math.abs(result.interfaces[0].inUcastPkts_pps - 100) < 0.01, `(got ${result.interfaces[0].inUcastPkts_pps})`);
            ok('delta CRC = 2', result.interfaces[0].crcErrors_delta === 2);
            ok('warning CRC muncul', result.findings.some(f => f.severity === 'warning' && /CRC/.test(f.issue)));
            ok('health score menjadi Peringatan', result.health_score === 'Peringatan', `(got ${result.health_score})`);

            clock += 30000;
            result = computeSwitchAudit(host, payload(5000, 30, 5));
            ok('critical CRC muncul', result.findings.some(f => f.severity === 'critical' && /CRC/.test(f.issue)));
            ok('custom metric PSU kritis', result.findings.some(f => f.severity === 'critical' && /PSU 1/.test(f.issue)));
            ok('health score menjadi Kritis', result.health_score === 'Kritis', `(got ${result.health_score})`);
            ok('custom value terbaru terbaca', result.extra_metrics.custom[0].value === 5);
        } finally {
            Date.now = realNow;
        }
    }

    console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
    try { fs.rmSync(TEMP_CONFIG, { force: true }); } catch (_) { }
})().catch(err => {
    console.error('\nFAILED:', err.message);
    process.exit(1);
});
