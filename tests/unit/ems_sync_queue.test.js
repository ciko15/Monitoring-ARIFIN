import { describe, test, expect, afterAll } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ems = require('../../src/connection/ems');
const { SyncManager } = require('../../src/utils/syncManager');
const RawEventQueue = require('../../src/services/raw_event_queue');

describe('ems (Solace AMQP helpers)', () => {
    test('normalizeSiteId, kategori, dan queue mapping', () => {
        expect(ems.normalizeSiteId(' wajj ')).toBe('WAJJ');
        expect(ems.normalizeSiteId('site satu!')).toBe('SITE_SATU_');
        expect(ems.getQueueByCategory('Navigation')).toBe('Q.NAV');
        expect(ems.getQueueByCategory('Support')).toBe('Q.SUP');
        expect(ems.getQueueByCategory('Unknown')).toBe('Q.SUP');
        expect(ems.getCategoryCode('Communication')).toBe('COM');
        expect(ems.getCategoryCode('Unknown')).toBe('SUP');

        expect(ems.resolveQueue('EVENT', 'equipment.telemetry.received', 'WAJJ')).toBe('EVT.EQUIPMENT.TELEMETRY');
        expect(ems.resolveQueue('COMMAND', 'configuration.threshold.apply', 'wajj')).toBe('CMD.CONFIG.WAJJ');
        expect(ems.resolveQueue('REQUEST', 'equipment.snapshot.requested', 'wajj')).toBe('REQ.EQUIPMENT.WAJJ');
        expect(ems.resolveQueue('RESPONSE', 'equipment.snapshot.responded', 'WAJJ')).toBe('RSP.EQUIPMENT');
        expect(() => ems.resolveQueue('NOPE', 'x', 'WAJJ')).toThrow(/Unsupported message pattern/);
        expect(() => ems.resolveQueue('EVENT', 'unknown.message', 'WAJJ')).toThrow(/Unsupported message name/);
    });

    test('buildMessageEnvelope dan isEmsEnabled', () => {
        process.env.SOURCE_SERVICE = 'TEST_SERVICE';
        const env = ems.buildMessageEnvelope('EVENT', 'equipment.telemetry.received', { a: 1 }, { appVersion: 'v1.2.3' });
        expect(env.header.REQUEST_TYPE).toBe('equipment.telemetry.received');
        expect(env.header.SOURCE_SERVICE).toBe('TEST_SERVICE');
        expect(env.header.APP_VERSION).toBe('v1.2.3');
        expect(env.body).toEqual({ a: 1 });
        expect(typeof env.header.TIMESTAMP).toBe('string');
        delete process.env.SOURCE_SERVICE;

        process.env.EMS_ENABLED = 'false';
        expect(ems.isEmsEnabled()).toBe(false);
        process.env.EMS_ENABLED = 'true';
        expect(ems.isEmsEnabled()).toBe(true);
    });
});

describe('SyncManager', () => {
    test('tidak mengirim bila bukan pusat', async () => {
        delete process.env.IS_CENTRAL;
        delete process.env.IS_PUSAT;
        let called = false;
        const originalFetch = global.fetch;
        global.fetch = async () => { called = true; return { ok: true, status: 200 }; };
        try {
            const mgr = new SyncManager({ getAllAirports: async () => [{ name: 'B1', ipBranch: '10.0.0.2' }] });
            const res = await mgr.pushConfigToBranches('limitations', { a: 1 });
            expect(res).toEqual([]);
            expect(called).toBe(false);
        } finally {
            global.fetch = originalFetch;
        }
    });

    test('mengirim ke cabang remote, melewati localhost, mencatat hasil per cabang', async () => {
        process.env.IS_CENTRAL = 'true';
        const calls = [];
        const originalFetch = global.fetch;
        global.fetch = async (url, options) => {
            calls.push({ url, options });
            if (url.includes('10.0.0.3')) throw new Error('timeout');
            return { ok: true, status: 200 };
        };
        try {
            const mgr = new SyncManager({
                getAllAirports: async () => [
                    { name: 'Lokal', ipBranch: '127.0.0.1' },
                    { name: 'Cabang A', ipBranch: '10.0.0.2' },
                    { name: 'Cabang B', ipBranch: '10.0.0.3' }
                ]
            });
            const res = await mgr.pushConfigToBranches('limitations', [{ id: 1 }]);
            expect(calls.length).toBe(2);
            expect(calls[0].url).toBe('http://10.0.0.2:3100/api/sync/config');
            expect(calls[0].options.method).toBe('POST');
            expect(calls[0].options.headers['X-Sync-Token']).toBe('ARIFIN-SYNC-2026');
            const body = JSON.parse(calls[0].options.body);
            expect(body.configType).toBe('limitations');
            expect(body.payload).toEqual([{ id: 1 }]);

            expect(res.length).toBe(2);
            expect(res[0]).toMatchObject({ name: 'Cabang A', ip: '10.0.0.2', success: true, status: 200 });
            expect(res[1]).toMatchObject({ name: 'Cabang B', ip: '10.0.0.3', success: false });
            expect(res[1].error).toContain('timeout');
        } finally {
            global.fetch = originalFetch;
            delete process.env.IS_CENTRAL;
        }
    });
});

describe('RawEventQueue', () => {
    const baseDir = path.join(os.tmpdir(), `arifin-raw-queue-${process.pid}-${Date.now()}`);
    afterAll(() => {
        try { fs.rmSync(baseDir, { recursive: true, force: true }); } catch (_) {}
    });

    test('enqueue, claimBatch, acknowledge, release, fail, cleanupExpired', async () => {
        const queue = new RawEventQueue(baseDir);
        if (queue._cleanupTimer) clearInterval(queue._cleanupTimer);

        const p1 = await queue.enqueue({ id: 1, msg: 'first' });
        const p2 = await queue.enqueue({ id: 2, msg: 'second' });
        expect(fs.existsSync(p1)).toBe(true);
        expect(fs.existsSync(p2)).toBe(true);

        const batch = await queue.claimBatch(10);
        expect(batch.length).toBe(2);
        expect(batch.map(b => b.event.id).sort()).toEqual([1, 2]);
        expect(fs.existsSync(p1)).toBe(false);
        expect(fs.existsSync(batch[0].path)).toBe(true);

        await queue.acknowledge(batch[0].fileName);
        expect(fs.existsSync(batch[0].path)).toBe(false);

        await queue.fail(batch[1].fileName);
        expect(fs.existsSync(path.join(queue.failedDir, batch[1].fileName))).toBe(true);

        const p3 = await queue.enqueue({ id: 3 });
        const batch2 = await queue.claimBatch(10);
        expect(batch2.length).toBe(1);
        await queue.release(batch2[0].fileName);
        expect(fs.existsSync(path.join(queue.pendingDir, batch2[0].fileName))).toBe(true);

        queue.ttlMs = -1000;
        await queue.cleanupExpired();
        expect(fs.existsSync(path.join(queue.pendingDir, batch2[0].fileName))).toBe(false);
        expect(fs.existsSync(path.join(queue.failedDir, batch[1].fileName))).toBe(false);
        expect(fs.existsSync(p3)).toBe(false);
    });
});
