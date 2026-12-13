/**
 * test_snmp_network_basic_oids.js
 *
 * Uji integrasi parser snmp_network_basic dengan modul snmp-native palsu.
 * Memastikan OID tambahan (counter paket, CRC, custom vendor) ikut dipolling,
 * dipetakan ke interface, dan dievaluasi oleh audit engine.
 *
 * Jalankan: node test_snmp_network_basic_oids.js
 */
const assert = require('assert');
const path = require('path');

// ── SNMP palsu ───────────────────────────────────────────────────────────────
const FLAT = [];
function add(prefix, index, value, type) {
    const oid = index === null ? prefix : `${prefix}.${index}`;
    FLAT.push({ oid, value, type: type || 'Counter64' });
}

// System MIB
add('1.3.6.1.2.1.1.1.0', null, 'Fake Switch OS v1.0');
add('1.3.6.1.2.1.1.2.0', null, '1.3.6.1.4.1.9.1.1');
add('1.3.6.1.2.1.1.3.0', null, '0 days, 1:00:00');
add('1.3.6.1.2.1.1.4.0', null, 'admin');
add('1.3.6.1.2.1.1.5.0', null, 'FAKE-SWITCH');
add('1.3.6.1.2.1.1.6.0', null, 'Lab');
add('1.3.6.1.2.1.2.1.0', null, 1);

// IF-MIB (satu port)
add('1.3.6.1.2.1.2.2.1.2', 1, 'GigabitEthernet1/1', 'OctetString');
add('1.3.6.1.2.1.31.1.1.1.1', 1, 'Gi1/1', 'OctetString');
add('1.3.6.1.2.1.2.2.1.7', 1, 1, 'Integer');
add('1.3.6.1.2.1.2.2.1.8', 1, 1, 'Integer');
add('1.3.6.1.2.1.2.2.1.9', 1, 0, 'TimeTicks');
add('1.3.6.1.2.1.2.2.1.13', 1, 0);
add('1.3.6.1.2.1.2.2.1.14', 1, 0);
add('1.3.6.1.2.1.2.2.1.19', 1, 0);
add('1.3.6.1.2.1.2.2.1.20', 1, 0);
add('1.3.6.1.2.1.2.2.1.10', 1, 1000);
add('1.3.6.1.2.1.2.2.1.16', 1, 2000);
add('1.3.6.1.2.1.31.1.1.1.6', 1, 500000);
add('1.3.6.1.2.1.31.1.1.1.10', 1, 600000);
add('1.3.6.1.2.1.31.1.1.1.15', 1, 1000);
add('1.3.6.1.2.1.2.2.1.5', 1, 1000000000);

// OID tambahan default
add('1.3.6.1.2.1.31.1.1.1.7', 1, 500);   // inUcastPkts
add('1.3.6.1.2.1.31.1.1.1.11', 1, 400);  // outUcastPkts
add('1.3.6.1.2.1.31.1.1.1.8', 1, 10);    // inMulticastPkts
add('1.3.6.1.2.1.31.1.1.1.12', 1, 20);   // outMulticastPkts
add('1.3.6.1.2.1.31.1.1.1.9', 1, 1);     // inBroadcastPkts
add('1.3.6.1.2.1.31.1.1.1.13', 1, 2);    // outBroadcastPkts
add('1.3.6.1.2.1.10.7.2.1.3', 1, 0);     // crcErrors
add('1.3.6.1.2.1.10.7.2.1.2', 1, 0);     // alignErrors

// Custom vendor OID
add('1.3.6.1.4.1.999.1.0', null, 2, 'Integer');

const fakeSnmp = {
    Versions: { SNMPv1: 0, SNMPv2c: 1 },
    Session: class FakeSession {
        constructor(opts) { this.opts = opts; }
        close() { }
        _match(prefix) {
            return FLAT
                .filter(v => v.oid === prefix || v.oid.startsWith(prefix + '.'))
                .map(v => ({
                    oid: v.oid.split('.').map(Number),
                    value: v.value,
                    type: v.type
                }));
        }
        get({ oid }, cb) {
            const key = oid.join('.');
            const vbs = this._match(key);
            cb(vbs.length ? null : new Error('noSuchObject'), vbs.slice(0, 1));
        }
        getAll({ oids }, cb) {
            const vbs = oids.map(o => this._match(o.join('.')).find(v => v.oid.join('.') === o.join('.'))).filter(Boolean);
            cb(null, vbs);
        }
        getSubtree({ oid }, cb) {
            cb(null, this._match(oid.join('.')));
        }
    }
};

const snmpPath = require.resolve('snmp-native');
require.cache[snmpPath] = {
    id: snmpPath,
    filename: snmpPath,
    loaded: true,
    exports: fakeSnmp
};

// Pastikan modul parser & config dimuat setelah mock terpasang.
const parserPath = path.join(__dirname, 'src/parsers/snmp_network_basic.js');
const configPath = path.join(__dirname, 'src/config/switch_audit_oids.js');
delete require.cache[require.resolve(parserPath)];
delete require.cache[require.resolve(configPath)];

const { pollSNMP } = require(parserPath);

let passed = 0;
function ok(name, cond, extra = '') {
    assert.ok(cond, name);
    passed++;
    console.log(`  [PASS] ${name} ${extra}`);
}

(async () => {
    console.log('\n=== Parser: OID tambahan ikut polling ===');
    const result = await pollSNMP('10.99.99.99', 'public', {
        port: 161,
        version: '2c',
        extraConfig: {
            switchAuditOids: [
                { key: 'psu1', label: 'PSU 1', oid: '1.3.6.1.4.1.999.1.0', type: 'gauge', target: 'device', warning: 2, critical: 4 }
            ]
        }
    });

    ok('pollSNMP sukses', result.success === true, result.error || '');
    const audit = result.data.audit_switch || {};
    const iface = (audit.interfaces || [])[0] || {};

    ok('interface terdeteksi', !!iface.name, `(${iface.name})`);
    ok('inUcastPkts terbaca', iface.inUcastPkts === 500, `(got ${iface.inUcastPkts})`);
    ok('outUcastPkts terbaca', iface.outUcastPkts === 400, `(got ${iface.outUcastPkts})`);
    ok('crcErrors terbaca', iface.crcErrors === 0, `(got ${iface.crcErrors})`);
    ok('delta paket tersedia', iface.inUcastPkts_delta !== undefined);
    ok('extra_metrics interface dikirim', Array.isArray(audit.extra_metrics?.interface_oids) && audit.extra_metrics.interface_oids.some(e => e.key === 'inUcastPkts'));

    ok('custom OID vendor terbaca', audit.extra_metrics?.custom?.some(m => m.key === 'psu1' && m.value === 2));
    ok('custom OID warning terpicu', (audit.findings || []).some(f => /PSU 1/.test(f.issue) && f.severity === 'warning'));
    ok('top-level extra_metrics tersedia', !!result.data.extra_metrics);

    console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
})().catch(err => {
    console.error('\nFAILED:', err.stack || err.message);
    process.exit(1);
});
