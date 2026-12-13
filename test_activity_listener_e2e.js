/**
 * test_activity_listener_e2e.js
 *
 * Uji end-to-end Activity Listener tanpa menyentuh switch asli:
 * - start listener pada port tinggi,
 * - kirim syslog UDP,
 * - kirim SNMP trap LinkDown,
 * - pastikan keduanya tersimpan.
 *
 * Jalankan: node test_activity_listener_e2e.js (atau bun test_activity_listener_e2e.js)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dgram = require('dgram');
const snmp = require('net-snmp');

const portBase = 12000 + (process.pid % 1000);
const TRAP_PORT = portBase;
const SYSLOG_PORT = portBase + 1000;
const STORE = path.join(os.tmpdir(), `opencode-activity-e2e-${process.pid}.json`);

process.env.SWITCH_ACTIVITY_LOG_PATH = STORE;
process.env.SNMP_TRAP_PORT = String(TRAP_PORT);
process.env.SYSLOG_PORT = String(SYSLOG_PORT);
process.env.ACTIVITY_LISTENER_ENABLED = 'true';
process.env.ACTIVITY_PUBLISH_ENABLED = 'false';

const listener = require('./src/services/activity_listener');
const store = require('./src/services/activity_store');

let passed = 0;
function ok(name, cond, extra = '') {
    assert.ok(cond, name);
    passed++;
    console.log(`  [PASS] ${name} ${extra}`);
}

(async () => {
    await listener.start();
    await new Promise(r => setTimeout(r, 400));

    // 1. Syslog
    const syslogSocket = dgram.createSocket('udp4');
    const syslogMessage = Buffer.from('<12>Dec 14 10:00:00 sw-lab LINK: Port Gi1/1 down');
    await new Promise(resolve => {
        syslogSocket.send(syslogMessage, 0, syslogMessage.length, SYSLOG_PORT, '127.0.0.1', () => {
            syslogSocket.close();
            resolve();
        });
    });

    // 2. SNMP trap LinkDown (v1)
    await new Promise(resolve => {
        const session = snmp.createSession('127.0.0.1', 'public', {
            port: TRAP_PORT + 1,
            trapPort: TRAP_PORT
        });
        session.trap(snmp.TrapType.LinkDown, [
            { oid: '1.3.6.1.2.1.2.2.1.1', type: snmp.ObjectType.Integer, value: 5 }
        ], (err) => {
            if (err) console.error('SEND_ERR', err.message);
            try { session.close(); } catch (_) { }
            resolve();
        });
    });

    await new Promise(r => setTimeout(r, 900));
    const result = await store.query({ limit: 20 });
    console.log('  events:', result.events.map(e => `${e.type}/${e.category}`).join(', '));

    ok('syslog diterima', result.events.some(e => e.type === 'syslog' && e.severity === 'warning' && /Port Gi1\/1 down/.test(e.message)));
    ok('trap LinkDown diterima', result.events.some(e => e.type === 'trap' && e.category === 'linkDown' && /ifIndex 5/.test(e.message)));

    const status = listener.getStatus();
    ok('trap listener listening', status.trap.status === 'listening', `(port ${status.trap.port})`);
    ok('syslog listener listening', status.syslog.status === 'listening', `(port ${status.syslog.port})`);

    listener.stop();
    await store.clearEvents();
    try { fs.rmSync(STORE, { force: true }); } catch (_) { }

    console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
    process.exit(0);
})().catch(async err => {
    console.error('\nFAILED:', err.stack || err.message);
    try { listener.stop(); } catch (_) { }
    try { await store.clearEvents(); } catch (_) { }
    try { fs.rmSync(STORE, { force: true }); } catch (_) { }
    process.exit(1);
});
