import { describe, test, expect } from 'bun:test';

const ParserFactory = require('../../src/parsers/factory');
const RcmsParser = require('../../src/parsers/rcms');
const UniversalApiParser = require('../../src/parsers/universal_api');
const SnmpHostResources = require('../../src/parsers/snmp_host_resources');

describe('ParserFactory', () => {
    test('getSupportedTypes memuat tipe utama aplikasi', () => {
        const types = ParserFactory.getSupportedTypes();
        for (const expected of [
            'rcms', 'asterix', 'snmp', 'json', 'tcp', 'udp',
            'dvor_maru_220', 'dme_maru_310_320',
            'pm5560_modbus', 'vhf_t6tv', 'ils_gp_thales421', 'ils_llz_thales421',
            'ils_gp_normac', 'ils_llz_normac', 'ils_mm_normac', 'ils_mophien_llz', 'ils_mophien_gp',
            'universal_api', 'vhf_marc_rse', 'temp_humidity_modbus'
        ]) {
            expect(types).toContain(expected);
        }
    });

    test('createParser membuat instance parser statis yang sesuai', () => {
        expect(ParserFactory.createParser('rcms', {})).toBeInstanceOf(RcmsParser);
        expect(ParserFactory.createParser('tcp', {})).toBeInstanceOf(RcmsParser);
        expect(ParserFactory.createParser('udp', {})).toBeInstanceOf(RcmsParser);
        expect(ParserFactory.createParser('universal_api', {})).toBeInstanceOf(UniversalApiParser);
        expect(ParserFactory.createParser('ils_llz_thales421', {}).constructor.name).toBe('IlsLlzThales421Parser');
        expect(ParserFactory.createParser('ils_gp_thales421', {}).constructor.name).toBe('IlsGpThales421Parser');
        expect(ParserFactory.createParser('ils_llz_normac', {}).constructor.name).toBe('IlsLlzNormacParser');
        expect(ParserFactory.createParser('ils_gp_normac7030', {}).constructor.name).toBe('IlsGpNormacParser');
        expect(ParserFactory.createParser('ils_mm_normac7030', {}).constructor.name).toBe('IlsMmNormacParser');
        expect(ParserFactory.createParser('ils_mophien_llz', {}).constructor.name).toBe('IlsMophienLlzParser');
        expect(ParserFactory.createParser('ils_mophien_gp', {}).constructor.name).toBe('IlsMophienGpParser');
        expect(ParserFactory.createParser('pm5560_modbus', {}).constructor.name).toBe('Pm5560ModbusParser');
        expect(ParserFactory.createParser('vhf_t6tv', {}).constructor.name).toBe('VhfT6tvParser');
        expect(ParserFactory.createParser('asterix_radar', { parser_file: 'asterix_radar.js' }).constructor.name).toBe('AsterixRadarParser');
        expect(ParserFactory.createParser('asterix_adsb', { parser_file: 'asterix_adsb.js' }).constructor.name).toBe('AsterixAdsbParser');
        expect(ParserFactory.createParser('json', {})).not.toBeNull();
        expect(ParserFactory.createParser('snmp_host_resources_01', {})).toBe(SnmpHostResources);
        expect(ParserFactory.createParser('snmp', {})).toBeNull();
        expect(ParserFactory.createParser('unknown_type', {})).toBeNull();
    });

    test('custom parser ID dan dynamic file loading aman dari path traversal', () => {
        const custom = ParserFactory.createParser('custom_1783483057654', {});
        expect(custom.constructor.name).toBe('IlsGpNormacParser');

        // parser_file dengan basename tidak valid (.json) tidak boleh dieksekusi, fallback ke tipe statis
        const fallback = ParserFactory.createParser('rcms', { parser_file: '../../package.json' });
        expect(fallback).toBeInstanceOf(RcmsParser);

        // file parser yang tidak ada -> fallback statis
        const missing = ParserFactory.createParser('rcms', { parser_file: 'does_not_exist.js' });
        expect(missing).toBeInstanceOf(RcmsParser);
    });
});

describe('JsonParser (internal factory)', () => {
    test('mapping nested, array index, divisor, unit, dan alarm rules', () => {
        const parser = ParserFactory.createParser('json', {
            parser_config: {
                mappings: [
                    { name: 'temperature', json_path: 'sensor.temp', divisor: 10, unit: 'C' },
                    { name: 'firstVoltage', json_path: 'items[0].voltage' },
                    { name: 'raw', json_path: 'sensor.raw' }
                ],
                alarm_rules: [
                    { parameter: 'temperature', operator: 'gt', value: 50, severity: 'alarm', message: 'Panas' },
                    { parameter: 'temperature', operator: 'lt', value: 100, severity: 'warning' }
                ]
            }
        });
        const res = parser.parse(JSON.stringify({ sensor: { temp: 550, raw: 'ok' }, items: [{ voltage: 220 }] }));
        expect(res.success).toBe(true);
        expect(res.data.temperature).toBe(55);
        expect(res.data.temperature_unit).toBe('C');
        expect(res.data.firstVoltage).toBe(220);
        expect(res.data.raw).toBe('ok');
        expect(res.status).toBe('Alarm');
        expect(res.alarms.length).toBe(1);
        expect(res.warnings.length).toBe(1);
    });

    test('tanpa mapping menyalin seluruh objek, input log berisi JSON, dan input invalid', () => {
        const parser = ParserFactory.createParser('json', {});
        const res = parser.parse('log: {"a":1,"b":"x"}');
        expect(res.success).toBe(true);
        expect(res.data).toEqual({ a: 1, b: 'x' });

        const fromObj = parser.parse({ c: 3 });
        expect(fromObj.success).toBe(true);
        expect(fromObj.data.c).toBe(3);

        const bad = parser.parse('bukan json');
        expect(bad.success).toBe(false);
        expect(bad.status).toBe('Disconnect');
    });
});

describe('RcmsParser', () => {
    const config = {
        parser_config: {
            format: 'binary',
            mappings: [
                { name: 'voltage', byte_offset: 0, type: 'uint16', divisor: 10, unit: 'V', label: 'Voltage' },
                { name: 'current', byte_offset: 2, type: 'int16', unit: 'A' },
                { name: 'mode', byte_offset: 4, length: 4, type: 'ascii' }
            ],
            alarm_rules: [
                { parameter: 'voltage', operator: 'gt', value: 240, severity: 'alarm' }
            ],
            tag_mappings: {
                group1: {
                    params: {
                        FREQ: { name: 'frequency', divisor: 100, unit: 'MHz' },
                        MODE: { name: 'mode' }
                    }
                }
            }
        },
        threshold_overrides: { voltage: { max: 250 } }
    };

    test('parse binary, string hex, alarm, threshold override, dan label/unit', () => {
        const parser = new RcmsParser(config);
        const buf = Buffer.alloc(8);
        buf.writeUInt16BE(2405, 0);
        buf.writeInt16BE(-120, 2);
        buf.write('AUTO', 4, 'ascii');
        const res = parser.parse(buf);
        expect(res.success).toBe(true);
        expect(res.data.voltage).toBe(240.5);
        expect(res.data.voltage_unit).toBe('V');
        expect(res.data.current).toBe(-120);
        expect(res.data.mode).toBe('AUTO');
        expect(res.status).toBe('Alarm');
        expect(res.alarms.length).toBe(1);

        const resStr = parser.parse(buf.toString('hex'));
        expect(resStr.success).toBe(true);
        expect(resStr.data.voltage).toBe(240.5);

        const overrideParser = new RcmsParser({
            ...config,
            parser_config: {
                ...config.parser_config,
                alarm_rules: [{ parameter: 'voltage', operator: 'gt', value: 250, severity: 'alarm' }]
            },
            threshold_overrides: { voltage: { max: 240 } }
        });
        const resOverride = overrideParser.parse(buf);
        expect(resOverride.data.voltage).toBe(240);
        expect(resOverride.data.voltage_original).toBe(240.5);
        expect(resOverride.status).toBe('Normal');

        const fail = parser.parse(12345);
        expect(fail.success).toBe(false);
        expect(fail.status).toBe('Disconnect');
    });

    test('parseHexAscii menambahkan label dan parseTagFormat membaca TAG=VALUE', () => {
        const parser = new RcmsParser({ parser_config: { format: 'hex_ascii', mappings: config.parser_config.mappings } });
        const buf = Buffer.alloc(8);
        buf.writeUInt16BE(2200, 0);
        const res = parser.parse(buf);
        expect(res.data.voltage).toBe(220);
        expect(res.data.voltage_label).toBe('Voltage');
        expect(res.data.voltage_unit).toBe('V');

        const tagParser = new RcmsParser(config);
        const parsed = tagParser.parseTagFormat('FREQ=11850;MODE=LOCAL;');
        expect(parsed.frequency).toBe(118.5);
        expect(parsed.frequency_unit).toBe('MHz');
        expect(parsed.mode).toBe('LOCAL');
        expect(tagParser.parseTagFormat('FREQ=11850;').frequency).toBe(118.5);
        expect(tagParser.test('FREQ=11850;').success).toBe(true);
    });
});

describe('UniversalApiParser', () => {
    test('mapping nested, array index, group, divisor, unit, dan parse objek data', () => {
        const parser = new UniversalApiParser({
            parser_config: {
                mappings: [
                    { name: 'temp', json_path: 'device.env.temp', divisor: 10, unit: 'C' },
                    { name: 'first', json_path: 'items[0].value' },
                    { name: 'volt', json_path: 'volt', group: 'electrical', unit: 'V' }
                ],
                alarm_rules: [{ parameter: 'temp', operator: 'gt', value: 60, severity: 'alarm' }]
            }
        });
        expect(parser.isHttpPull).toBe(true);
        expect(parser.getNestedValue({ a: { b: [{ c: 7 }] } }, 'a.b[0].c')).toBe(7);
        expect(parser.getNestedValue({ a: null }, 'a.b')).toBeNull();
        expect(parser.getNestedValue({}, '')).toBeUndefined();

        const res = parser.parse(JSON.stringify({ device: { env: { temp: 650 } }, volt: 220, items: [{ value: 9 }] }));
        expect(res.success).toBe(true);
        expect(res.data.temp).toBe(65);
        expect(res.data.temp_unit).toBe('C');
        expect(res.data.first).toBe(9);
        expect(res.data.electrical.volt).toBe(220);
        expect(res.data.electrical.volt_unit).toBe('V');
        expect(res.status).toBe('Alarm');

        const wrapped = parser.parse({ data: { already: 'parsed' } });
        expect(wrapped.success).toBe(true);
        expect(wrapped.data).toEqual({ already: 'parsed' });

        expect(parser.parse('{bad').success).toBe(false);
    });

    test('fetchApiData memakai endpoint template dan menangani error HTTP', async () => {
        const parser = new UniversalApiParser({
            parser_config: {
                endpoint_url: 'http://{ip}:{port}/custom',
                mappings: [{ name: 'value', json_path: 'reading.value', divisor: 2 }]
            }
        });
        const originalFetch = global.fetch;
        let calledUrl = null;
        global.fetch = async (url) => {
            calledUrl = url;
            return { ok: true, status: 200, statusText: 'OK', json: async () => ({ reading: { value: 100 } }) };
        };
        try {
            const res = await parser.fetchApiData('10.0.0.5', 8080);
            expect(calledUrl).toBe('http://10.0.0.5:8080/custom');
            expect(res.success).toBe(true);
            expect(res.data.value).toBe(50);
        } finally {
            global.fetch = originalFetch;
        }

        global.fetch = async () => ({ ok: false, status: 503, statusText: 'Service Unavailable' });
        try {
            const err = await parser.fetchApiData('10.0.0.5', 8080);
            expect(err.success).toBe(false);
            expect(err.status).toBe('Disconnect');
            expect(err.error).toContain('503');
        } finally {
            global.fetch = originalFetch;
        }
    });
});

describe('snmp_host_resources', () => {
    test('parse status Normal, Warning, Alarm, dan input invalid', () => {
        const normal = SnmpHostResources.parse({ ram_total: 16, ram_used: 8, disk_usage: 40, cpu_usage: 30 });
        expect(normal.success).toBe(true);
        expect(normal.status).toBe('Normal');
        expect(normal.data.RAM_Usage.value).toBe('50.0');
        expect(normal.data.CPU_Usage.unit).toBe('%');

        const warning = SnmpHostResources.parse(Buffer.from(JSON.stringify({ ram_total: 16, ram_used: 14, disk_usage: 50, cpu_usage: 50 })));
        expect(warning.status).toBe('Warning');

        const alarm = SnmpHostResources.parse(JSON.stringify({ ram_total: 16, ram_used: 16, disk_usage: 96, cpu_usage: 50 }));
        expect(alarm.status).toBe('Alarm');

        const bad = SnmpHostResources.parse('not-json');
        expect(bad.success).toBe(false);
        expect(SnmpHostResources.parse(123).error).toBeTruthy();
    });
});
