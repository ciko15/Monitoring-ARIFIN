import { describe, test, expect, beforeEach } from 'bun:test';

const BaseParser = require('../../src/parsers/base');
const thresholdEvaluator = require('../../src/utils/thresholdEvaluator');
const pingCache = require('../../src/utils/ping_status_cache');
const { SourceStatusGate, normalizeStatus, isDisconnectStatus } = require('../../src/services/source_status_gate');
const { deepMerge, dashifyTelemetry } = require('../../src/services/equipment');
const db = require('../../db/database');

describe('BaseParser', () => {
    test('extractField membaca tipe data dan divisor', () => {
        const parser = new BaseParser({});
        const buf = Buffer.alloc(24);
        buf.writeUInt16BE(1234, 0);
        buf.writeInt16BE(-250, 2);
        buf.writeUInt8(200, 4);
        buf.writeInt8(-5, 5);
        buf.writeFloatBE(12.5, 6);
        buf.write('ABC', 10, 'ascii');
        buf.write('DEAD', 16, 'hex');
        buf.write('XYZ', 20, 'ascii');

        expect(parser.extractField(buf, { byte_offset: 0, type: 'uint16' })).toBe(1234);
        expect(parser.extractField(buf, { byte_offset: 2, type: 'int16' })).toBe(-250);
        expect(parser.extractField(buf, { byte_offset: 4, type: 'uint8', divisor: 10 })).toBe(20);
        expect(parser.extractField(buf, { byte_offset: 5, type: 'int8' })).toBe(-5);
        expect(parser.extractField(buf, { byte_offset: 6, type: 'float' })).toBeCloseTo(12.5, 3);
        expect(parser.extractField(buf, { byte_offset: 10, length: 3, type: 'ascii' })).toBe('ABC');
        expect(parser.extractField(buf, { byte_offset: 16, length: 2, type: 'hex' })).toBe('DEAD');
        expect(parser.extractField(buf, { byte_offset: 20, length: 3, type: 'string' })).toBe('XYZ');
        expect(parser.extractField(buf, { byte_offset: 100, type: 'uint16' })).toBeNull();
        expect(parser.extractField(buf, { byte_offset: 0, type: 'unknown' })).toBeNull();
        expect(parser.extractField(null, { byte_offset: 0, type: 'uint16' })).toBeNull();
    });

    test('checkAlarms mendukung semua operator dan prioritas Alarm', () => {
        const parser = new BaseParser({
            parser_config: {
                alarm_rules: [
                    { parameter: 'temp', operator: 'gt', value: 80, severity: 'alarm', message: 'Terlalu panas' },
                    { parameter: 'pressure', operator: 'gte', value: 70, severity: 'warning' },
                    { parameter: 'volt', operator: 'lt', value: 180, severity: 'warning' },
                    { parameter: 'load', operator: 'lte', value: 10, severity: 'warning' },
                    { parameter: 'mode', operator: 'eq', value: 'manual', severity: 'warning' },
                    { parameter: 'state', operator: 'ne', value: 'Normal', severity: 'alarm' }
                ]
            }
        });
        const result = parser.checkAlarms({ temp: 85, pressure: 75, volt: 170, load: 20, mode: 'auto', state: 'Fault' });
        expect(result.status).toBe('Alarm');
        expect(result.alarms.length).toBe(2);
        expect(result.warnings.length).toBe(2);
        expect(result.triggeredParams.temp).toBe('alarm');
        expect(result.triggeredParams.volt).toBe('warning');

        const normal = parser.checkAlarms({ temp: 20, pressure: 50, volt: 220, load: 50, mode: 'auto', state: 'Normal' });
        expect(normal.status).toBe('Normal');
        expect(normal.alarms).toEqual([]);
        expect(normal.warnings).toEqual([]);
    });

    test('getStatus dan applyThresholdOverrides', () => {
        const parser = new BaseParser({
            threshold_overrides: {
                rf: { min: 0, max: 100 },
                notPresent: { min: 1 }
            }
        });
        expect(parser.getStatus(['a'], [])).toBe('Alarm');
        expect(parser.getStatus([], ['a'])).toBe('Warning');
        expect(parser.getStatus([], [])).toBe('Normal');
        const out = parser.applyThresholdOverrides({ rf: 150, other: 5 });
        expect(out.rf).toBe(100);
        expect(out.rf_original).toBe(150);
        expect(out.other).toBe(5);
    });
});

describe('thresholdEvaluator', () => {
    test('checkThreshold numerik: alarm, warning, normal, disconnect', () => {
        const cfg = { alarm_min: 10, alarm_max: 90, warning_min: 20, warning_max: 80 };
        expect(thresholdEvaluator.checkThreshold(5, cfg)).toBe('Alert');
        expect(thresholdEvaluator.checkThreshold(95, cfg)).toBe('Alert');
        expect(thresholdEvaluator.checkThreshold(15, cfg)).toBe('Warning');
        expect(thresholdEvaluator.checkThreshold(85, cfg)).toBe('Warning');
        expect(thresholdEvaluator.checkThreshold(50, cfg)).toBe('Normal');
        expect(thresholdEvaluator.checkThreshold(null, cfg)).toBe('Disconnect');
        expect(thresholdEvaluator.checkThreshold('abc', cfg)).toBe('Disconnect');
        expect(thresholdEvaluator.checkThreshold('85%', cfg)).toBe('Warning');
        expect(thresholdEvaluator.checkThreshold(50, { ...cfg, is_active: false })).toBe('Normal');
    });

    test('checkThreshold mendukung alias alv/ahv/wlv/whv dan format limitasi', () => {
        const cfg = { alv: 0, ahv: 10, wlv: 2, whv: 8 };
        expect(thresholdEvaluator.checkThreshold(-1, cfg)).toBe('Alert');
        expect(thresholdEvaluator.checkThreshold(1, cfg)).toBe('Warning');
        expect(thresholdEvaluator.checkThreshold(5, cfg)).toBe('Normal');
        expect(thresholdEvaluator.checkThreshold(11, cfg)).toBe('Alert');
    });

    test('checkThreshold state/boolean/string', () => {
        expect(thresholdEvaluator.checkThreshold('Normal', { value_type: 'state', normal_value: 'normal,ok', alarm_value: 'fault,error' })).toBe('Normal');
        expect(thresholdEvaluator.checkThreshold('Fault', { value_type: 'state', normal_value: 'normal', alarm_value: 'fault,error' })).toBe('Alert');
        expect(thresholdEvaluator.checkThreshold('Warning', { value_type: 'state', warning_value: 'warning' })).toBe('Warning');
        expect(thresholdEvaluator.checkThreshold(true, { expected_value: 'true' })).toBe('Normal');
        expect(thresholdEvaluator.checkThreshold('on', { normal_value: 'on', alarm_value: 'off' })).toBe('Normal');
        expect(thresholdEvaluator.checkThreshold('unknown', { value_type: 'state', normal_value: 'ok' })).toBe('Normal');
    });

    test('evaluateParameters membatasi status Alert menjadi Warning', () => {
        const res = thresholdEvaluator.evaluateParameters(
            { temp: 99, volt: 50, ok: 5 },
            {
                temp: { alarm_max: 80 },
                volt: { warning_max: 40 },
                ok: { alarm_max: 10 }
            }
        );
        expect(res.overallStatus).toBe('Warning');
        expect(res.parameterStatuses.temp).toBe('Warning');
        expect(res.parameterStatuses.volt).toBe('Warning');
        expect(res.parameterStatuses.ok).toBe('Normal');
        expect(res.triggeredParameters.sort()).toEqual(['temp', 'volt']);
    });

    test('helper warna dan ikon status', () => {
        expect(thresholdEvaluator.getStatusColorClass('Alert')).toBe('alert');
        expect(thresholdEvaluator.getStatusColorClass('Warning')).toBe('warning');
        expect(thresholdEvaluator.getStatusColorClass('Normal')).toBe('normal');
        expect(thresholdEvaluator.getStatusColorClass('Disconnect')).toBe('disconnect');
        expect(thresholdEvaluator.getStatusColorClass('X')).toBe('normal');
        expect(thresholdEvaluator.getStatusIconClass('Alert')).toContain('times-circle');
        expect(thresholdEvaluator.getStatusIconClass('Warning')).toContain('exclamation-triangle');
        expect(thresholdEvaluator.getStatusIconClass('Normal')).toContain('check-circle');
        expect(thresholdEvaluator.getStatusIconClass('Disconnect')).toContain('unlink');
    });
});

describe('ping status cache & SourceStatusGate', () => {
    beforeEach(() => pingCache.clearPingStatusCache());

    test('ping status cache membedakan Offline vs Disconnect', () => {
        expect(pingCache.getPingStatus('')).toBeNull();
        expect(pingCache.getStaleSourceStatus('10.0.0.1')).toBe('Disconnect');

        pingCache.recordPingStatus('10.0.0.1', true);
        expect(pingCache.getPingStatus('10.0.0.1')).toBe(true);
        expect(pingCache.getStaleSourceStatus('10.0.0.1')).toBe('Offline');

        pingCache.recordPingStatus(' 10.0.0.2 ', false);
        expect(pingCache.getPingStatus('10.0.0.2')).toBe(false);
        expect(pingCache.getStaleSourceStatus('10.0.0.2')).toBe('Disconnect');
        expect(pingCache.getPingStatus('10.0.0.2', 0)).toBe(false);
        expect(pingCache.getPingStatus('10.0.0.2', 1)).toBe(false);
        expect(pingCache.getPingStatus('10.0.0.2', -1)).toBe(false);

        pingCache.clearPingStatusCache();
        expect(pingCache.getPingStatus('10.0.0.1')).toBeNull();
    });

    test('normalizeStatus memetakan variasi status', () => {
        expect(normalizeStatus('')).toBe('Normal');
        expect(normalizeStatus('disconnected')).toBe('Disconnect');
        expect(normalizeStatus('error')).toBe('Disconnect');
        expect(normalizeStatus('offline')).toBe('Offline');
        expect(normalizeStatus('Alarm')).toBe('Alarm');
        expect(normalizeStatus('critical')).toBe('Alert');
        expect(normalizeStatus('warn')).toBe('Warning');
        expect(normalizeStatus('stale')).toBe('Warning');
        expect(isDisconnectStatus('error')).toBe(true);
        expect(isDisconnectStatus('normal')).toBe(false);
    });

    test('gate menahan disconnect pertama, transisi, heartbeat throttle, dan recovery', () => {
        const gate = new SourceStatusGate({ failCountToDisconnect: 2, recoveryCountToNormal: 2, disconnectRepeatIntervalMs: 1000 });
        const src = { id: 7, name: 'sensor' };
        expect(gate.getSourceKey(src)).toBe('source:7');
        expect(gate.getSourceKey({}, { equipmentId: 9, sourceName: 'snmp' })).toBe('equipment:9:snmp');

        const first = gate.evaluate(src, 'Normal', { now: 1000 });
        expect(first.shouldEmit).toBe(true);
        expect(first.reason).toBe('active-telemetry');

        const fail1 = gate.evaluate(src, 'Disconnect', { now: 2000 });
        expect(fail1.shouldEmit).toBe(false);
        expect(fail1.reason).toBe('disconnect-not-confirmed');
        expect(fail1.status).toBe('Normal');

        const fail2 = gate.evaluate(src, 'Disconnect', { now: 3000 });
        expect(fail2.shouldEmit).toBe(true);
        expect(fail2.reason).toBe('disconnect-transition');

        const throttled = gate.evaluate(src, 'Disconnect', { now: 3500 });
        expect(throttled.shouldEmit).toBe(false);
        expect(throttled.reason).toBe('disconnect-throttled');

        const heartbeat = gate.evaluate(src, 'Disconnect', { now: 4500 });
        expect(heartbeat.shouldEmit).toBe(true);
        expect(heartbeat.reason).toBe('disconnect-heartbeat');

        const rec1 = gate.evaluate(src, 'Normal', { now: 5000 });
        expect(rec1.shouldEmit).toBe(false);
        expect(rec1.reason).toBe('recovery-not-confirmed');

        const rec2 = gate.evaluate(src, 'Normal', { now: 6000 });
        expect(rec2.shouldEmit).toBe(true);
        expect(rec2.status).toBe('Normal');
        expect(gate.shouldLog('key', 1000)).toBe(true);
    });
});

describe('EquipmentService helpers', () => {
    test('deepMerge memulihkan objek nested dari nilai skalar', () => {
        const merged = deepMerge(
            {},
            { audit_switch: '—', keep: 1 },
            { audit_switch: { health_score: 'Normal', interfaces: [{ name: '1/1' }] } }
        );
        expect(merged.keep).toBe(1);
        expect(merged.audit_switch.health_score).toBe('Normal');
        expect(Array.isArray(merged.audit_switch.interfaces)).toBe(true);
    });

    test('dashifyTelemetry mempertahankan struktur objek dan menandai leaf', () => {
        const data = {
            connectivity: 'Connected',
            source_name: 'sw1',
            _parsing_id: 'snmp_network_basic',
            health_score: 'Normal',
            audit_switch: { health_score: 'Normal', interfaces: [{ name: '1/1' }] }
        };
        dashifyTelemetry(data);
        expect(data.connectivity).toBe('Connected');
        expect(data.source_name).toBe('sw1');
        expect(data._parsing_id).toBe('snmp_network_basic');
        expect(data.health_score).toBe('—');
        expect(typeof data.audit_switch).toBe('object');
        expect(data.audit_switch.health_score).toBe('—');
        expect(data.audit_switch.interfaces).toBe('—');
    });
});

describe('database status aggregation', () => {
    test('aggregateSourceStatuses mengikuti prioritas status', () => {
        expect(db.aggregateSourceStatuses([])).toBeNull();
        expect(db.aggregateSourceStatuses(['Normal', 'Warning'])).toBe('Warning');
        expect(db.aggregateSourceStatuses(['Warning', 'Alarm'])).toBe('Alert');
        expect(db.aggregateSourceStatuses(['Offline', 'Disconnect'])).toBe('Offline');
        expect(db.aggregateSourceStatuses(['Disconnect', 'Disconnect'])).toBe('Disconnect');
        expect(db.aggregateSourceStatuses(['Normal', 'Offline'])).toBe('Warning');
        expect(db.aggregateSourceStatuses(['Normal', 'Normal'])).toBe('Normal');
    });

    test('computeEquipmentStatusFromLastData membaca _status semua source', () => {
        const lastData = {
            s1: { _status: 'Normal' },
            s2: { _status: 'Disconnect' }
        };
        expect(db.computeEquipmentStatusFromLastData(lastData, 'Fallback')).toBe('Warning');
        expect(db.computeEquipmentStatusFromLastData({}, 'Fallback')).toBe('Fallback');
        expect(db.computeEquipmentStatusFromLastData(null)).toBeNull();
    });
});
