/**
 * test_activity_log.js
 *
 * Uji parser SNMP trap/syslog dan penyimpanan Activity Log.
 * Jalankan: node test_activity_log.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEMP_STORE = path.join(os.tmpdir(), `opencode-activity-${process.pid}.json`);
process.env.SWITCH_ACTIVITY_LOG_PATH = TEMP_STORE;
process.env.ACTIVITY_LISTENER_ENABLED = 'false';
process.env.ACTIVITY_PUBLISH_ENABLED = 'false';

const { parseSyslog, buildTrapEvent } = require('./src/services/activity_listener');
const activityStore = require('./src/services/activity_store');

let passed = 0;
function ok(name, cond, extra = '') {
    assert.ok(cond, name);
    passed++;
    console.log(`  [PASS] ${name} ${extra}`);
}

(async () => {
    console.log('\n=== Syslog parser ===');
    {
        const rfc5424 = parseSyslog(
            '<12>1 2026-12-14T10:00:00Z sw1 switch-app 123 ID47 - Link down on Gi1/1',
            { address: '10.0.0.1' }
        );
        ok('RFC5424 terurai', !!rfc5424);
        ok('severity warning (PRI 12)', rfc5424.severity === 'warning', `(got ${rfc5424.severity})`);
        ok('app name terbaca', rfc5424.category === 'switch-app');
        ok('source IP terbaca', rfc5424.source_ip === '10.0.0.1');
        ok('message terbaca', /Link down/.test(rfc5424.message));

        const rfc3164 = parseSyslog(
            '<14>Dec 14 10:00:00 sw1 LINK: Port 1 down',
            { address: '10.0.0.2' }
        );
        ok('RFC3164 terurai', !!rfc3164);
        ok('PRI info dinaikkan karena kata "down"', rfc3164.severity === 'warning', `(got ${rfc3164.severity})`);
        ok('hostname terbaca', rfc3164.details.hostname === 'sw1');

        const critical = parseSyslog('<34>1 2026-12-14T10:00:00Z sw1 app - - - Fatal temperature', { address: '10.0.0.3' });
        ok('PRI kritikal terbaca', critical.severity === 'critical', `(got ${critical.severity})`);

        const debug = parseSyslog('<15>1 2026-12-14T10:00:00Z sw1 app - - - debug packet', { address: '10.0.0.4' });
        ok('PRI debug terbaca', debug.severity === 'debug', `(got ${debug.severity})`);
    }

    console.log('\n=== SNMP trap parser ===');
    {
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
        ok('trap v2 linkDown terdeteksi', linkDown.category === 'linkDown');
        ok('severity warning', linkDown.severity === 'warning');
        ok('ifIndex terbaca', linkDown.details.if_index === '5', `(got ${linkDown.details.if_index})`);
        ok('message memuat ifIndex', /ifIndex 5/.test(linkDown.message));
        ok('sysName terbaca', linkDown.details.sys_name === 'SW-LAB');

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
        ok('trap linkUp info', linkUp.category === 'linkUp' && linkUp.severity === 'info');

        const v1 = buildTrapEvent({
            pdu: {
                type: 164,
                generic: 2,
                specific: 0,
                enterprise: '1.3.6.1.4.1.9.9.1',
                agentAddr: '10.0.0.11',
                varbinds: [{ oid: '1.3.6.1.2.1.2.2.1.1', value: 7 }]
            },
            rinfo: { address: '10.0.0.11' }
        });
        ok('trap v1 linkDown terdeteksi', v1.category === 'linkDown' && v1.severity === 'warning');
        ok('agent addr v1 terbaca', v1.source_ip === '10.0.0.11');

        const enterprise = buildTrapEvent({
            pdu: {
                type: 167,
                varbinds: [
                    { oid: '1.3.6.1.6.3.1.1.4.1.0', value: '1.3.6.1.4.1.999.0.1' },
                    { oid: '1.3.6.1.4.1.999.1.1', value: 'fan failure detected' }
                ]
            },
            rinfo: { address: '10.0.0.12' }
        });
        ok('enterprise trap terdeteksi', enterprise.category === 'enterprise');
        ok('kata kunci error menaikkan severity', enterprise.severity === 'warning');
    }

    console.log('\n=== Activity store ===');
    {
        const first = await activityStore.addEvent({
            type: 'syslog', severity: 'info', category: 'app', message: 'hello', source_ip: '10.1.1.1'
        });
        ok('event tersimpan', !!first && first.id);

        const duplicate = await activityStore.addEvent({
            type: 'syslog', severity: 'warning', category: 'app', message: 'hello', source_ip: '10.1.1.1'
        });
        ok('event duplikat digabung (count=2)', duplicate.count === 2, `(got ${duplicate.count})`);
        ok('severity dinamis naik ke warning', duplicate.severity === 'warning');

        await activityStore.addEvent({
            type: 'trap', severity: 'critical', category: 'linkDown', message: 'Link DOWN', source_ip: '10.1.1.2'
        });

        let result = await activityStore.query({ limit: 10 });
        ok('total event benar (2)', result.total === 2, `(got ${result.total})`);
        ok('filter type=trap', (await activityStore.query({ type: 'trap' })).total === 1);
        ok('filter severity=critical', (await activityStore.query({ severity: 'critical' })).total === 1);
        ok('filter source_ip', (await activityStore.query({ source_ip: '10.1.1.1' })).total === 1);
        ok('stats critical=1', result.stats.critical === 1);

        await activityStore.clearEvents();
        result = await activityStore.query({ limit: 10 });
        ok('clear mengosongkan log', result.total === 0);
    }

    try { fs.rmSync(TEMP_STORE, { force: true }); } catch (_) { }
    console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
})().catch(err => {
    console.error('\nFAILED:', err.stack || err.message);
    process.exit(1);
});
