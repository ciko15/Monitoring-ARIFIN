'use strict';

/**
 * activity_listener.js
 * Penerima SNMP Trap (UDP 162) dan Syslog (UDP 514) untuk Activity Log Switch Audit.
 *
 * Catatan port:
 * - Port < 1024 (162/514) membutuhkan hak akses root / capability NET_BIND_SERVICE.
 * - Jika tidak memungkinkan, set SNMP_TRAP_PORT / SYSLOG_PORT > 1024 dan arahkan
 *   perangkat ke port tersebut.
 */

const dgram = require('dgram');
const db = require('../../db/database');
const activityStore = require('./activity_store');

const TRAP_OID = {
    sysUpTime: '1.3.6.1.2.1.1.3.0',
    snmpTrapOID: '1.3.6.1.6.3.1.1.4.1.0',
    ifIndex: '1.3.6.1.2.1.2.2.1.1',
    ifName: '1.3.6.1.2.1.31.1.1.1.1',
    sysName: '1.3.6.1.2.1.1.5.0'
};

const STANDARD_TRAPS = {
    '1.3.6.1.6.3.1.1.5.1': 'coldStart',
    '1.3.6.1.6.3.1.1.5.2': 'warmStart',
    '1.3.6.1.6.3.1.1.5.3': 'linkDown',
    '1.3.6.1.6.3.1.1.5.4': 'linkUp',
    '1.3.6.1.6.3.1.1.5.5': 'authenticationFailure',
    '1.3.6.1.6.3.1.1.5.6': 'egpNeighborLoss'
};

const TRAP_GENERIC = {
    0: 'coldStart',
    1: 'warmStart',
    2: 'linkDown',
    3: 'linkUp',
    4: 'authenticationFailure',
    5: 'egpNeighborLoss',
    6: 'enterpriseSpecific'
};

const KEYWORD_WARNING = /\b(error|fail|failed|failure|down|crc|denied|authentication|temperature|overheat|fan|power|loss|alarm|storm)\b/i;

function stringifyValue(value) {
    if (Buffer.isBuffer(value)) {
        const text = value.toString('utf8');
        if (/^[\x20-\x7E\r\n\t]*$/.test(text)) return text.trim();
        return '0x' + value.toString('hex');
    }
    if (Array.isArray(value)) return value.join('.');
    if (value === null || value === undefined) return '';
    return String(value);
}

function severityFromCode(code) {
    if (code <= 3) return 'critical';
    if (code === 4) return 'warning';
    if (code === 7) return 'debug';
    return 'info';
}

function parseSyslog(raw, rinfo) {
    const text = String(raw || '').replace(/\0+$/g, '').trim();
    if (!text) return null;

    const priMatch = text.match(/^<(\d{1,3})>/);
    const pri = priMatch ? parseInt(priMatch[1], 10) : null;
    const severityCode = pri !== null ? pri % 8 : 6;
    const facility = pri !== null ? Math.floor(pri / 8) : null;

    let rest = priMatch ? text.slice(priMatch[0].length) : text;
    let timestamp = null;
    let hostname = null;
    let appName = null;
    let procId = null;
    let message = rest;

    // RFC 5424: <PRI>VERSION TIMESTAMP HOST APP PROC MSGID SD MSG
    const rfc5424 = rest.match(/^(\d)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(-|\[[^\]]*\])\s?(.*)$/s);
    if (rfc5424) {
        timestamp = rfc5424[2] !== '-' ? rfc5424[2] : null;
        hostname = rfc5424[3] !== '-' ? rfc5424[3] : null;
        appName = rfc5424[4] !== '-' ? rfc5424[4] : null;
        procId = rfc5424[5] !== '-' ? rfc5424[5] : null;
        message = rfc5424[8] || rest;
    } else {
        // RFC 3164: <PRI>Mmm dd hh:mm:ss HOST APP[pid]: MSG
        const rfc3164 = rest.match(/^([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\s+(\S+)\s+([^\s:\[]+)(?:\[(\d+)\])?:\s*(.*)$/s);
        if (rfc3164) {
            hostname = rfc3164[2];
            appName = rfc3164[3];
            procId = rfc3164[4] || null;
            message = rfc3164[5] || rest;
        }
    }

    let severity = severityFromCode(severityCode);
    // Naikkan severity jika pesan berisi kata kunci gangguan, meski PRI-nya info.
    if (severity === 'info' && KEYWORD_WARNING.test(message)) severity = 'warning';

    return {
        type: 'syslog',
        severity,
        category: appName || 'syslog',
        message: message || text.slice(0, 500),
        source_ip: rinfo && rinfo.address ? rinfo.address : null,
        timestamp: timestamp || new Date().toISOString(),
        details: {
            facility,
            severity_code: severityCode,
            hostname,
            app_name: appName,
            proc_id: procId,
            raw: text.slice(0, 2000)
        }
    };
}

function buildTrapEvent(notification) {
    const pdu = notification && notification.pdu;
    const rinfo = notification && notification.rinfo;
    if (!pdu) return null;

    const varbinds = Array.isArray(pdu.varbinds) ? pdu.varbinds : [];
    const byOid = new Map(varbinds.map(vb => [String(vb.oid), vb]));
    const readOid = oid => {
        const vb = byOid.get(oid);
        return vb ? stringifyValue(vb.value) : null;
    };

    const sourceIp = (rinfo && rinfo.address) || pdu.agentAddr || null;
    const trapOid = readOid(TRAP_OID.snmpTrapOID);
    const ifIndex = readOid(TRAP_OID.ifIndex);
    const ifName = readOid(TRAP_OID.ifName);
    const sysName = readOid(TRAP_OID.sysName);
    const sysUpTime = readOid(TRAP_OID.sysUpTime);

    let category = 'snmpTrap';
    let severity = 'info';
    let message = 'SNMP trap diterima';
    let generic = null;
    let specific = null;
    let enterprise = pdu.enterprise || null;

    const isV2 = pdu.type === 0xA7 || pdu.type === 167 || !!trapOid;
    if (isV2) {
        const standardName = trapOid ? STANDARD_TRAPS[trapOid] : null;
        if (standardName) {
            category = standardName;
            if (standardName === 'linkDown') {
                severity = 'warning';
                message = `Link DOWN${ifIndex ? ` (ifIndex ${ifIndex})` : ''}`;
            } else if (standardName === 'linkUp') {
                severity = 'info';
                message = `Link UP${ifIndex ? ` (ifIndex ${ifIndex})` : ''}`;
            } else if (standardName === 'authenticationFailure') {
                severity = 'warning';
                message = 'SNMP authentication failure';
            } else if (standardName === 'egpNeighborLoss') {
                severity = 'warning';
                message = 'EGP neighbor loss';
            } else {
                message = `SNMP ${standardName}`;
            }
        } else if (trapOid) {
            category = 'enterprise';
            message = `Enterprise trap ${trapOid}`;
            const text = varbinds.map(vb => stringifyValue(vb.value)).join(' ');
            if (KEYWORD_WARNING.test(text)) severity = 'warning';
        }
    } else {
        generic = Number(pdu.generic);
        specific = pdu.specific !== undefined ? Number(pdu.specific) : null;
        const genericName = TRAP_GENERIC[generic] || 'enterpriseSpecific';
        category = genericName === 'enterpriseSpecific' ? 'enterprise' : genericName;

        if (genericName === 'linkDown') {
            severity = 'warning';
            message = `Link DOWN${ifIndex ? ` (ifIndex ${ifIndex})` : ''}`;
        } else if (genericName === 'linkUp') {
            message = `Link UP${ifIndex ? ` (ifIndex ${ifIndex})` : ''}`;
        } else if (genericName === 'authenticationFailure') {
            severity = 'warning';
            message = 'SNMP authentication failure';
        } else if (genericName === 'enterpriseSpecific') {
            message = `Enterprise trap ${enterprise || 'unknown'} (specific ${specific ?? '?'})`;
            const text = varbinds.map(vb => stringifyValue(vb.value)).join(' ');
            if (KEYWORD_WARNING.test(text)) severity = 'warning';
        } else {
            message = `SNMP ${genericName}`;
        }
    }

    return {
        type: 'trap',
        severity,
        category,
        message,
        source_ip: sourceIp,
        timestamp: new Date().toISOString(),
        details: {
            trap_oid: trapOid,
            generic,
            specific,
            enterprise,
            agent_addr: pdu.agentAddr || null,
            if_index: ifIndex,
            if_name: ifName,
            sys_name: sysName,
            sys_uptime: sysUpTime,
            varbinds: varbinds.slice(0, 20).map(vb => ({
                oid: String(vb.oid),
                type: vb.type,
                value: stringifyValue(vb.value)
            }))
        }
    };
}

class ActivityListener {
    constructor() {
        this.started = false;
        this.enabled = false;
        this.trapPort = 162;
        this.syslogPort = 514;
        this.trapReceiver = null;
        this.syslogSocket = null;
        this.trapStatus = 'stopped';
        this.syslogStatus = 'stopped';
        this.trapError = null;
        this.syslogError = null;
        this.sourceMap = new Map();
        this.resolverTimer = null;
        this.startedAt = null;
    }

    async refreshSourceMap() {
        try {
            const [auths, equipmentsResult] = await Promise.all([
                db.getAllOtentication(),
                db.getAllEquipment()
            ]);
            const equipments = Array.isArray(equipmentsResult)
                ? equipmentsResult
                : (Array.isArray(equipmentsResult?.data) ? equipmentsResult.data : []);
            const equipmentById = new Map((equipments || []).map(e => [String(e.id), e]));
            const map = new Map();

            for (const src of auths || []) {
                if (!src.ip_address) continue;
                const equipment = equipmentById.get(String(src.equipt_id));
                map.set(String(src.ip_address), {
                    source_id: src.id,
                    source_name: src.name || null,
                    equipment_id: equipment ? equipment.id : null,
                    equipment_name: equipment ? equipment.name : null,
                    equipment_category: equipment ? (equipment.category || null) : null
                });
            }
            this.sourceMap = map;
        } catch (err) {
            console.warn('[Activity] Gagal memuat pemetaan IP → source:', err.message);
        }
    }

    async _record(event) {
        if (!event) return;
        const source = event.source_ip ? this.sourceMap.get(String(event.source_ip)) : null;
        if (source) {
            event.source_id = source.source_id;
            event.source_name = source.source_name;
            event.equipment_id = source.equipment_id;
            event.equipment_name = source.equipment_name;
            event.equipment_category = source.equipment_category;
        }
        try {
            const saved = await activityStore.addEvent(event);
            // Kirim ke Pusat hanya untuk event baru; duplikat sudah digabung (count++).
            if (saved && Number(saved.count) === 1) {
                const messageBus = require('./message_bus');
                messageBus.publishActivityEvent(saved).catch(() => { });
            }
        } catch (err) {
            console.error('[Activity] Gagal menyimpan event:', err.message);
        }
    }

    _handleSocketError(kind, err) {
        const message = err && err.message ? err.message : String(err);
        if (err && err.code === 'EACCES') {
            console.error(`[Activity] ${kind} tidak dapat bind ke port <1024 (butuh root/NET_BIND_SERVICE). ` +
                `Set ${kind === 'trap' ? 'SNMP_TRAP_PORT' : 'SYSLOG_PORT'} > 1024 atau jalankan dengan privilege.`);
        } else {
            console.error(`[Activity] ${kind} listener error: ${message}`);
        }

        if (kind === 'trap') {
            this.trapStatus = 'error';
            this.trapError = message;
        } else {
            this.syslogStatus = 'error';
            this.syslogError = message;
        }
    }

    _startTrap() {
        try {
            const snmp = require('net-snmp');
            this.trapStatus = 'starting';
            this.trapReceiver = snmp.createReceiver({
                port: this.trapPort,
                disableAuthorization: true,
                includeAuthentication: false,
                transport: 'udp4'
            }, (error, notification) => {
                if (error) {
                    this._handleSocketError('trap', error);
                    return;
                }
                const event = buildTrapEvent(notification);
                this._record(event);
            });
            this.trapStatus = 'listening';
            console.log(`[Activity] SNMP trap listener aktif di UDP ${this.trapPort}`);
        } catch (err) {
            this.trapStatus = 'error';
            this.trapError = err.message;
            console.error('[Activity] Gagal memulai SNMP trap listener:', err.message);
        }
    }

    _startSyslog() {
        try {
            const socket = dgram.createSocket('udp4');
            this.syslogSocket = socket;
            this.syslogStatus = 'starting';

            socket.on('error', (err) => this._handleSocketError('syslog', err));
            socket.on('message', (msg, rinfo) => {
                const event = parseSyslog(msg.toString('utf8'), rinfo);
                this._record(event);
            });
            socket.bind(this.syslogPort, '0.0.0.0', () => {
                this.syslogStatus = 'listening';
                console.log(`[Activity] Syslog listener aktif di UDP ${this.syslogPort}`);
            });
        } catch (err) {
            this.syslogStatus = 'error';
            this.syslogError = err.message;
            console.error('[Activity] Gagal memulai syslog listener:', err.message);
        }
    }

    async start() {
        if (this.started) return this.getStatus();
        this.started = true;

        const enabledRaw = String(process.env.ACTIVITY_LISTENER_ENABLED || 'true').toLowerCase();
        this.enabled = enabledRaw !== 'false' && enabledRaw !== '0';
        if (!this.enabled) {
            console.log('[Activity] Listener dinonaktifkan (ACTIVITY_LISTENER_ENABLED=false)');
            return this.getStatus();
        }

        this.trapPort = parseInt(process.env.SNMP_TRAP_PORT || '162', 10) || 162;
        this.syslogPort = parseInt(process.env.SYSLOG_PORT || '514', 10) || 514;
        this.startedAt = new Date().toISOString();

        await this.refreshSourceMap();
        this.resolverTimer = setInterval(() => {
            this.refreshSourceMap().catch(() => { });
        }, 60000);
        if (typeof this.resolverTimer.unref === 'function') this.resolverTimer.unref();

        this._startTrap();
        this._startSyslog();
        return this.getStatus();
    }

    stop() {
        if (this.resolverTimer) {
            clearInterval(this.resolverTimer);
            this.resolverTimer = null;
        }
        try { this.trapReceiver?.close(); } catch (_) { }
        try { this.syslogSocket?.close(); } catch (_) { }
        this.trapReceiver = null;
        this.syslogSocket = null;
        this.trapStatus = 'stopped';
        this.syslogStatus = 'stopped';
        this.started = false;
        activityStore.flush().catch(() => { });
    }

    getStatus() {
        return {
            enabled: this.enabled,
            started: this.started,
            started_at: this.startedAt,
            trap: {
                port: this.trapPort,
                status: this.trapStatus,
                error: this.trapError
            },
            syslog: {
                port: this.syslogPort,
                status: this.syslogStatus,
                error: this.syslogError
            },
            store: activityStore.getStats()
        };
    }
}

module.exports = new ActivityListener();
module.exports.ActivityListener = ActivityListener;
module.exports.parseSyslog = parseSyslog;
module.exports.buildTrapEvent = buildTrapEvent;
module.exports.severityFromCode = severityFromCode;
