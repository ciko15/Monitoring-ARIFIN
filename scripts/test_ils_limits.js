/**
 * Validasi data limitasi ILS (Thales & Normac).
 *
 * Memastikan:
 *  1. Setiap rule menunjuk field yang benar-benar dihasilkan parser-nya.
 *  2. Nama limitasi cocok dengan label yang dipakai UI (Thales: blok panel,
 *     Normac: template) sehingga warna limitasi benar-benar aktif.
 *  3. Tidak ada rule yang menargetkan dua merk/keluarga parser sekaligus.
 *  4. Untuk tiap parser, rule pertama yang cocok (prioritas UI) berasal dari
 *     parser itu sendiri -> tidak ada tumpang tindih dengan Thales/Normac lain.
 *  5. Batas Warning/Alarm valid dan tidak ada nama ganda dalam satu parser.
 *
 * Jalankan: node scripts/test_ils_limits.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const LlzThales = require(path.join(ROOT, 'src/parsers/ils_llz_thales421.js'));
const GpThales = require(path.join(ROOT, 'src/parsers/ils_gp_thales421.js'));
const LlzNormac = require(path.join(ROOT, 'src/parsers/ils_llz_normac.js'));
const GpNormac = require(path.join(ROOT, 'src/parsers/ils_gp_normac.js'));

const limits = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/limitation_config.json'), 'utf8'));
const templates = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/templates_config.json'), 'utf8'));
const enhancements = fs.readFileSync(path.join(ROOT, 'public/enhancements.js'), 'utf8');

function frame({ size, subtype, byte4, floats }) {
    const b = Buffer.alloc(size, 0);
    b[0] = 0x11; b[1] = 0x8D; b[2] = 0x40; b[3] = subtype; b[4] = byte4;
    for (const [o, v] of Object.entries(floats)) b.writeFloatLE(v, +o);
    return b;
}

// --- Output parser untuk validasi field ---
const PARSER_OUTPUT = {
    ils_llz_thales421: (() => {
        const p = new LlzThales();
        p.parse(frame({ size: 85, subtype: 0x0C, byte4: 0x00, floats: { 15: 98.3, 19: 0.0009, 23: 40.4, 27: 8, 31: 98.4, 35: -0.0026, 39: 40.5, 43: 101.0, 47: 0.2553, 51: 39.8, 57: 98.7, 61: 0.0046, 65: 40.2, 79: 2.9 } }));
        return p.parse(frame({ size: 85, subtype: 0x0E, byte4: 0x00, floats: { 15: 99.1, 19: -0.002, 23: 40.5, 27: 8, 31: 99.4, 35: 0.153, 39: 40.7, 43: 99.1, 47: 0.252, 51: 39.8, 57: 98.8, 61: 0.004, 65: 40.2, 79: 2.9 } })).data;
    })(),
    ils_gp_thales421: (() => {
        const p = new GpThales();
        p.parse(frame({ size: 80, subtype: 0x0C, byte4: 0x00, floats: { 15: 99.4, 19: -0.0077, 23: 73.7, 31: 97.3, 35: 0.16, 39: 73.7, 43: 110.4, 47: 0.298, 51: 79.6, 57: 100, 61: 0.01, 65: 79, 66: 3.041 } }));
        return p.parse(frame({ size: 92, subtype: 0x01, byte4: 0x40, floats: { 52: 105.8, 56: -0.124, 60: 79.9, 66: 98.3, 70: 0.192, 74: 80.8, 78: 100.3, 82: 0.3046, 86: 77.5 } })).data;
    })(),
    ils_llz_normac: (() => {
        const p = new LlzNormac({});
        return p.parse(Buffer.concat([Buffer.from([0x7E, 0x7E, 0x7E, 0x81]), Buffer.alloc(40)])).data;
    })(),
    ils_gp_normac: (() => {
        const p = new GpNormac({});
        const raw = Buffer.from('7E7E7E7E08C10003F202D1011300DA04CFFF36010000000038005E04E7FF8C012E04FFFF6B001C00FFFF9404FFFF1C041801FFFF0000FFFF0000FFFFFEFF3101FFFF0000FFFFA504849A8E070A00000000000000000000000000000000000000000000000004F102', 'hex');
        return p.parse(raw).data;
    })(),
};

// --- Set limitasi per keluarga parser ---
const SETS = [
    { name: 'Thales LLZ', outputKey: 'ils_llz_thales421', ui: { type: 'block', parserId: 'ils_llz_thales421' }, parsers: ['ils_llz_thales421'] },
    { name: 'Thales GP', outputKey: 'ils_gp_thales421', ui: { type: 'block', parserId: 'ils_gp_thales421' }, parsers: ['ils_gp_thales421'] },
    { name: 'Normac LLZ', outputKey: 'ils_llz_normac', ui: { type: 'template', templateId: 'ils_llz_normac' }, parsers: ['ils_llz_normac', 'ils_llz_normac7030'] },
    { name: 'Normac GP', outputKey: 'ils_gp_normac', ui: { type: 'template', templateId: 'ils_gp_normac' }, parsers: ['ils_gp_normac', 'ils_gp_normac7030'] },
];

// --- Port logika pewarnaan UI (public/enhancements.js) ---
function extractObjectLiteral(src, marker) {
    const start = src.indexOf(marker);
    assert.ok(start >= 0, `${marker} ditemukan`);
    const open = src.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(open, i + 1); }
    }
    throw new Error('objek tidak lengkap');
}

const ALIAS_MAP = new Function(`return (${extractObjectLiteral(enhancements, 'const aliasMap = {')})`)();

function normalizeLimitLabel(label) {
    return String(label || '').split('(')[0].replace(/\[.*?\]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function checkNameMatch(targetStr, candStr, isExact) {
    if (!targetStr || !candStr) return false;
    if (targetStr === candStr) return true;
    if (!isExact && targetStr.length >= 4 && candStr.length >= 4 && (targetStr.includes(candStr) || candStr.includes(targetStr))) return true;

    const canonTarget = targetStr.replace(/[^a-z0-9]/g, '');
    const canonCand = candStr.replace(/[^a-z0-9]/g, '');
    if (!canonTarget || !canonCand) return false;
    if (canonTarget === canonCand) return true;
    if (!isExact && canonTarget.length >= 4 && canonCand.length >= 4 && (canonTarget.includes(canonCand) || canonCand.includes(canonTarget))) return true;

    const targetTokens = targetStr.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
    const candTokens = candStr.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
    if (targetTokens && candTokens && targetTokens === candTokens) return true;

    for (const [key, aliases] of Object.entries(ALIAS_MAP)) {
        const variants = [key, ...aliases].map(a => a.replace(/[^a-z0-9]/g, ''));
        const candMatches = variants.some(v => canonCand === v || (!isExact && v.length >= 4 && canonCand.length >= 4 && (canonCand.includes(v) || v.includes(canonCand))));
        const targetMatches = variants.some(v => canonTarget === v || (!isExact && v.length >= 4 && canonTarget.length >= 4 && (canonTarget.includes(v) || v.includes(canonTarget))));
        if (candMatches && targetMatches) return true;
    }
    return false;
}

function matchesLabel(entry, label) {
    const clean = normalizeLimitLabel(label);
    const isExact = entry.match_mode === 'exact';
    return checkNameMatch(clean, normalizeLimitLabel(entry.name || entry.label || ''), isExact) ||
        checkNameMatch(clean, normalizeLimitLabel(entry.source || ''), isExact);
}

function matchesParser(entry, parserId) {
    const list = Array.isArray(entry.target_parsers) ? entry.target_parsers : String(entry.target_parsers || '').split(',');
    return list.map(p => p.trim().toLowerCase()).includes(String(parserId).toLowerCase());
}

function uiLabelsForBlock(parserId) {
    const start = enhancements.indexOf(`parserId === '${parserId}'`);
    assert.ok(start >= 0, `blok UI ${parserId} ditemukan`);
    const otherIds = SETS.filter(s => s.ui.type === 'block' && s.ui.parserId !== parserId).map(s => s.ui.parserId);
    const candidates = [...otherIds.map(id => enhancements.indexOf(`parserId === '${id}'`)), enhancements.indexOf('// ──', start + 10), enhancements.length].filter(p => p > start);
    const block = enhancements.slice(start, Math.min(...candidates));
    const colorLabels = [...new Set([...block.matchAll(/getLimitColor\(sup, '([^']+)'/g)].map(m => m[1]))];
    return colorLabels;
}

function uiLabelsForTemplate(templateId) {
    const tmpl = templates.find(t => t.id === templateId);
    assert.ok(tmpl, `template ${templateId} ditemukan`);
    const NON_MEASUREMENT = new Set(['tx_main_label', 'tx_stby_label', 'tx_data', 'status_label']);
    return tmpl.parameters
        .filter(p => !NON_MEASUREMENT.has(p.name))
        .map(p => p.label || p.name);
}

let checks = 0;
const ok = (name, cond) => { assert.ok(cond, name); checks++; console.log(`  [PASS] ${name}`); };

const allParserIds = new Set(SETS.flatMap(s => s.parsers));

// 0. Tidak ada rule lintas-merk (mis. Thales + Normac dalam satu target_parsers)
for (const entry of limits) {
    const targets = (entry.target_parsers || []).filter(t => allParserIds.has(t));
    if (targets.length === 0) continue;
    const families = SETS.filter(s => targets.some(t => s.parsers.includes(t)));
    ok(`target parser tunggal: ${entry.id} ${entry.name}`, families.length === 1);
}

for (const set of SETS) {
    console.log(`\n=== ${set.name} ===`);

    const labels = set.ui.type === 'block' ? uiLabelsForBlock(set.ui.parserId) : uiLabelsForTemplate(set.ui.templateId);
    const entries = limits.filter(e => (e.target_parsers || []).some(t => set.parsers.includes(t)) && !(e.is_active === false));

    ok('ada rule limitasi', entries.length > 0);
    ok('rule mencakup semua label berwarna', labels.every(l => entries.some(e => matchesLabel(e, l))));

    const names = new Set();
    for (const e of entries) {
        const out = PARSER_OUTPUT[set.outputKey];
        ok(`field parser ada: ${e.source}`, out && Object.prototype.hasOwnProperty.call(out, e.source));
        ok(`nama unik: "${e.name}"`, !names.has(normalizeLimitLabel(e.name)));
        names.add(normalizeLimitLabel(e.name));
        ok(`batas valid: ${e.name}`,
            Number(e.min_alarm_limit) < Number(e.max_alarm_limit) &&
            Number(e.min_alarm_limit) <= Number(e.min_warning_limit) &&
            Number(e.min_warning_limit) <= Number(e.max_warning_limit) &&
            Number(e.max_warning_limit) <= Number(e.max_alarm_limit));
    }

    // Simulasikan prioritas UI: entry pertama yang match harus milik parser ini
    for (const parserId of set.parsers) {
        for (const label of labels) {
            const first = limits.find(e => {
                if (e.is_active === false || e.is_active === 'false') return false;
                if (!e.target_parsers || e.target_parsers.length === 0) return false;
                return matchesParser(e, parserId) && matchesLabel(e, label);
            });
            ok(`warna "${label}" -> rule ${parserId}`, first && (first.target_parsers || []).some(t => set.parsers.includes(t)));
        }
    }
}

console.log(`\nSEMUA ${checks} PEMERIKSAAN LIMITASI LULUS`);
