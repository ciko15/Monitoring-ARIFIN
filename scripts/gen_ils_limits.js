/**
 * Generate data limitasi ILS (Thales & Normac) — SATU sumber kebenaran.
 *
 * Semua limitasi disimpan di db/limitation_config.json dan diikat ke parser
 * masing-masing lewat `target_parsers`. Tidak ada rule yang menargetkan dua merk
 * sekaligus, sehingga tidak ada limitasi ganda/tumpang tindih antar parser.
 *
 * Jalankan: node scripts/gen_ils_limits.js
 */
const fs = require('fs');
const path = require('path');

const LIMIT_PATH = path.join(__dirname, '..', 'db', 'limitation_config.json');

// [nama tampilan, source (field parser), unit, alarmMin, alarmMax, warnMin, warnMax]
const LLZ_THALES = [
    ['CRS Pos. RF Level', 'exec_mon1_rf', '%', 85, 115, 90, 110],
    ['CRS Pos. DDM', 'exec_mon1_ddm', '%', -2, 2, -1.5, 1.5],
    ['CRS Pos. SDM', 'exec_mon1_sdm', '%', 35, 45, 37, 43],
    ['Ident AM', 'exec_mon1_ident', '%', 5, 20, 6, 15],
    ['CRS Width RF Level', 'exec_mon1_width_rf', '%', 85, 115, 90, 110],
    ['CRS Width DDM', 'exec_mon1_width_ddm', '%', -2, 2, -1.5, 1.5],
    ['CRS Width SDM', 'exec_mon1_width_sdm', '%', 35, 45, 37, 43],
    ['CLR Width RF Level', 'exec_mon1_clr_rf', '%', 85, 115, 90, 110],
    ['CLR Width DDM', 'exec_mon1_clr_ddm', '%', 20, 30, 22, 28],
    ['CLR Width SDM', 'exec_mon1_clr_sdm', '%', 35, 45, 37, 43],
    ['Nearfield Pos. RF', 'exec_mon1_nf_rf', '%', 70, 125, 80, 120],
    ['Nearfield Pos. DDM', 'exec_mon1_nf_ddm', '%', -2, 2, -1.5, 1.5],
    ['Nearfield Pos. SDM', 'exec_mon1_nf_sdm', '%', 35, 45, 37, 43],
    ['Frequency Deviation', 'exec_mon1_freq_dev', 'kHz', 0, 5, 0, 4],
];

const GP_THALES = [
    ['GP Angle', 'exec_mon1_angle', '°', 2.75, 3.25, 2.85, 3.15],
    ['CRS Pos. RF Level', 'exec_mon1_rf', '%', 90, 110, 93, 107],
    ['CRS Pos. DDM', 'exec_mon1_ddm', '%', -2, 2, -1.5, 1.5],
    ['CRS Pos. SDM', 'exec_mon1_sdm', '%', 65, 82, 68, 80],
    ['CRS Width RF Level', 'exec_mon1_width_rf', '%', 85, 110, 88, 108],
    ['CRS Width DDM', 'exec_mon1_width_ddm', '%', 10, 22, 12, 20],
    ['CRS Width SDM', 'exec_mon1_width_sdm', '%', 65, 82, 68, 80],
    ['CLR Width RF Level', 'exec_mon1_clr_rf', '%', 85, 120, 88, 115],
    ['CLR Width DDM', 'exec_mon1_clr_ddm', '%', 20, 35, 22, 32],
    ['CLR Width SDM', 'exec_mon1_clr_sdm', '%', 65, 90, 68, 85],
    ['Nearfield Pos. RF Level', 'exec_mon1_nf_rf', '%', 70, 125, 80, 120],
    ['Nearfield Pos. DDM', 'exec_mon1_nf_ddm', '%', -4, 4, -3, 3],
    ['Nearfield Pos. SDM', 'exec_mon1_nf_sdm', '%', 65, 90, 68, 85],
];

// Template ils_llz_normac: rf_level, crs_ddm, crs_sdm, clr_ddm, clr_sdm
const LLZ_NORMAC = [
    ['CRS Pos. RF Level', 'rf_level', '%', 85, 115, 90, 110],
    ['CRS Pos. DDM', 'crs_ddm', '%', -2, 2, -1.5, 1.5],
    ['CRS Pos. SDM', 'crs_sdm', '%', 35, 45, 37, 43],
    ['CLR Width DDM', 'clr_ddm', '%', 20, 30, 22, 28],
    ['CLR Width SDM', 'clr_sdm', '%', 35, 45, 37, 43],
];

// Template ils_gp_normac: rf_level, crs_ddm, crs_sdm, clr_ddm, clr_sdm
const GP_NORMAC = [
    ['CRS Pos. RF Level', 'rf_level', '%', 90, 110, 93, 107],
    ['CRS Pos. DDM', 'crs_ddm', '%', -2, 2, -1.5, 1.5],
    ['CRS Pos. SDM', 'crs_sdm', '%', 65, 82, 68, 80],
    ['CLR Width DDM', 'clr_ddm', '%', 20, 35, 22, 32],
    ['CLR Width SDM', 'clr_sdm', '%', 65, 90, 68, 85],
];

const SETS = [
    { label: 'Thales GP', sup: 'ILS-GP', suffix: '', parsers: ['ils_gp_thales421'], idBase: 3001, params: GP_THALES },
    { label: 'Normac GP', sup: 'ILS-GP', suffix: ' (Normac)', parsers: ['ils_gp_normac', 'ils_gp_normac7030'], idBase: 3101, params: GP_NORMAC },
    { label: 'Thales LLZ', sup: 'ILS-LLZ', suffix: '', parsers: ['ils_llz_thales421'], idBase: 4001, params: LLZ_THALES },
    { label: 'Normac LLZ', sup: 'ILS-LLZ', suffix: ' (Normac)', parsers: ['ils_llz_normac', 'ils_llz_normac7030'], idBase: 4101, params: LLZ_NORMAC },
];

function buildEntries(set) {
    let id = set.idBase;
    return set.params.map(([name, source, unit, aMin, aMax, wMin, wMax]) => ({
        id: id++,
        name: `${name}${set.suffix}`,
        label: `${name}${set.suffix}`,
        source,
        unit,
        value_type: 'numeric',
        match_mode: 'contains',
        is_active: true,
        target_parsers: [...set.parsers],
        min_warning_limit: String(wMin),
        min_alarm_limit: String(aMin),
        max_warning_limit: String(wMax),
        max_alarm_limit: String(aMax),
        wlv: String(wMin),
        alv: String(aMin),
        whv: String(wMax),
        ahv: String(aMax),
        sup_category: set.sup,
        category: 'Navigation',
    }));
}

const allParserIds = SETS.flatMap(s => s.parsers);
const limits = JSON.parse(fs.readFileSync(LIMIT_PATH, 'utf8'));
const ownedByIls = (entry) => Array.isArray(entry.target_parsers) &&
    entry.target_parsers.some(t => allParserIds.includes(t));

const out = [];
let inserted = false;
for (const entry of limits) {
    if (!ownedByIls(entry)) { out.push(entry); continue; }
    if (!inserted) {
        for (const set of SETS) out.push(...buildEntries(set));
        inserted = true;
    }
}
if (!inserted) for (const set of SETS) out.push(...buildEntries(set));

fs.writeFileSync(LIMIT_PATH, JSON.stringify(out, null, 2));

for (const set of SETS) {
    const entries = buildEntries(set);
    console.log(`[GEN] ${set.label.padEnd(11)} ${String(entries.length).padStart(2)} rule -> ${set.parsers.join(', ')}`);
}
console.log(`[GEN] total entri limitation_config.json: ${out.length}`);
