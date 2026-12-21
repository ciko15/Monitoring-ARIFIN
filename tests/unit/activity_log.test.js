import { describe, test, expect, afterAll } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';

const TEMP_STORE = path.join(os.tmpdir(), `arifin-activity-unit-${process.pid}.json`);
process.env.SWITCH_ACTIVITY_LOG_PATH = TEMP_STORE;
process.env.ACTIVITY_LISTENER_ENABLED = 'false';
process.env.ACTIVITY_PUBLISH_ENABLED = 'false';

const { parseSyslog, buildTrapEvent, severityFromCode } = require('../../src/services/activity_listener');
const activityStore = require('../../src/services/activity_store');

afterAll(async () => {
    await activityStore.clearEvents();
    await activityStore.flush();
    try { fs.rmSync(TEMP_STORE, { force: true }); } catch (_) {}
});

describe('activity_listener', () => {
    test('severityFromCode sesuai syslog PRI', () => {
        expect(severityFromCode(0)).toBe('critical');
        expect(severityFromCode(3)).toBe('critical');
        expect(severityFromCode(4)).toBe('warning');
        expect(severityFromCode(5)).toBe('info');
        expect(severityFromCode(6)).toBe('info');
        expect(severityFromCode(7)).toBe('debug');
    });

    test('parseSyslog format RFC5424', () => {
        const r = parseSyslog('<12>1 2026-12-14T10:00:00Z sw1 switch-app 123 ID47 - Link down on Gi1/1', { address: '10.0.0.1' });
        expect(r.type).toBe('syslog');
        expect(r.severity).toBe('warning');
        expect(r.category).toBe('switch-app');
        expect(r.source_ip).toBe('10.0.0.1');
        expect(r.message).toContain('Link down');
        expect(r.details.hostname).toBe('sw1');
        expect(r.details.app_name).toBe('switch-app');
        expect(r.details.severity_code).toBe(4);
        expect(r.details.raw).toContain('Link down');
    });

    test('parseSyslog format RFC3164 + eskalasi kata kunci + PRI debug', () => {
        const rfc3164 = parseSyslog('<14>Dec 14 10:00:00 sw1 LINK: Port 1 down', { address: '10.0.0.2' });
        expect(rfc3164.severity).toBe('warning');
        expect(rfc3164.details.hostname).toBe('sw1');
        expect(rfc3164.details.app_name).toBe('LINK');
        expect(rfc3164.message).toContain('Port 1');

        const critical = parseSyslog('<34>1 2026-12-14T10:00:00Z sw1 app - - - Fatal temperature', { address: '10.0.0.3' });
        expect(critical.severity).toBe('critical');

        const debug = parseSyslog('<15>1 2026-12-14T10:00:00Z sw1 app - - - debug packet', { address: '10.0.0.4' });
        expect(debug.severity).toBe('debug');

        expect(parseSyslog('', {})).toBeNull();
        const noPri = parseSyslog('plain message', { address: '10.0.0.5' });
        expect(noPri.severity).toBe('info');
        expect(noPri.message).toBe('plain message');
    });

    test('buildTrapEvent SNMP v2 linkDown/linkUp/enterprise', () => {
        const linkDown = buildTrapEvent({
            pdu: {
                type: 167,
                varbinds: [
                    { oid: '1.3.6.1.6.3.1.1.4.1.0', value: '1.3.6.1.6.3.1.1.5.3' },
                    { oid: '1.3.6.1.2.1.2.2.1.1', value: 5 },
                    { oid: '1.3.6.1.2.1.1.5.0', value: 'SW-LAB' }
                ]
            },
            rinfo: { address: '10.0.0.10' }
        });
        expect(linkDown.type).toBe('trap');
        expect(linkDown.category).toBe('linkDown');
        expect(linkDown.severity).toBe('warning');
        expect(linkDown.message).toContain('ifIndex 5');
        expect(linkDown.source_ip).toBe('10.0.0.10');
        expect(linkDown.details.if_index).toBe('5');
        expect(linkDown.details.sys_name).toBe('SW-LAB');
        expect(linkDown.details.varbinds.length).toBe(3);

        const linkUp = buildTrapEvent({
            pdu: {
                type: 167,
                varbinds: [
                    { oid: '1.3.6.1.6.3.1.1.4.1.0', value: '1.3.6.1.6.3.1.1.5.4' },
                    { oid: '1.3.6.1.2.1.2.2.1.1', value: 5 }
                ]
            },
            rinfo: { address: '10.0.0.10' }
        });
        expect(linkUp.category).toBe('linkUp');
        expect(linkUp.severity).toBe('info');

        const enterprise = buildTrapEvent({
            pdu: {
                type: 167,
                varbinds: [
                    { oid: '1.3.6.1.6.3.1.1.4.1.0', value: '1.3.6.1.4.1.999.0.1' },
                    { oid: '1.3.6.1.4.1.999.1.0', value: Buffer.from('power failure') }
                ]
            },
            rinfo: { address: '10.0.0.11' }
        });
        expect(enterprise.category).toBe('enterprise');
        expect(enterprise.severity).toBe('warning');
        expect(enterprise.message).toContain('Enterprise trap');

        expect(buildTrapEvent({})).toBeNull();
    });

    test('buildTrapEvent SNMP v1 generic trap', () => {
        const v1 = buildTrapEvent({
            pdu: {
                type: 0,
                generic: 2,
                specific: 0,
                enterprise: '1.3.6.1.4.1.9',
                varbinds: [{ oid: '1.3.6.1.2.1.2.2.1.1', value: 3 }]
            },
            rinfo: { address: '10.0.0.12' }
        });
        expect(v1.category).toBe('linkDown');
        expect(v1.severity).toBe('warning');
        expect(v1.details.generic).toBe(2);
        expect(v1.details.enterprise).toBe('1.3.6.1.4.1.9');
    });
});

describe('activity_store', () => {
    test('addEvent, dedupe 15 detik, query filter, stats, clear', async () => {
        await activityStore._reset();
        await activityStore.clearEvents();

        const first = await activityStore.addEvent({
            type: 'trap',
            severity: 'warning',
            category: 'linkDown',
            message: 'Link DOWN (ifIndex 5)',
            source_ip: '10.0.0.1',
            details: { if_index: '5' }
        });
        expect(first.id).toMatch(/^evt-\d+$/);
        expect(first.count).toBe(1);
        expect(first.severity).toBe('warning');

        const dup = await activityStore.addEvent({
            type: 'trap',
            severity: 'critical',
            category: 'linkDown',
            message: 'Link DOWN (ifIndex 5)',
            source_ip: '10.0.0.1'
        });
        expect(dup.id).toBe(first.id);
        expect(dup.count).toBe(2);
        expect(dup.severity).toBe('critical');

        await activityStore.addEvent({
            type: 'syslog',
            severity: 'info',
            category: 'switch-app',
            message: 'Configuration changed',
            source_ip: '10.0.0.2',
            equipment_name: 'Switch B'
        });
        await activityStore.addEvent({
            type: 'syslog',
            severity: 'debug',
            category: 'app',
            message: 'debug packet',
            source_ip: '10.0.0.3'
        });

        const all = await activityStore.query({});
        expect(all.total).toBe(3);
        expect(all.stats.total).toBe(3);
        expect(all.stats.critical).toBe(1);
        expect(all.stats.warning).toBe(0);
        expect(all.stats.info).toBe(1);
        expect(all.stats.debug).toBe(1);

        const traps = await activityStore.query({ type: 'trap', severity: 'critical' });
        expect(traps.total).toBe(1);
        expect(traps.events[0].category).toBe('linkDown');

        const byText = await activityStore.query({ q: 'switch b' });
        expect(byText.total).toBe(1);
        expect(byText.events[0].source_ip).toBe('10.0.0.2');

        const byIp = await activityStore.query({ source_ip: '10.0.0.3' });
        expect(byIp.total).toBe(1);

        expect(activityStore.normalizeSeverity('ERROR')).toBe('critical');
        expect(activityStore.normalizeSeverity('warn')).toBe('warning');
        expect(activityStore.normalizeSeverity('')).toBe('info');

        await activityStore.flush();
        expect(fs.existsSync(TEMP_STORE)).toBe(true);
        const persisted = JSON.parse(fs.readFileSync(TEMP_STORE, 'utf8'));
        expect(Array.isArray(persisted.events)).toBe(true);
        expect(persisted.events.length).toBe(3);

        await activityStore.clearEvents();
        expect(activityStore.getStats().total).toBe(0);
        expect((await activityStore.query({})).events).toEqual([]);
        expect(await activityStore.addEvent({ message: '' })).toBeNull();
    });
});
