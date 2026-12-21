import { describe, test, expect, afterAll } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Gunakan file sementara untuk config OID switch audit.
const TEMP_OID_CONFIG = path.join(os.tmpdir(), `arifin-snmp-network-oids-${process.pid}.json`);
process.env.SWITCH_AUDIT_OIDS_PATH = TEMP_OID_CONFIG;

// ── SNMP palsu (menggantikan snmp-native) ────────────────────────────────────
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
const originalSnmp = require.cache[snmpPath] || null;
require.cache[snmpPath] = {
    id: snmpPath,
    filename: snmpPath,
    loaded: true,
    exports: fakeSnmp
};

const parserPath = require.resolve('../../src/parsers/snmp_network_basic');
const configPath = require.resolve('../../src/config/switch_audit_oids');
if (require.cache[parserPath]) delete require.cache[parserPath];
if (require.cache[configPath]) delete require.cache[configPath];
const { pollSNMP } = require(parserPath);

afterAll(() => {
    if (originalSnmp) require.cache[snmpPath] = originalSnmp;
    else delete require.cache[snmpPath];
    try { fs.rmSync(TEMP_OID_CONFIG, { force: true }); } catch (_) {}
});

describe('snmp_network_basic (dengan SNMP mock)', () => {
    test('pollSNMP memetakan interface, counter tambahan, dan custom OID', async () => {
        const result = await pollSNMP('10.99.99.99', 'public', {
            port: 161,
            version: '2c',
            extraConfig: {
                switchAuditOids: [
                    { key: 'psu1', label: 'PSU 1', oid: '1.3.6.1.4.1.999.1.0', type: 'gauge', target: 'device', warning: 2, critical: 4 }
                ]
            }
        });

        expect(result.success).toBe(true);
        const audit = result.data.audit_switch || {};
        const iface = (audit.interfaces || [])[0] || {};
        expect(iface.name).toBeTruthy();
        expect(iface.inUcastPkts).toBe(500);
        expect(iface.outUcastPkts).toBe(400);
        expect(iface.crcErrors).toBe(0);
        expect(iface.inUcastPkts_delta).not.toBeUndefined();
        expect(Array.isArray(audit.extra_metrics?.interface_oids)).toBe(true);
        expect(audit.extra_metrics.interface_oids.some(e => e.key === 'inUcastPkts')).toBe(true);
        expect(audit.extra_metrics.custom.some(m => m.key === 'psu1' && m.value === 2)).toBe(true);
        expect(audit.findings.some(f => /PSU 1/.test(f.issue) && f.severity === 'warning')).toBe(true);
        expect(result.data.extra_metrics).toBeTruthy();
        expect(result.data.sys_name).toBe('FAKE-SWITCH');
    });
});
