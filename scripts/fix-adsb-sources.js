#!/usr/bin/env node
/**
 * Migrasi Data Source ADS-B ke parser asterix_adsb.
 *
 * Pemakaian:
 *   node scripts/fix-adsb-sources.js            # terapkan perubahan
 *   node scripts/fix-adsb-sources.js --dry-run  # tampilkan rencana perubahan
 *   node scripts/fix-adsb-sources.js --file db/equipment_otentication_config.json
 *
 * Script mencari source ber-kategori/nama ADS-B yang masih memakai
 * parsing_id/connection_type asterix_radar (atau selain asterix_adsb),
 * lalu memperbaikinya menjadi asterix_adsb.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeAdsbSourceConfig, describeFix } = require('../src/utils/adsb_source_fix');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const fileArgIdx = args.indexOf('--file');
const authPath = fileArgIdx >= 0 && args[fileArgIdx + 1]
    ? path.resolve(process.cwd(), args[fileArgIdx + 1])
    : path.resolve(process.cwd(), 'db', 'equipment_otentication_config.json');

// Enrich sup_category dari equipment_config agar deteksi source yang tidak
// menyimpan sup_category tetap akurat.
function loadEquipmentSupMap() {
    const map = new Map();
    try {
        const eqPath = path.resolve(process.cwd(), 'db', 'equipment_config.json');
        const list = JSON.parse(fs.readFileSync(eqPath, 'utf8'));
        for (const eq of Array.isArray(list) ? list : []) {
            if (eq && eq.id !== undefined) {
                map.set(String(eq.id), {
                    sup_category: eq.sup_category || '',
                    name: eq.name || '',
                });
            }
        }
    } catch (_) { }
    return map;
}

function main() {
    if (!fs.existsSync(authPath)) {
        console.error(`[fix-adsb-sources] File tidak ditemukan: ${authPath}`);
        process.exit(1);
    }
    const sources = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    if (!Array.isArray(sources)) {
        console.error('[fix-adsb-sources] Format config harus array.');
        process.exit(1);
    }

    const eqMap = loadEquipmentSupMap();
    let changedCount = 0;
    const fixed = sources.map(src => {
        const parent = eqMap.get(String(src.equipt_id));
        const enriched = {
            ...src,
            equipment_sup_category: src.sup_category || (parent && parent.sup_category) || '',
            equipment_name: src.equipment_name || (parent && parent.name) || '',
        };
        const res = normalizeAdsbSourceConfig(enriched);
        console.log((res.changed ? '[FIX] ' : '[OK ] ') + describeFix(src, res));
        if (res.changed) {
            changedCount++;
            const next = { ...src, ...res.updates };
            // jangan bawa field bantu ke file config
            return next;
        }
        return src;
    });

    console.log(`\n[fix-adsb-sources] Total source: ${sources.length}, perlu diperbaiki: ${changedCount}`);
    if (!dryRun && changedCount > 0) {
        fs.writeFileSync(authPath, JSON.stringify(fixed, null, 2));
        console.log(`[fix-adsb-sources] Perubahan ditulis ke ${path.relative(process.cwd(), authPath)}`);
        console.log('[fix-adsb-sources] Restart aplikasi cabang agar NetworkListener memakai parser baru.');
    } else if (dryRun) {
        console.log('[fix-adsb-sources] Mode --dry-run: file tidak diubah.');
    }
}

if (require.main === module) main();

module.exports = { main };
