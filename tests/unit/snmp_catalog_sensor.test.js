import { describe, test, expect } from 'bun:test';

const catalog = require('../../src/utils/snmp_oid_catalog');
const sensorUtils = require('../../src/parsers/snmp_sensor_utils');

describe('snmp_oid_catalog', () => {
    test('normalizeOid membersihkan leading dot dan array', () => {
        expect(catalog.normalizeOid('.1.3.6.1')).toBe('1.3.6.1');
        expect(catalog.normalizeOid([1, 3, 6, 1])).toBe('1.3.6.1');
        expect(catalog.normalizeOid(null)).toBe('');
    });

    test('lookupOidEntry exact dan prefix terpanjang', () => {
        const cat = [
            { oid: '1.3.6.1.2.1.1.5.0', name: 'sysName', label: 'System Name', category: 'System', mib: 'SNMPv2-MIB' },
            { oid_prefix: '1.3.6.1.2.1.2.2.1', name: 'ifTable', label: 'Interface Table', category: 'Network', mib: 'IF-MIB' },
            { oid_prefix: '1.3.6.1.2.1.2.2.1.8', name: 'ifOperStatus', label: 'Oper Status', category: 'Network', mib: 'IF-MIB', scale: 1 }
        ];
        expect(catalog.lookupOidEntry('.1.3.6.1.2.1.1.5.0', cat).name).toBe('sysName');
        expect(catalog.lookupOidEntry('1.3.6.1.2.1.2.2.1.8.3', cat).name).toBe('ifOperStatus');
        expect(catalog.lookupOidEntry('1.3.6.1.2.1.2.2.1.10.3', cat).name).toBe('ifTable');
        expect(catalog.lookupOidEntry('1.3.6.1.2.1.99.0', cat)).toBeNull();
    });

    test('displayValue mendukung scale milliC dan unit', () => {
        const cat = [
            { oid: '1.3.6.1.4.1.1', name: 'temp', scale: 1000, unit: 'milliC' },
            { oid: '1.3.6.1.4.1.2', name: 'volt', scale: 10 },
            { oid: '1.3.6.1.4.1.3', name: 'state', unit: 'state' }
        ];
        expect(catalog.enrichVarBind({ oid: '1.3.6.1.4.1.1', value: 42500 }, cat).displayValue).toBe('42.5 C');
        expect(catalog.enrichVarBind({ oid: '1.3.6.1.4.1.2', value: 100 }, cat).displayValue).toBe('10');
        expect(catalog.enrichVarBind({ oid: '1.3.6.1.4.1.3', value: 'up' }, cat).displayValue).toBe('up state');
        expect(catalog.enrichVarBind({ oid: '1.3.6.1.4.1.99', value: 'abc' }, cat).displayValue).toBe('abc');
    });

    test('enrichVarBind dan formatBindingLine', () => {
        const cat = [{ oid: '1.3.6.1.2.1.1.5.0', name: 'sysName', label: 'System Name', category: 'System', mib: 'SNMPv2-MIB', profiles: ['switch'] }];
        const vb = catalog.enrichVarBind({ oid: [1, 3, 6, 1, 2, 1, 1, 5, 0], value: 'SW-1' }, cat);
        expect(vb.oid).toBe('.1.3.6.1.2.1.1.5.0');
        expect(vb.rawOid).toBe('1.3.6.1.2.1.1.5.0');
        expect(vb.value).toBe('SW-1');
        expect(vb.displayValue).toBe('SW-1');
        expect(vb.name).toBe('sysName');
        expect(vb.matchedBy).toBe('exact');
        expect(vb.profiles).toEqual(['switch']);

        const line = catalog.formatBindingLine(vb);
        expect(line).toContain('.1.3.6.1.2.1.1.5.0 = SW-1');
        expect(line).toContain('System Name');
        expect(line).toContain('System | SNMPv2-MIB');

        const unknown = catalog.enrichVarBind({ oid: '1.9.9', value: 1 }, []);
        expect(unknown.name).toBeNull();
        expect(unknown.matchedBy).toBeNull();
    });
});

describe('snmp_sensor_utils', () => {
    const fakeWalk = (map) => async (_session, oid) => {
        const key = oid.join('.');
        return (map[key] || []).map(vb => ({ oid: [...oid, ...vb.index], value: vb.value }));
    };

    test('readTemperatureSensors memilih sensor Celsius operasional & hottest', async () => {
        const walk = fakeWalk({
            '1.3.6.1.2.1.47.1.1.1.1.7': [
                { index: [1], value: 'CPU' },
                { index: [2], value: 'Board' },
                { index: [3], value: 'Off' }
            ],
            '1.3.6.1.2.1.99.1.1.1.1': [
                { index: [1], value: 8 },
                { index: [2], value: 8 },
                { index: [3], value: 8 },
                { index: [4], value: 9 }
            ],
            '1.3.6.1.2.1.99.1.1.1.2': [
                { index: [1], value: 8 },
                { index: [2], value: 8 },
                { index: [3], value: 8 }
            ],
            '1.3.6.1.2.1.99.1.1.1.4': [
                { index: [1], value: 42000 },
                { index: [2], value: 51000 },
                { index: [3], value: 99000 },
                { index: [4], value: 999 }
            ],
            '1.3.6.1.2.1.99.1.1.1.5': [
                { index: [1], value: 1 },
                { index: [2], value: 1 },
                { index: [3], value: 2 }
            ]
        });
        const res = await sensorUtils.readTemperatureSensors({}, walk);
        expect(res.sensors.length).toBe(2);
        expect(res.sensors[0].name).toBe('CPU');
        expect(res.sensors[0].value_c).toBe(42);
        expect(res.hottest.name).toBe('Board');
        expect(res.hottest.value_c).toBe(51);
    });

    test('readAlcatelTemperature dan readUcdTemperatureSensors', async () => {
        const alcatelWalk = async () => [];
        const alcatelGet = async () => 38;
        const alcatel = await sensorUtils.readAlcatelTemperature({}, alcatelWalk, alcatelGet);
        expect(alcatel.hottest.name).toBe('Chassis');
        expect(alcatel.hottest.value_c).toBe(38);

        const emptyAlcatel = await sensorUtils.readAlcatelTemperature({}, async () => [], async () => undefined);
        expect(emptyAlcatel.hottest).toBeNull();

        const ucd = await sensorUtils.readUcdTemperatureSensors(
            {},
            fakeWalk({
                '1.3.6.1.4.1.2021.13.16.2.1.2': [{ index: [1], value: 'CPU Temp' }],
                '1.3.6.1.4.1.2021.13.16.2.1.3': [{ index: [1], value: 45000 }]
            })
        );
        expect(ucd.sensors.length).toBe(1);
        expect(ucd.sensors[0].name).toBe('CPU Temp');
        expect(ucd.hottest.value_c).toBe(45);
    });
});
