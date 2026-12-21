import { describe, test, expect, afterAll } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';

const TEMP_CONFIG = path.join(os.tmpdir(), `arifin-switch-audit-oids-${process.pid}.json`);
process.env.SWITCH_AUDIT_OIDS_PATH = TEMP_CONFIG;

const oidConfig = require('../../src/config/switch_audit_oids');
const engine = require('../../src/parsers/switch_audit_engine');

afterAll(async () => {
    try { await oidConfig.resetSwitchAuditConfig(); } catch (_) {}
    try { fs.rmSync(TEMP_CONFIG, { force: true }); } catch (_) {}
});

describe('switch_audit_oids config', () => {
    test('normalizeOid dan normalizeEntry memvalidasi input', () => {
        expect(oidConfig.normalizeOid('.1.3.6.1.2.1')).toBe('1.3.6.1.2.1');
        expect(oidConfig.normalizeOid('sysDescr')).toBe('');
        expect(oidConfig.normalizeOid('1.3.6')).toBe('1.3.6');
        expect(oidConfig.normalizeOid('1')).toBe('');

        const e = oidConfig.normalizeEntry({ key: 'my key!', label: 'Test', oid: '.1.3.6.1.4.1.1', type: 'gauge', warning: '2' });
        expect(e.key).toBe('mykey');
        expect(e.oid).toBe('1.3.6.1.4.1.1');
        expect(e.type).toBe('gauge');
        expect(e.warning).toBe(2);
        expect(oidConfig.normalizeEntry({ key: '', oid: '1.3.6' })).toBeNull();
        expect(oidConfig.normalizeEntry({ key: 'k', oid: 'bad' })).toBeNull();
    });

    test('default config, extra_config, save, duplikat ditolak, reset', async () => {
        await oidConfig.resetSwitchAuditConfig();
        const defaults = oidConfig.getDefaultSwitchAuditConfig();
        expect(defaults.interfaceOids.length).toBeGreaterThanOrEqual(8);
        expect(defaults.interfaceOids.some(e => e.key === 'inUcastPkts')).toBe(true);
        expect(defaults.interfaceOids.some(e => e.key === 'crcErrors')).toBe(true);

        const base = await oidConfig.getSwitchAuditConfig();
        const effective = await oidConfig.getEffectiveOidConfig({
            switchAuditOids: [
                { key: 'vtest', label: 'Vendor Test', oid: '1.3.6.1.4.1.999.1', type: 'gauge' }
            ]
        });
        expect(effective.customOids.some(e => e.key === 'vtest')).toBe(true);
        expect(effective.customOids.length).toBe(base.customOids.length + 1);

        await oidConfig.saveSwitchAuditConfig({
            interfaceOids: [{ key: 'testPkt', label: 'Test Packet', oid: '1.3.6.1.2.1.2.2.1.11', type: 'counter', unit: 'pkt', enabled: true, warning: 5, critical: 20 }],
            customOids: [{ key: 'testGauge', label: 'Test Gauge', oid: '1.3.6.1.4.1.999.2.0', type: 'gauge', warning: 1, critical: 2 }]
        });
        const saved = await oidConfig.getSwitchAuditConfig();
        expect(saved.interfaceOids.length).toBe(1);
        expect(saved.interfaceOids[0].key).toBe('testPkt');
        expect(saved.customOids[0].warning).toBe(1);

        await expect(oidConfig.saveSwitchAuditConfig({
            interfaceOids: [{ key: 'dupe', oid: '1.3.6.1.4.1.1' }],
            customOids: [{ key: 'dupe', oid: '1.3.6.1.4.1.2' }]
        })).rejects.toThrow(/duplikat/i);

        await expect(oidConfig.saveSwitchAuditConfig({ interfaceOids: [], customOids: [] })).rejects.toThrow(/Minimal satu OID/);

        await oidConfig.resetSwitchAuditConfig();
        const reset = await oidConfig.getSwitchAuditConfig();
        expect(reset.interfaceOids.some(e => e.key === 'inUcastPkts')).toBe(true);
        expect(reset.interfaceOids.some(e => e.key === 'testPkt')).toBe(false);
    });
});

describe('switch_audit_engine', () => {
    test('formatBps dan calculateBps termasuk counter wrap', () => {
        expect(engine.formatBps(null)).toBe('menghitung...');
        expect(engine.formatBps(500)).toBe('500 bps');
        expect(engine.formatBps(1500)).toBe('1.5 Kbps');
        expect(engine.formatBps(2500000)).toBe('2.50 Mbps');
        expect(engine.formatBps(2500000000)).toBe('2.50 Gbps');

        expect(engine.calculateBps(1000, 0, 0)).toBe(0);
        expect(engine.calculateBps(1000, 0, 10)).toBe(800);
        expect(engine.calculateBps(10, 4294967290, 10)).toBe(13); // 32-bit wrap (16 bytes * 8 / 10 detik)
        expect(engine.calculateBps(5000000000000, 0, 1)).toBe(0); // spike filter
    });

    test('computeSwitchAudit polling pertama, delta, pps, findings, custom metric', () => {
        const realNow = Date.now;
        let clock = 1700000000000;
        Date.now = () => clock;
        try {
            const host = `unit-switch-${Math.random().toString(36).slice(2)}`;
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

            let res = engine.computeSwitchAudit(host, payload(1000, 0, 0));
            expect(res.health_score).toBe('Normal');
            expect(res.total_interfaces).toBe(1);
            expect(res.active_interfaces).toBe(1);
            expect(res.interfaces[0].inUcastPkts).toBe(1000);
            expect(res.interfaces[0].inUcastPkts_delta).toBe(0);
            expect(res.extra_metrics.custom.length).toBe(1);

            clock += 30000;
            res = engine.computeSwitchAudit(host, payload(4000, 2, 1));
            expect(res.interfaces[0].inUcastPkts_delta).toBe(3000);
            expect(res.interfaces[0].inUcastPkts_pps).toBeCloseTo(100, 3);
            expect(res.interfaces[0].crcErrors_delta).toBe(2);
            expect(res.findings.some(f => f.severity === 'warning' && /CRC/.test(f.issue))).toBe(true);
            expect(res.health_score).toBe('Peringatan');

            clock += 30000;
            res = engine.computeSwitchAudit(host, payload(5000, 30, 5));
            expect(res.findings.some(f => f.severity === 'critical' && /CRC/.test(f.issue))).toBe(true);
            expect(res.findings.some(f => f.severity === 'critical' && /PSU 1/.test(f.issue))).toBe(true);
            expect(res.health_score).toBe('Kritis');
        } finally {
            Date.now = realNow;
        }
    });

    test('computeSwitchAudit admin down, down fault, flapping, suhu/cpu/ram/psu/fan', () => {
        const host = `unit-switch-${Math.random().toString(36).slice(2)}`;
        const res = engine.computeSwitchAudit(host, {
            sysUpTimeTicks: 100000,
            interfaces: [
                { index: '1', name: 'admin-down', adminStatus: 2, operStatus: 2, lastChange: 0 },
                { index: '2', name: 'fault-down', adminStatus: 1, operStatus: 2, lastChange: 0 },
                { index: '3', name: 'flapping', adminStatus: 1, operStatus: 1, lastChange: 99990 }
            ],
            temperatureC: 66,
            cpuUsage: 96,
            ramUsagePct: 96,
            hardwareHealth: { psuFault: true, fanFault: true, stackFault: true }
        });
        expect(res.down_interfaces).toBe(2);
        expect(res.flapping_interfaces).toBe(1);
        expect(res.health_score).toBe('Kritis');
        expect(res.findings.some(f => /Suhu Kritis/.test(f.issue))).toBe(true);
        expect(res.findings.some(f => /Beban CPU Kritis/.test(f.issue))).toBe(true);
        expect(res.findings.some(f => /Penggunaan Memori Kritis/.test(f.issue))).toBe(true);
        expect(res.findings.some(f => /PSU Fault/.test(f.issue))).toBe(true);
        expect(res.findings.some(f => /Fan Fault/.test(f.issue))).toBe(true);
        expect(res.findings.some(f => /Stack Role/.test(f.issue))).toBe(true);
        // findings critical harus diurutkan lebih dulu
        expect(res.findings[0].severity).toBe('critical');
    });
});
