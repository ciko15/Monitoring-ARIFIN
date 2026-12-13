'use strict';

/**
 * activity_store.js
 * Penyimpanan Activity Log (SNMP trap & syslog) di memori + persistensi JSON.
 *
 * - Maksimal 5000 event terakhir.
 * - Event identik dalam 15 detik digabung (count++), untuk mencegah banjir trap.
 * - File lokal: db/switch_activity_log.json (di-ignore git).
 */

const fs = require('fs');
const path = require('path');

const STORE_PATH = process.env.SWITCH_ACTIVITY_LOG_PATH
    || path.join(__dirname, '../../db/switch_activity_log.json');

const MAX_EVENTS = 5000;
const DEDUPE_MS = 15000;
const PERSIST_DEBOUNCE_MS = 2000;
const DEDUPE_SCAN = 40;

const SEVERITY_ORDER = { debug: 0, info: 1, warning: 2, critical: 3 };

let events = [];
let nextId = 1;
let loadPromise = null;
let persistTimer = null;
let dirty = false;
let persistQueue = Promise.resolve();

function highestSeverity(a, b) {
    return (SEVERITY_ORDER[b] || 0) > (SEVERITY_ORDER[a] || 0) ? b : a;
}

function normalizeSeverity(value) {
    const v = String(value || '').toLowerCase();
    if (v === 'critical' || v === 'alarm' || v === 'error' || v === 'emergency') return 'critical';
    if (v === 'warning' || v === 'warn') return 'warning';
    if (v === 'debug') return 'debug';
    return 'info';
}

async function loadOnce() {
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
        try {
            const text = await fs.promises.readFile(STORE_PATH, 'utf8');
            const parsed = JSON.parse(text || '{}');
            const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.events) ? parsed.events : []);
            events = list
                .filter(e => e && e.timestamp && e.message)
                .slice(0, MAX_EVENTS)
                .map(e => ({
                    ...e,
                    id: e.id || `evt-${nextId++}`,
                    severity: normalizeSeverity(e.severity),
                    count: Number(e.count) || 1,
                    first_seen: e.first_seen || e.timestamp,
                    last_seen: e.last_seen || e.timestamp
                }));
            const maxId = events.reduce((max, e) => {
                const n = parseInt(String(e.id).replace(/^evt-/, ''), 10);
                return Number.isFinite(n) ? Math.max(max, n) : max;
            }, 0);
            nextId = Math.max(nextId, maxId + 1);
        } catch (_) {
            // File belum ada / rusak: mulai kosong.
            events = [];
        }
        return events;
    })();

    return loadPromise;
}

function persistNow() {
    // Serialisasi penulisan agar clearEvents/flush tidak berebut file .tmp.
    persistQueue = persistQueue.then(async () => {
        if (!dirty) return;
        dirty = false;
        try {
            await fs.promises.mkdir(path.dirname(STORE_PATH), { recursive: true });
            const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
            const payload = JSON.stringify({
                updated_at: new Date().toISOString(),
                events
            }, null, 2);
            await fs.promises.writeFile(tmpPath, payload);
            await fs.promises.rename(tmpPath, STORE_PATH);
        } catch (err) {
            dirty = true;
            console.error('[ActivityStore] Gagal menyimpan activity log:', err.message);
        }
    }).catch(() => { });

    return persistQueue;
}

function schedulePersist() {
    dirty = true;
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
        persistTimer = null;
        persistNow().catch(() => { });
    }, PERSIST_DEBOUNCE_MS);
    if (typeof persistTimer.unref === 'function') persistTimer.unref();
}

function summarizeDetails(details) {
    if (!details || typeof details !== 'object') return null;
    try {
        const clone = JSON.parse(JSON.stringify(details));
        return clone;
    } catch (_) {
        return null;
    }
}

async function addEvent(event) {
    await loadOnce();
    if (!event || !event.message) return null;

    const now = new Date();
    const timestamp = event.timestamp || now.toISOString();
    const normalized = {
        id: `evt-${nextId++}`,
        timestamp,
        first_seen: timestamp,
        last_seen: timestamp,
        count: 1,
        type: event.type === 'trap' ? 'trap' : 'syslog',
        severity: normalizeSeverity(event.severity),
        category: String(event.category || (event.type === 'trap' ? 'snmp-trap' : 'syslog')).slice(0, 64),
        message: String(event.message).slice(0, 1000),
        source_ip: event.source_ip || null,
        source_id: event.source_id || null,
        source_name: event.source_name || null,
        equipment_id: event.equipment_id || null,
        equipment_name: event.equipment_name || null,
        equipment_category: event.equipment_category || null,
        details: summarizeDetails(event.details)
    };

    const dedupeKey = `${normalized.type}|${normalized.source_ip || ''}|${normalized.category}|${normalized.message}`;
    const nowMs = now.getTime();
    const scanLimit = Math.min(events.length, DEDUPE_SCAN);

    for (let i = 0; i < scanLimit; i++) {
        const existing = events[i];
        const existingKey = `${existing.type}|${existing.source_ip || ''}|${existing.category}|${existing.message}`;
        if (existingKey !== dedupeKey) continue;

        const lastMs = new Date(existing.last_seen).getTime();
        if (Number.isFinite(lastMs) && nowMs - lastMs <= DEDUPE_MS) {
            existing.count = (Number(existing.count) || 1) + 1;
            existing.last_seen = timestamp;
            existing.severity = highestSeverity(existing.severity, normalized.severity);
            events.splice(i, 1);
            events.unshift(existing);
            schedulePersist();
            return existing;
        }
    }

    events.unshift(normalized);
    if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
    schedulePersist();
    return normalized;
}

async function query(options = {}) {
    await loadOnce();

    const limit = Math.min(Math.max(parseInt(options.limit, 10) || 200, 1), 1000);
    const offset = Math.max(parseInt(options.offset, 10) || 0, 0);
    const type = options.type && options.type !== 'all' ? String(options.type) : null;
    const severity = options.severity && options.severity !== 'all' ? normalizeSeverity(options.severity) : null;
    const sourceIp = options.source_ip ? String(options.source_ip) : null;
    const sinceMs = options.since ? new Date(options.since).getTime() : null;
    const text = options.q ? String(options.q).toLowerCase().trim() : null;

    const filtered = events.filter(event => {
        if (type && event.type !== type) return false;
        if (severity && event.severity !== severity) return false;
        if (sourceIp && event.source_ip !== sourceIp) return false;
        if (Number.isFinite(sinceMs) && new Date(event.last_seen).getTime() < sinceMs) return false;
        if (text) {
            const haystack = `${event.message} ${event.category} ${event.source_name || ''} ${event.source_ip || ''} ${event.equipment_name || ''}`.toLowerCase();
            if (!haystack.includes(text)) return false;
        }
        return true;
    });

    return {
        total: filtered.length,
        events: filtered.slice(offset, offset + limit),
        stats: getStats()
    };
}

function getStats() {
    const stats = { total: events.length, critical: 0, warning: 0, info: 0, debug: 0, last_event_at: null };
    for (const event of events) {
        if (stats[event.severity] !== undefined) stats[event.severity]++;
        if (!stats.last_event_at || event.last_seen > stats.last_event_at) stats.last_event_at = event.last_seen;
    }
    return stats;
}

async function clearEvents() {
    await loadOnce();
    events = [];
    dirty = true;
    if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    await persistNow();
    return true;
}

async function flush() {
    if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    await persistNow();
}

module.exports = {
    STORE_PATH,
    addEvent,
    query,
    getStats,
    clearEvents,
    flush,
    normalizeSeverity,
    // untuk pengujian
    _getEvents: () => events,
    _reset: async () => { events = []; loadPromise = null; dirty = false; if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; } }
};
