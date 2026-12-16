/**
 * Helper capture interface (tcpdump / tshark) untuk source streaming pasif
 * seperti ILS Mophien LLZ/GP dan DME Mophien T-DME.
 *
 * Tujuan:
 * - Menentukan interface mirror/SPAN secara OTOMATIS (tidak perlu setting "eth3" manual).
 * - Tetap menghormati network_interface yang diisi user (manual override).
 * - Menyediakan ekstraksi payload TCP dari paket hasil dump tcpdump, sehingga
 *   frame yang terpotong di batas segmen TCP tidak hilang.
 */

const os = require('os');
const { spawnSync } = require('child_process');

const ETHERTYPE_IPV4 = 0x0800;
const ETHERTYPE_IPV6 = 0x86dd;
const VLAN_TAGS = [0x8100, 0x88a8, 0x9100];

// NIC mirror biasanya kabel. Prioritaskan wired dan hindari adaptor wireless.
const WIRELESS_RE = /(wi-?fi|wlan|wireless|wlp\d|ath\d|802\.11)/i;
const WIRED_RE = /(ethernet|eth\d|enp\d|eno\d|ens\d|enx[0-9a-f]|realtek|intel|broadcom|i350|i2[0-9]{2}|8257)/i;

function pickPreferredInterface(names) {
    const list = (names || []).filter(Boolean);
    if (list.length === 0) return null;
    return list.find(n => WIRED_RE.test(n) && !WIRELESS_RE.test(n))
        || list.find(n => !WIRELESS_RE.test(n))
        || list[0];
}

function ipv4ToInt(ip) {
    if (typeof ip !== 'string') return null;
    const parts = ip.trim().split('.');
    if (parts.length !== 4) return null;
    let value = 0;
    for (const part of parts) {
        if (!/^\d+$/.test(part)) return null;
        const octet = parseInt(part, 10);
        if (octet < 0 || octet > 255) return null;
        value = ((value << 8) | octet) >>> 0;
    }
    return value;
}

function sameSubnet(ipA, ipB, netmask) {
    const a = ipv4ToInt(ipA);
    const b = ipv4ToInt(ipB);
    const mask = ipv4ToInt(netmask);
    if (a === null || b === null || mask === null) return false;
    return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}

/**
 * Daftar interface jaringan beserta alamat IPv4-nya.
 */
function listSystemInterfaces() {
    const result = [];
    let ifaces = {};
    try {
        ifaces = os.networkInterfaces() || {};
    } catch (e) {
        return result;
    }

    for (const name of Object.keys(ifaces)) {
        for (const iface of ifaces[name] || []) {
            if (iface.family !== 'IPv4' && iface.family !== 4) continue;
            result.push({
                name,
                address: iface.address,
                netmask: iface.netmask,
                internal: !!iface.internal,
                mac: iface.mac
            });
        }
    }
    return result;
}

/**
 * Interface yang satu subnet dengan IP perangkat (paling akurat untuk port mirror).
 */
function findInterfaceForIp(ipAddress) {
    if (!ipAddress || ipv4ToInt(ipAddress) === null) return null;

    const candidates = listSystemInterfaces()
        .filter(i => !i.internal && i.netmask)
        .filter(i => sameSubnet(i.address, ipAddress, i.netmask));

    if (candidates.length === 0) return null;

    // Utamakan yang netmask-nya paling spesifik (bukan /8 atau /0)
    candidates.sort((a, b) => (ipv4ToInt(b.netmask) >>> 0) - (ipv4ToInt(a.netmask) >>> 0));
    return candidates[0].name;
}

/**
 * Interface yang dipakai OS untuk mencapai IP tujuan (route lookup).
 */
function findDefaultRouteInterface(ipAddress) {
    const target = ipAddress && ipv4ToInt(ipAddress) !== null ? ipAddress : '8.8.8.8';

    try {
        if (process.platform === 'linux') {
            const res = spawnSync('ip', ['route', 'get', target], { encoding: 'utf8', timeout: 3000 });
            const match = String(res.stdout || '').match(/\bdev\s+(\S+)/);
            if (match) return match[1];
        } else if (process.platform === 'darwin') {
            const res = spawnSync('route', ['-n', 'get', target], { encoding: 'utf8', timeout: 3000 });
            const match = String(res.stdout || '').match(/interface:\s*(\S+)/);
            if (match) return match[1];
        } else if (process.platform === 'win32') {
            const res = spawnSync('powershell', [
                '-NoProfile',
                '-Command',
                `(Find-NetRoute -RemoteIPAddress '${target}' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty InterfaceAlias)`
            ], { encoding: 'utf8', timeout: 6000, windowsHide: true });
            const value = String(res.stdout || '').trim().split(/\r?\n/).pop();
            if (value) return value;
        }
    } catch (e) {
        // diabaikan, lanjut ke fallback
    }

    return null;
}

/**
 * Daftar interface yang bisa ditangkap oleh tool (tcpdump -D / tshark -D).
 * @returns {Array<{index: string, name: string, description: string, raw: string}>}
 */
function listCaptureInterfaces(toolPath, isTshark) {
    const tool = toolPath || (isTshark ? 'tshark' : 'tcpdump');
    const args = ['-D'];

    let res;
    try {
        res = spawnSync(tool, args, { encoding: 'utf8', timeout: 6000, windowsHide: true });
    } catch (e) {
        return [];
    }
    if (!res || res.error) return [];

    const output = String(res.stdout || '').trim();
    if (!output) return [];

    const parsed = [];
    for (const rawLine of output.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;

        if (isTshark) {
            const m = line.match(/^(\d+)\.\s+(.*)$/);
            if (!m) continue;
            const description = m[2].trim();
            const paren = description.match(/\((.*)\)\s*$/);
            parsed.push({
                index: m[1],
                name: paren ? paren[1].trim() : description,
                description,
                raw: line
            });
        } else {
            const m = line.match(/^(\d+)\.(\S+)/);
            if (!m) continue;
            parsed.push({ index: m[1], name: m[2], description: line, raw: line });
        }
    }

    return parsed;
}

function findCaptureEntry(list, wanted) {
    const needle = String(wanted || '').trim().toLowerCase();
    if (!needle) return null;

    // Cocokkan nama interface persis dulu (mis. eth0 / en0)
    let entry = list.find(e => e.name.toLowerCase() === needle);
    if (entry) return entry;

    // Lalu cocokkan sebagai bagian dari deskripsi (mis. "Ethernet 3")
    entry = list.find(e => e.description.toLowerCase().includes(needle));
    if (entry) return entry;

    // Terakhir, kebalikan: nama interface OS termuat di deskripsi
    entry = list.find(e => needle.includes(e.name.toLowerCase()));
    return entry || null;
}

/**
 * Windows: nama koneksi ("Ethernet 3") berbeda dengan deskripsi adapter
 * ("Intel(R) Ethernet Connection I219-V") yang dipakai tshark -D.
 */
function windowsAliasToDescription(alias) {
    if (process.platform !== 'win32' || !alias) return null;
    try {
        const res = spawnSync('powershell', [
            '-NoProfile',
            '-Command',
            `(Get-NetAdapter -Name '${String(alias).replace(/'/g, "''")}' -ErrorAction SilentlyContinue).InterfaceDescription`
        ], { encoding: 'utf8', timeout: 6000, windowsHide: true });
        const value = String(res.stdout || '').trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean)[0];
        return value || null;
    } catch (e) {
        return null;
    }
}

/**
 * Cari entry capture untuk nama OS, termasuk menerjemahkan nama koneksi
 * Windows ke deskripsi adapter.
 */
function findCaptureEntrySmart(list, wanted, isTshark) {
    const direct = findCaptureEntry(list, wanted);
    if (direct || !isTshark) return direct;

    const description = windowsAliasToDescription(wanted);
    if (description) return findCaptureEntry(list, description);

    return null;
}

/**
 * Menentukan interface capture final.
 *
 * @param {Object} opts
 * @param {string} [opts.requested]  Nilai network_interface dari konfigurasi source.
 * @param {string} [opts.ipAddress]  IP perangkat (untuk auto-detect subnet/route).
 * @param {string} [opts.toolPath]   Path binary tcpdump/tshark.
 * @param {boolean} [opts.isTshark]  true jika memakai tshark.
 * @returns {{iface: string, reason: string, available: string[]}}
 */
function resolveCaptureInterface({ requested, ipAddress, toolPath, isTshark } = {}) {
    const available = listCaptureInterfaces(toolPath, isTshark);
    const wanted = requested ? String(requested).trim() : '';
    const availableRaw = available.map(e => e.raw);

    // --- AUTO DETECT ---
    const autoResolve = () => {
        const subnetIface = findInterfaceForIp(ipAddress);
        const routeIface = subnetIface ? null : findDefaultRouteInterface(ipAddress);
        const targetIface = subnetIface || routeIface || null;

        // NIC mirror tanpa IP tidak muncul di os.networkInterfaces(); pilih kandidat
        // wired yang tersedia sebagai fallback terakhir.
        const localNames = listSystemInterfaces().filter(i => !i.internal).map(i => i.name);
        const fallbackIface = pickPreferredInterface(localNames);
        const osIface = targetIface || fallbackIface;
        const reasonBase = subnetIface ? 'subnet perangkat' : (routeIface ? 'default route' : 'interface aktif');

        if (isTshark) {
            if (osIface) {
                const entry = findCaptureEntrySmart(available, osIface, isTshark);
                if (entry) {
                    return {
                        iface: entry.index,
                        reason: `auto (${reasonBase}: ${osIface} -> index ${entry.index})`,
                        available: availableRaw
                    };
                }
            }

            const usable = available.filter(e => !/loopback|\\Device\\NPF_Loopback/i.test(e.raw));
            // Jika nama interface OS diketahui tetapi mapping gagal, jangan menebak
            // berdasarkan jenis kabel; ambil entry pertama yang bukan loopback.
            const preferredEntry = targetIface
                ? usable[0]
                : (usable.find(e => WIRED_RE.test(e.description) && !WIRELESS_RE.test(e.description))
                    || usable.find(e => !WIRELESS_RE.test(e.description))
                    || usable[0]);

            if (preferredEntry) {
                return {
                    iface: preferredEntry.index,
                    reason: `auto (fallback interface: ${preferredEntry.description})`,
                    available: availableRaw
                };
            }

            return { iface: '1', reason: 'auto (fallback index 1)', available: availableRaw };
        }

        if (osIface) {
            return {
                iface: osIface,
                reason: `auto (${reasonBase}: ${osIface})`,
                available: availableRaw
            };
        }

        return { iface: 'any', reason: 'auto (fallback "any")', available: availableRaw };
    };

    if (wanted) {
        // Angka = index interface pada tshark; pada tcpdump dipetakan ke nama.
        if (/^\d+$/.test(wanted)) {
            if (isTshark) {
                return { iface: wanted, reason: `manual override (index ${wanted})`, available: availableRaw };
            }
            const byIndex = available.find(e => e.index === wanted);
            if (byIndex) {
                return { iface: byIndex.name, reason: `manual override (index ${wanted} -> ${byIndex.name})`, available: availableRaw };
            }
        }

        const entry = findCaptureEntrySmart(available, wanted, isTshark);
        if (entry) {
            return {
                iface: isTshark ? entry.index : entry.name,
                reason: `manual override (${wanted} -> ${isTshark ? `index ${entry.index}` : entry.name})`,
                available: availableRaw
            };
        }

        // Manual override tidak ada di daftar interface -> hampir pasti salah
        // (mis. "eth3" padahal NIC-nya "en0"/"Ethernet 2"). Jangan biarkan capture
        // diam-diam kosong: beralih ke deteksi otomatis dan jelaskan alasannya.
        if (available.length > 0) {
            const auto = autoResolve();
            return {
                iface: auto.iface,
                reason: `manual override "${wanted}" tidak ditemukan; ${auto.reason}`,
                available: availableRaw
            };
        }

        // Daftar interface tidak terbaca (mis. butuh root): hormati setting manual.
        return {
            iface: wanted,
            reason: 'manual override (daftar interface tidak terbaca)',
            available: availableRaw
        };
    }

    return autoResolve();
}

/**
 * Ambil payload TCP dari frame Ethernet/VLAN/IPv4/IPv6 (termasuk SLL "-i any").
 * Mengembalikan null jika bukan TCP atau header tidak bisa dibaca.
 */
function extractTcpPayload(packet) {
    if (!Buffer.isBuffer(packet) || packet.length < 22) return null;

    let offset = 0;
    let etherType = 0;

    const ethProto = packet.length >= 14 ? packet.readUInt16BE(12) : -1;
    const sllProto = packet.length >= 16 ? packet.readUInt16BE(14) : -1;
    const looksLikeEthernet = ethProto === ETHERTYPE_IPV4 || ethProto === ETHERTYPE_IPV6 || VLAN_TAGS.includes(ethProto);
    const looksLikeSll = !looksLikeEthernet && (sllProto === ETHERTYPE_IPV4 || sllProto === ETHERTYPE_IPV6);

    if (looksLikeSll) {
        offset = 16;
        etherType = sllProto;
    } else {
        offset = 12;
        etherType = packet.readUInt16BE(offset);
        offset += 2;

        while (VLAN_TAGS.includes(etherType)) {
            if (packet.length < offset + 4) return null;
            etherType = packet.readUInt16BE(offset + 2);
            offset += 4;
        }
    }

    if (etherType === ETHERTYPE_IPV4) {
        if (packet.length < offset + 20) return null;
        const version = packet[offset] >> 4;
        if (version !== 4) return null;
        const ihl = (packet[offset] & 0x0f) * 4;
        if (ihl < 20) return null;
        if (packet[offset + 9] !== 6) return null; // bukan TCP

        const fragField = packet.readUInt16BE(offset + 6);
        if ((fragField & 0x1fff) !== 0) return null; // fragment lanjutan, tidak bisa dirakit

        const totalLen = packet.readUInt16BE(offset + 2);
        const ipEnd = totalLen > 0 ? Math.min(packet.length, offset + totalLen) : packet.length;
        return sliceTcpPayload(packet, offset + ihl, ipEnd);
    }

    if (etherType === ETHERTYPE_IPV6) {
        if (packet.length < offset + 40) return null;
        if ((packet[offset] >> 4) !== 6) return null;

        const payloadLen = packet.readUInt16BE(offset + 4);
        let nextHeader = packet[offset + 6];
        let layer4 = offset + 40;
        const ipEnd = Math.min(packet.length, offset + 40 + payloadLen);

        let guard = 0;
        while (nextHeader !== 6 && guard++ < 8) {
            // Hop-by-hop (0), Routing (43), Destination Options (60), AH (51)
            if (![0, 43, 60, 51].includes(nextHeader)) return null;
            if (layer4 + 8 > ipEnd) return null;
            const extLen = nextHeader === 51
                ? (packet[layer4 + 1] + 2) * 4
                : (packet[layer4 + 1] + 1) * 8;
            nextHeader = packet[layer4];
            layer4 += extLen;
        }
        if (nextHeader !== 6) return null;
        return sliceTcpPayload(packet, layer4, ipEnd);
    }

    return null;
}

function sliceTcpPayload(packet, tcpOffset, ipEnd) {
    if (tcpOffset + 20 > ipEnd) return null;
    const dataOffset = (packet[tcpOffset + 12] >> 4) * 4;
    if (dataOffset < 20) return null;

    const payloadStart = tcpOffset + dataOffset;
    if (payloadStart >= ipEnd) return null; // murni ACK / tanpa payload

    return packet.subarray(payloadStart, ipEnd);
}

/**
 * Parser streaming untuk output `tcpdump -xx`.
 * Menjaga baris yang terpotong antar chunk dan merakit hex per paket,
 * sehingga tidak ada paket yang hilang/rusak di batas buffer stdout.
 */
class TcpdumpHexStream {
    constructor() {
        this.pendingLine = '';
        this.hexBuf = '';
    }

    /**
     * @param {string} text potongan stdout tcpdump
     * @returns {Buffer[]} daftar paket utuh (frame Ethernet/IP)
     */
    push(text) {
        const packets = [];
        if (!text) return packets;

        const lines = (this.pendingLine + text).split('\n');
        this.pendingLine = lines.pop();

        for (const line of lines) {
            if (/^\s+0x[0-9a-fA-F]+:/.test(line)) {
                this.hexBuf += line.replace(/^\s+0x[0-9a-fA-F]+:\s+/, '').replace(/\s+/g, '');
                continue;
            }
            if (!line.trim()) continue;

            // Baris non-hex menandakan paket sebelumnya sudah lengkap
            const hex = this.hexBuf;
            this.hexBuf = '';
            if (!hex || hex.length < 40 || hex.length % 2 !== 0) continue;

            try {
                packets.push(Buffer.from(hex, 'hex'));
            } catch (e) {
                // hex tidak valid, abaikan paket ini
            }
        }

        return packets;
    }
}

module.exports = {
    listSystemInterfaces,
    findInterfaceForIp,
    findDefaultRouteInterface,
    listCaptureInterfaces,
    resolveCaptureInterface,
    extractTcpPayload,
    TcpdumpHexStream
};
