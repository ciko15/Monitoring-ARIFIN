'use strict';

/**
 * Normalisasi konfigurasi Data Source ADS-B.
 *
 * Permasalahan produksi: source ADS-B (mis. ADSB Surabaya/WARR) kadang
 * tersimpan dengan parsing_id/connection_type = asterix_radar sehingga
 * paket CAT021 diparse sebagai CAT048 dan koordinat target hilang/salah.
 *
 * Helper ini dipakai oleh:
 * - NetworkListener saat initialize/startListener (auto-correct + persist)
 * - scripts/fix-adsb-sources.js (migrasi manual seluruh source)
 */

const ADSB_NAME_RE = /(^|[^a-z0-9])ads[-\s_]?b([^a-z0-9]|$)/i;

function isAdsbSource(source) {
    if (!source || typeof source !== 'object') return false;
    const sup = String(source.sup_category || source.supCategory || source.equipment_sup_category || '').trim().toLowerCase();
    if (sup === 'adsb') return true;
    if (String(source.parsing_id || '').trim() === 'asterix_adsb') return true;
    if (String(source.connection_type || '').trim() === 'asterix_adsb') return true;

    const text = [
        source.name,
        source.location,
        source.station,
        source.equipment_name,
        source.description
    ].filter(Boolean).join(' ');
    return ADSB_NAME_RE.test(text);
}

/**
 * Kembalikan salinan source dengan parsing_id/connection_type yang benar.
 * - Tidak mengubah source jika bukan ADS-B.
 * - Semua source ADS-B wajib memakai parser asterix_adsb.
 */
function normalizeAdsbSourceConfig(source) {
    if (!isAdsbSource(source)) {
        return { changed: false, updates: {}, source };
    }

    const currentParsingId = String(source.parsing_id || '').trim();
    const currentConnectionType = String(source.connection_type || '').trim();
    const updates = {};
    if (currentParsingId !== 'asterix_adsb') {
        updates.parsing_id = 'asterix_adsb';
    }
    if (currentConnectionType !== 'asterix_adsb') {
        updates.connection_type = 'asterix_adsb';
    }
    if (source.protocol && String(source.protocol).toLowerCase() !== 'udp') {
        // ASTERIX selalu UDP multicast; jangan biarkan protocol lama (mis. snmp)
        // membuat listener salah jalur.
        updates.protocol = 'udp';
    }

    const changed = Object.keys(updates).length > 0;
    return { changed, updates, source: changed ? { ...source, ...updates } : source };
}

function describeFix(source, result) {
    const label = source && (source.name || source.id) ? `${source.name || source.id} (id=${source.id})` : 'source';
    if (!result.changed) return `${label}: tidak ada perubahan`;
    const pairs = Object.entries(result.updates).map(([k, v]) => `${k}: ${source[k] || '(' + 'kosong' + ')'} -> ${v}`);
    return `${label}: ${pairs.join(', ')}`;
}

module.exports = {
    isAdsbSource,
    normalizeAdsbSourceConfig,
    describeFix,
};
