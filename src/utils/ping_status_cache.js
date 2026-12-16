/**
 * Cache status ping lintas modul.
 *
 * Dipakai untuk membedakan:
 * - Offline    -> host/alat masih hidup (ping Normal) tetapi data tidak masuk
 * - Disconnect -> host tidak terjangkau sama sekali (ping gagal)
 *
 * Lapisan data (db/database.js) menandai source yang datanya basi. Untuk
 * menentukan Offline vs Disconnect tanpa melakukan ping di jalur yang sering
 * dipanggil (setiap refresh dashboard), hasil ping terakhir dibagikan lewat
 * cache ini oleh collector dan watchdog.
 */

const cache = new Map(); // ip -> { alive: boolean, time: number }
const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000;

function normalizeIp(ip) {
    return ip === undefined || ip === null ? '' : String(ip).trim();
}

/**
 * Simpan hasil ping terakhir untuk sebuah IP.
 * @param {string} ip
 * @param {boolean} alive
 */
function recordPingStatus(ip, alive) {
    const key = normalizeIp(ip);
    if (!key) return;
    cache.set(key, { alive: !!alive, time: Date.now() });
}

/**
 * Ambil hasil ping terakhir.
 * @param {string} ip
 * @param {number} [maxAgeMs] umur maksimum hasil yang masih dianggap valid
 * @returns {boolean|null} true=hidup, false=mati, null=tidak ada/basi
 */
function getPingStatus(ip, maxAgeMs = DEFAULT_MAX_AGE_MS) {
    const key = normalizeIp(ip);
    if (!key) return null;

    const entry = cache.get(key);
    if (!entry) return null;

    const maxAge = Number.isFinite(maxAgeMs) && maxAgeMs > 0 ? maxAgeMs : DEFAULT_MAX_AGE_MS;
    if (Date.now() - entry.time > maxAge) return null;

    return entry.alive;
}

/**
 * Status untuk source yang datanya basi:
 * Offline jika ping terakhir Normal, selain itu Disconnect.
 * @param {string} ip
 * @returns {'Offline'|'Disconnect'}
 */
function getStaleSourceStatus(ip) {
    return getPingStatus(ip) === true ? 'Offline' : 'Disconnect';
}

function clearPingStatusCache() {
    cache.clear();
}

module.exports = {
    recordPingStatus,
    getPingStatus,
    getStaleSourceStatus,
    clearPingStatusCache
};
