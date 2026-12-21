import { describe, test, expect } from 'bun:test';

const engine = require('../../src/parsers/server_audit_engine');

describe('server_audit_engine', () => {
    test('matchPattern mendukung exact, prefix, dan wildcard', () => {
        expect(engine.matchPattern('ILSMonitor', 'ilsmonitor')).toBe(true);
        expect(engine.matchPattern('ILSMonitor', 'ils')).toBe(true);
        expect(engine.matchPattern('ILSM', 'ilsmonitor')).toBe(true);
        expect(engine.matchPattern('ILSMonitor*', 'ILSMonitor*')).toBe(true);
        expect(engine.matchPattern('Service A', 'service*')).toBe(true);
        expect(engine.matchPattern('Service A', 'Service B')).toBe(false);
        expect(engine.matchPattern('', 'x')).toBe(false);
    });

    test('computeServerAudit menilai proses, service, unlisted, resource, ucd', async () => {
        const host = `audit-unit-${Math.random().toString(36).slice(2)}`;
        const res = await engine.computeServerAudit(host, {
            processes: [
                { pid: 100, name: 'monitor.exe', path: 'C:/app/monitor.exe', status: 'running', type: 'application', cpu: 10, memoryKb: 2048 },
                { pid: 101, name: 'worker.exe', path: 'C:/app/worker.exe', status: 'notRunnable', type: 'application', cpu: 0, memoryKb: 512 },
                { pid: 102, name: 'rogue.exe', path: 'C:/tmp/rogue.exe', status: 'running', type: 'application', cpu: 60, memoryKb: 1024 },
                { pid: 103, name: 'svchost.exe', status: 'running', type: 'operatingSystem' },
                { pid: 104, name: 'svchost.exe', type: 'application', status: 'running' }
            ],
            services: [
                { name: 'SNMP', operatingState: 'active' },
                { name: 'WinRM', operatingState: 'paused' }
            ],
            ucdProcs: [
                { name: 'snmpd', errorFlag: 1, count: 0, min: 1, max: 2, errorMessage: 'snmpd not running' }
            ],
            watchlist: [
                { name: 'Monitor ARIFIN', match: { name: 'monitor*' }, expectedCount: 1, severity: 'critical' },
                { name: 'Worker', match: { name: 'worker.exe' }, expectedCount: 1, severity: 'warning' },
                { name: 'Missing App', match: { name: 'missing.exe' }, expectedCount: 1, severity: 'critical' },
                { name: 'SNMP Service', match: { type: 'service', name: 'SNMP' }, severity: 'warning' },
                { name: 'WinRM Service', match: { type: 'service', name: 'WinRM' }, severity: 'warning' }
            ],
            systemMetrics: {
                cpu_usage: '96',
                ram_usage_pct: '86',
                disk_usage_pct: '96',
                sys_uptime: '5d 2h'
            }
        });

        expect(res.summary.total_watchlist).toBe(5);
        expect(res.summary.running_apps).toBe(2); // Monitor ARIFIN + SNMP Service
        expect(res.summary.needs_check).toBe(2);  // Worker + WinRM
        expect(res.summary.dead_apps).toBe(1);    // Missing App
        expect(res.watchlist[0].status).toBe('MATI');
        expect(res.watchlist.some(w => w.name === 'WinRM Service' && w.status === 'PERLU DICEK')).toBe(true);
        expect(res.watchlist.some(w => w.name === 'Worker' && w.status === 'PERLU DICEK')).toBe(true);
        expect(res.unlisted_processes.some(p => p.name === 'rogue.exe')).toBe(true);
        expect(res.unlisted_processes.some(p => p.name === 'svchost.exe')).toBe(false);
        expect(res.findings.some(f => /rogue\.exe/.test(f.issue))).toBe(true);
        expect(res.findings.some(f => /CPU Load/.test(f.component))).toBe(true);
        expect(res.findings.some(f => /RAM Usage/.test(f.component))).toBe(true);
        expect(res.findings.some(f => /Disk Storage/.test(f.component))).toBe(true);
        expect(res.findings.some(f => /UCD Process: snmpd/.test(f.component))).toBe(true);
        expect(res.health_score.level).toBe('Kritis');
        expect(res.health_score.score).toBeLessThanOrEqual(70);
    });

    test('computeServerAudit kondisi normal bernilai 100', async () => {
        const host = `audit-ok-${Math.random().toString(36).slice(2)}`;
        const res = await engine.computeServerAudit(host, {
            processes: [
                { pid: 1, name: 'app.exe', status: 'running', type: 'application', cpu: 5, memoryKb: 1000 }
            ],
            watchlist: [
                { name: 'App', match: { name: 'app.exe' }, expectedCount: 1, severity: 'critical' }
            ],
            systemMetrics: { cpu_usage: '10', ram_usage_pct: '20', disk_usage_pct: '30' }
        });
        expect(res.health_score.level).toBe('Normal');
        expect(res.health_score.score).toBe(100);
        expect(res.watchlist[0].status).toBe('BERJALAN');
        expect(res.findings.length).toBe(0);
    });

    test('checkTcpPort cepat gagal untuk port tertutup di localhost', async () => {
        const r = await engine.checkTcpPort('127.0.0.1', 1, 300);
        expect(r.ok).toBe(false);
        expect(typeof r.error).toBe('string');
        const missing = await engine.checkTcpPort('', null, 100);
        expect(missing.ok).toBe(false);
    });
});
