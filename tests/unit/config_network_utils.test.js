import { describe, test, expect } from 'bun:test';
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..');
const parsingConfigs = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/equipment_parsing_config.json'), 'utf8'));
const limitations = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/limitation_config.json'), 'utf8'));
const templates = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/templates_config.json'), 'utf8'));
const airport = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/airport_config.json'), 'utf8'));
const branch = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/branch_profile.json'), 'utf8'));
const supCategory = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/sup_category.json'), 'utf8'));
const switchConfig = require('../../src/config/switch_audit_config');
const serverConfig = require('../../src/config/server_audit_config');
const networkUtils = require('../../src/utils/network.ts');

describe('registry konfigurasi aplikasi', () => {
    test('equipment_parsing_config memuat parser utama dan field wajib', () => {
        expect(Array.isArray(parsingConfigs)).toBe(true);
        expect(parsingConfigs.length).toBeGreaterThanOrEqual(30);
        const ids = parsingConfigs.map(p => p.id);
        expect(new Set(ids).size).toBeGreaterThanOrEqual(34);
        for (const id of [
            'dvor_maru_220', 'dme_maru_310_320', 'asterix_radar', 'asterix_adsb',
            'ils_gp_thales421', 'ils_llz_thales421', 'ils_gp_normac', 'ils_llz_normac',
            'pm5560_modbus', 'temp_humidity_modbus', 'vhf_t6tv', 'vhf_marc_rse',
            'snmp_system', 'snmp_network_basic', 'snmp_host_resources_01', 'universal_api'
        ]) {
            expect(ids).toContain(id);
        }
        for (const entry of parsingConfigs) {
            expect(typeof entry.id).toBe('string');
            expect(entry.id.length).toBeGreaterThan(0);
            expect(typeof entry.name).toBe('string');
            if (entry.category !== undefined) expect(typeof entry.category).toBe('string');
        }
        // Setiap parser yang ditargetkan limitasi terdaftar (mengizinkan alias 7030 Normac)
        const aliases = new Set(['ils_gp_normac7030', 'ils_llz_normac7030']);
        const known = new Set([...ids, ...aliases]);
        for (const lim of limitations) {
            for (const target of lim.target_parsers || []) {
                expect(known.has(target)).toBe(true);
            }
        }
    });

    test('limitation_config: target parser tunggal, urutan ambang valid, nama unik per keluarga', () => {
        expect(Array.isArray(limitations)).toBe(true);
        expect(limitations.length).toBeGreaterThanOrEqual(60);

        const families = [
            { name: 'Thales LLZ', parsers: ['ils_llz_thales421'] },
            { name: 'Thales GP', parsers: ['ils_gp_thales421'] },
            { name: 'Normac LLZ', parsers: ['ils_llz_normac', 'ils_llz_normac7030'] },
            { name: 'Normac GP', parsers: ['ils_gp_normac', 'ils_gp_normac7030'] }
        ];
        const allIls = new Set(families.flatMap(f => f.parsers));
        const namesByFamily = new Map(families.map(f => [f.name, new Set()]));

        for (const lim of limitations) {
            expect(Array.isArray(lim.target_parsers)).toBe(true);
            expect(lim.target_parsers.length).toBeGreaterThan(0);
            expect(typeof lim.name).toBe('string');
            expect(lim.name.length).toBeGreaterThan(0);

            const ilsTargets = (lim.target_parsers || []).filter(t => allIls.has(t));
            if (ilsTargets.length > 0) {
                const matchedFamilies = families.filter(f => ilsTargets.some(t => f.parsers.includes(t)));
                expect(matchedFamilies.length).toBe(1);
                const fam = matchedFamilies[0];
                const key = String(lim.name || '').toLowerCase().trim();
                expect(namesByFamily.get(fam.name).has(key)).toBe(false);
                namesByFamily.get(fam.name).add(key);

                if (lim.value_type === 'numeric' && lim.is_active !== false) {
                    const minAlarm = Number(lim.min_alarm_limit);
                    const maxAlarm = Number(lim.max_alarm_limit);
                    const minWarn = Number(lim.min_warning_limit);
                    const maxWarn = Number(lim.max_warning_limit);
                    if ([minAlarm, maxAlarm, minWarn, maxWarn].every(Number.isFinite)) {
                        expect(minAlarm).toBeLessThan(maxAlarm);
                        expect(minAlarm).toBeLessThanOrEqual(minWarn);
                        expect(minWarn).toBeLessThanOrEqual(maxWarn);
                        expect(maxWarn).toBeLessThanOrEqual(maxAlarm);
                    }
                }
            }
        }
        expect(namesByFamily.get('Thales LLZ').size).toBeGreaterThanOrEqual(14);
        expect(namesByFamily.get('Thales GP').size).toBeGreaterThanOrEqual(13);
        expect(namesByFamily.get('Normac LLZ').size).toBeGreaterThanOrEqual(5);
        expect(namesByFamily.get('Normac GP').size).toBeGreaterThanOrEqual(5);
    });

    test('templates, airport, branch profile, dan sup_category berbentuk valid', () => {
        expect(Array.isArray(templates)).toBe(true);
        const llz = templates.find(t => t.id === 'ils_llz_normac');
        const gp = templates.find(t => t.id === 'ils_gp_normac');
        expect(llz && Array.isArray(llz.parameters)).toBe(true);
        expect(gp && Array.isArray(gp.parameters)).toBe(true);
        expect(llz.parameters.some(p => p.name === 'rf_level')).toBe(true);

        expect(airport && typeof airport === 'object').toBe(true);
        expect(typeof airport.code).toBe('string');
        expect(branch && typeof branch === 'object').toBe(true);
        expect(typeof branch.siteId).toBe('string');
        expect(branch.services && typeof branch.services.producer).toBe('string');
        expect(Array.isArray(supCategory)).toBe(true);
    });

    test('konfigurasi audit switch & server memiliki threshold dan OID', () => {
        expect(switchConfig.thresholds.temperature.critical).toBeGreaterThan(switchConfig.thresholds.temperature.warning);
        expect(switchConfig.thresholds.cpu.critical).toBeGreaterThan(switchConfig.thresholds.cpu.warning);
        expect(switchConfig.oids.ifOperStatus.length).toBeGreaterThan(5);
        expect(serverConfig.thresholds.cpu_critical_pct).toBeGreaterThan(serverConfig.thresholds.cpu_warning_pct);
        expect(serverConfig.thresholds.memory_critical_pct).toBeGreaterThan(serverConfig.thresholds.memory_warning_pct);
        expect(serverConfig.oids.hrSWRunName.length).toBeGreaterThan(5);
        expect(serverConfig.systemProcessIgnoreList).toContain('svchost.exe');
    });
});

describe('network.ts validators', () => {
    test('isValidIP dan isValidOID', () => {
        expect(networkUtils.isValidIP('192.168.1.1')).toBe(true);
        expect(networkUtils.isValidIP('0.0.0.0')).toBe(true);
        expect(networkUtils.isValidIP('255.255.255.255')).toBe(true);
        expect(networkUtils.isValidIP('256.1.1.1')).toBe(false);
        expect(networkUtils.isValidIP('1.2.3')).toBe(false);
        expect(networkUtils.isValidIP('abc.def.ghi.jkl')).toBe(false);
        expect(networkUtils.isValidOID('1.3.6.1.2.1.1.5.0')).toBe(true);
        expect(networkUtils.isValidOID('1.3.6..1')).toBe(true); // regex [0-9.]+
        expect(networkUtils.isValidOID('1.3.6;drop')).toBe(false);
        expect(networkUtils.isValidOID('')).toBe(false);
    });
});
