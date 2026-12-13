'use strict';

/**
 * switch_audit_oids.js
 * Konfigurasi OID Switch Audit yang dapat diubah dari aplikasi (tanpa koding).
 *
 * - Default OID berada di file ini (dipakai saat `db/switch_audit_oids.json` belum ada).
 * - Override lokal disimpan di `db/switch_audit_oids.json` (di-ignore git) dan dapat
 *   diedit lewat menu Configuration > Switch Audit OID.
 * - Per-source tambahan dapat diberikan lewat `extra_config.switchAuditOids`.
 */

const fs = require('fs');
const path = require('path');

const LOCAL_PATH = process.env.SWITCH_AUDIT_OIDS_PATH
    || path.join(__dirname, '../../db/switch_audit_oids.json');

const MAX_ENTRIES = 40;

// OID counter paket & error fisik (IF-MIB / EtherLike-MIB), di-index berdasarkan ifIndex.
const DEFAULT_INTERFACE_OIDS = [
    { key: 'inUcastPkts',      label: 'Inbound Unicast',        oid: '1.3.6.1.2.1.31.1.1.1.7',  type: 'counter', unit: 'pkt', enabled: true,  warning: null, critical: null, category: 'traffic' },
    { key: 'outUcastPkts',     label: 'Outbound Unicast',       oid: '1.3.6.1.2.1.31.1.1.1.11', type: 'counter', unit: 'pkt', enabled: true,  warning: null, critical: null, category: 'traffic' },
    { key: 'inMulticastPkts',  label: 'Inbound Multicast',      oid: '1.3.6.1.2.1.31.1.1.1.8',  type: 'counter', unit: 'pkt', enabled: true,  warning: null, critical: null, category: 'traffic' },
    { key: 'outMulticastPkts', label: 'Outbound Multicast',     oid: '1.3.6.1.2.1.31.1.1.1.12', type: 'counter', unit: 'pkt', enabled: true,  warning: null, critical: null, category: 'traffic' },
    { key: 'inBroadcastPkts',  label: 'Inbound Broadcast',      oid: '1.3.6.1.2.1.31.1.1.1.9',  type: 'counter', unit: 'pkt', enabled: true,  warning: null, critical: null, category: 'traffic' },
    { key: 'outBroadcastPkts', label: 'Outbound Broadcast',     oid: '1.3.6.1.2.1.31.1.1.1.13', type: 'counter', unit: 'pkt', enabled: true,  warning: null, critical: null, category: 'traffic' },
    { key: 'crcErrors',        label: 'CRC / FCS Errors',       oid: '1.3.6.1.2.1.10.7.2.1.3',  type: 'counter', unit: 'err', enabled: true,  warning: 1,    critical: 10,   category: 'error' },
    { key: 'alignErrors',      label: 'Alignment Errors',       oid: '1.3.6.1.2.1.10.7.2.1.2',  type: 'counter', unit: 'err', enabled: true,  warning: 1,    critical: 10,   category: 'error' },
    { key: 'frameTooLongs',    label: 'Frame Too Long',         oid: '1.3.6.1.2.1.10.7.2.1.13', type: 'counter', unit: 'pkt', enabled: false, warning: 1,    critical: 10,   category: 'error' },
    { key: 'symbolErrors',     label: 'Symbol Errors',          oid: '1.3.6.1.2.1.10.7.2.1.18', type: 'counter', unit: 'err', enabled: false, warning: 1,    critical: 10,   category: 'error' }
];

const DEFAULT_THRESHOLDS = {
    // Ambang tambahan untuk audit engine (dipakai bila OID threshold tidak diisi)
    crcDeltaWarning: 1,
    crcDeltaCritical: 10
};

let localCache = { mtimeMs: 0, data: null };

function toNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function normalizeOid(oid) {
    const value = String(oid || '').trim().replace(/^\./, '');
    return /^\d+(\.\d+)+$/.test(value) ? value : '';
}

function normalizeEntry(raw, fallbackType = 'counter') {
    if (!raw || typeof raw !== 'object') return null;
    const key = String(raw.key || '').trim().replace(/[^a-zA-Z0-9_]/g, '');
    const oid = normalizeOid(raw.oid);
    if (!key || !oid) return null;
    const type = ['counter', 'gauge', 'string'].includes(raw.type) ? raw.type : fallbackType;
    return {
        key,
        label: String(raw.label || key).trim().slice(0, 80),
        oid,
        type,
        unit: String(raw.unit || '').trim().slice(0, 16),
        enabled: raw.enabled !== false,
        warning: toNumber(raw.warning),
        critical: toNumber(raw.critical),
        category: String(raw.category || 'custom').trim().slice(0, 32)
    };
}

function dedupe(entries) {
    const seen = new Set();
    const result = [];
    for (const entry of entries) {
        if (!entry || seen.has(entry.key)) continue;
        seen.add(entry.key);
        result.push(entry);
    }
    return result;
}

function cloneDefaults() {
    return {
        interfaceOids: DEFAULT_INTERFACE_OIDS.map(e => ({ ...e })),
        customOids: [],
        thresholds: { ...DEFAULT_THRESHOLDS }
    };
}

async function readLocalConfig() {
    try {
        const stat = await fs.promises.stat(LOCAL_PATH);
        if (localCache.data && localCache.mtimeMs === stat.mtimeMs) return localCache.data;

        const text = await fs.promises.readFile(LOCAL_PATH, 'utf8');
        const data = JSON.parse(text || '{}');
        localCache = { mtimeMs: stat.mtimeMs, data };
        return data;
    } catch (err) {
        // File belum ada / rusak: pakai default tanpa menulis file.
        return localCache.data || {};
    }
}

async function writeLocalConfig(data) {
    await fs.promises.mkdir(path.dirname(LOCAL_PATH), { recursive: true });
    await fs.promises.writeFile(LOCAL_PATH, JSON.stringify(data, null, 2));
    const stat = await fs.promises.stat(LOCAL_PATH);
    localCache = { mtimeMs: stat.mtimeMs, data };
}

function getDefaultSwitchAuditConfig() {
    return cloneDefaults();
}

async function getSwitchAuditConfig() {
    const local = await readLocalConfig();
    const defaults = cloneDefaults();

    const interfaceOids = Array.isArray(local.interfaceOids)
        ? dedupe(local.interfaceOids.map(e => normalizeEntry(e, 'counter')).filter(Boolean))
        : defaults.interfaceOids;
    const customOids = Array.isArray(local.customOids)
        ? dedupe(local.customOids.map(e => normalizeEntry(e, 'gauge')).filter(Boolean))
        : defaults.customOids;

    return {
        interfaceOids,
        customOids,
        thresholds: { ...defaults.thresholds, ...(local.thresholds || {}) }
    };
}

/**
 * Gabungkan konfigurasi global dengan tambahan per-source (extra_config).
 * `extra_config` contoh:
 *   { "switchAuditOids": [ { "key":"psu1", "label":"PSU 1", "oid":"1.3...", "type":"gauge", "warning":2 } ] }
 */
async function getEffectiveOidConfig(extraConfig) {
    const config = await getSwitchAuditConfig();
    const extra = extraConfig && (extraConfig.switchAuditOids || extraConfig.switch_audit_oids);

    if (Array.isArray(extra)) {
        for (const raw of extra) {
            const entry = normalizeEntry(raw, raw && raw.type ? raw.type : 'counter');
            if (!entry) continue;
            const isDevice = raw.target === 'device' || entry.type !== 'counter';
            if (isDevice) config.customOids.push(entry);
            else config.interfaceOids.push(entry);
        }
    }

    config.interfaceOids = dedupe(config.interfaceOids).slice(0, MAX_ENTRIES);
    config.customOids = dedupe(config.customOids).slice(0, MAX_ENTRIES);
    return config;
}

async function saveSwitchAuditConfig(payload = {}) {
    const interfaceOids = dedupe((Array.isArray(payload.interfaceOids) ? payload.interfaceOids : [])
        .map(e => normalizeEntry(e, 'counter')).filter(Boolean));
    const customOids = dedupe((Array.isArray(payload.customOids) ? payload.customOids : [])
        .map(e => normalizeEntry(e, 'gauge')).filter(Boolean));

    if (interfaceOids.length === 0 && customOids.length === 0) {
        throw new Error('Minimal satu OID harus diisi.');
    }
    if (interfaceOids.length > MAX_ENTRIES || customOids.length > MAX_ENTRIES) {
        throw new Error(`Maksimal ${MAX_ENTRIES} OID per kategori.`);
    }

    const duplicate = [...interfaceOids, ...customOids].map(e => e.key);
    if (new Set(duplicate).size !== duplicate.length) {
        throw new Error('Key OID tidak boleh duplikat antar kategori.');
    }

    const thresholds = payload.thresholds && typeof payload.thresholds === 'object'
        ? { ...DEFAULT_THRESHOLDS, ...payload.thresholds }
        : { ...DEFAULT_THRESHOLDS };

    await writeLocalConfig({
        interfaceOids,
        customOids,
        thresholds,
        updated_at: new Date().toISOString()
    });

    return getSwitchAuditConfig();
}

async function resetSwitchAuditConfig() {
    await writeLocalConfig({});
    return getSwitchAuditConfig();
}

module.exports = {
    LOCAL_PATH,
    getDefaultSwitchAuditConfig,
    getSwitchAuditConfig,
    getEffectiveOidConfig,
    saveSwitchAuditConfig,
    resetSwitchAuditConfig,
    // diekspor untuk pengujian
    normalizeEntry,
    normalizeOid
};
