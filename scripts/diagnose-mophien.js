#!/usr/bin/env bun
/**
 * Diagnosa capture pasif ILS Mophien LLZ / GP / DME Mophien T-DME.
 *
 * Script ini menjawab pertanyaan: "ping aman, tapi datanya masuk atau tidak?"
 * - Menampilkan interface yang ada + interface yang dipilih otomatis.
 * - Menjalankan tcpdump/tshark dengan filter yang sama seperti service.
 * - Mengumpankan payload TCP ke parser asli (file yang sama dengan produksi).
 * - Melaporkan: paket, byte, frame valid (CRC OK), frame CRC gagal, contoh nilai.
 * - Menampilkan statistik "packets dropped by kernel" dari tcpdump.
 *
 * Contoh:
 *   bun scripts/diagnose-mophien.js
 *   bun scripts/diagnose-mophien.js --seconds 30
 *   bun scripts/diagnose-mophien.js --ip 10.62.3.20 --port 38317 --parser ils_mophien_llz
 *   bun scripts/diagnose-mophien.js --iface eth3 --seconds 20
 *   bun scripts/diagnose-mophien.js --tool "C:\\Program Files\\Wireshark\\tshark.exe"
 *
 * Exit code 0 jika semua source menerima frame valid, 1 jika ada yang tidak.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const {
    listSystemInterfaces,
    listCaptureInterfaces,
    resolveCaptureInterface,
    extractTcpPayload,
    TcpdumpHexStream
} = require('../src/network/capture-interface');

const ROOT = path.resolve(__dirname, '..');
const AUTH_CONFIG_PATH = path.join(ROOT, 'db', 'equipment_otentication_config.json');
const MOPHIEN_PARSERS = ['ils_mophien_llz', 'ils_mophien_gp', 'dme_mophien_tdme'];

function parseArgs(argv) {
    const args = { seconds: 20, verbose: false };
    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];
        const next = () => argv[++i];
        switch (token) {
            case '--ip': args.ip = next(); break;
            case '--port': args.port = parseInt(next(), 10); break;
            case '--parser': args.parser = next(); break;
            case '--iface': args.iface = next(); break;
            case '--tool': args.tool = next(); break;
            case '--seconds': args.seconds = Math.max(3, parseInt(next(), 10) || 20); break;
            case '--verbose': args.verbose = true; break;
            case '--help':
            case '-h': args.help = true; break;
            default:
                if (token.startsWith('-')) {
                    console.warn(`Argumen tidak dikenal: ${token}`);
                }
        }
    }
    return args;
}

function printHelp() {
    console.log(`Diagnosa capture ILS Mophien / DME Mophien

Pemakaian:
  bun scripts/diagnose-mophien.js [opsi]

Opsi:
  --ip <ip>          IP perangkat (default: dibaca dari db/equipment_otentication_config.json)
  --port <port>      Port TCP streaming (default: 38317)
  --parser <id>      ils_mophien_llz | ils_mophien_gp | dme_mophien_tdme
  --iface <nama>     Paksa interface capture (mis. eth3, en0, "Ethernet 3", 5)
  --tool <path>      Path tcpdump/tshark (default: auto)
  --seconds <n>      Lama capture per source (default 20)
  --verbose          Tampilkan hex payload tiap paket
  -h, --help         Bantuan ini
`);
}

function loadMophienSources() {
    try {
        const raw = fs.readFileSync(AUTH_CONFIG_PATH, 'utf8');
        const list = JSON.parse(raw);
        return (Array.isArray(list) ? list : [])
            .filter(s => MOPHIEN_PARSERS.includes(String(s.parsing_id || '')))
            .map(s => ({
                name: s.name || s.parsing_id,
                parserId: s.parsing_id,
                ip: s.ip_address,
                port: parseInt(s.tcp_port, 10) || 38317,
                iface: s.network_interface || ''
            }));
    } catch (e) {
        return [];
    }
}

function findTool(preferred) {
    const isWin = process.platform === 'win32';
    if (preferred) return { toolPath: preferred, isTshark: /tshark/i.test(preferred) };

    const candidates = isWin
        ? [
            'C:\\Program Files\\Wireshark\\tshark.exe',
            'C:\\Program Files (x86)\\Wireshark\\tshark.exe',
            'tshark.exe',
            'tshark'
        ]
        : [
            '/usr/sbin/tcpdump',
            '/usr/bin/tcpdump',
            'tcpdump'
        ];

    for (const candidate of candidates) {
        if (candidate.includes(path.sep) || candidate.includes('/') || candidate.includes('\\')) {
            if (fs.existsSync(candidate)) return { toolPath: candidate, isTshark: /tshark/i.test(candidate) };
        } else {
            const probe = spawnSync(isWin ? 'where' : 'which', [candidate], { encoding: 'utf8', timeout: 3000, windowsHide: true });
            if (probe.status === 0 && String(probe.stdout || '').trim()) {
                return { toolPath: candidate, isTshark: /tshark/i.test(candidate) };
            }
        }
    }

    return { toolPath: null, isTshark: false };
}

function summarizeDecoded(parser) {
    const out = parser && typeof parser._buildOutput === 'function' ? parser._buildOutput() : null;
    if (!out || !out.success) return null;
    const d = out.data || {};
    const pick = (obj, keys) => keys.reduce((acc, k) => {
        if (obj[k] !== undefined && obj[k] !== null) acc[k] = obj[k];
        return acc;
    }, {});

    const summary = {
        station_ident: d.station_ident,
        frequency: d.frequency,
        active_tx: d.active_tx,
        last_sync: d.last_sync
    };

    for (const key of ['cl_ddm', 'cl_sdm', 'cl_rf_level', 'ds_ddm', 'ds_sdm', 'clr_ddm', 'clr_sdm']) {
        if (d[key] !== undefined && d[key] !== null) summary[key] = d[key];
    }
    for (const key of ['time_delay', 'reply_efficiency', 'tx_rate', 'pulse_spacing', 'peak_power', 'vswr']) {
        if (d[key] !== undefined && d[key] !== null) summary[key] = d[key];
    }

    if (d.cl_channel?.mon1) summary.mon1 = pick(d.cl_channel.mon1, ['ddm', 'sdm', 'rf_level']);
    if (d.cl_channel?.mon2) summary.mon2 = pick(d.cl_channel.mon2, ['ddm', 'sdm', 'rf_level']);
    if (d.power_params?.mon1) summary.power_mon1 = pick(d.power_params.mon1, ['peak_power', 'vswr', 'effective_radiated']);
    if (d.system_params?.mon1) summary.system_mon1 = pick(d.system_params.mon1, ['time_delay', 'reply_eff', 'tx_rate']);

    return summary;
}

function runCapture({ parserId, ip, port, iface, toolPath, isTshark, seconds, verbose }) {
    const ParserModule = require(path.join(ROOT, 'src', 'parsers', parserId));
    const parser = new ParserModule({});

    const resolved = resolveCaptureInterface({
        requested: iface || '',
        ipAddress: ip,
        toolPath,
        isTshark
    });
    const captureFilter = ip ? `tcp port ${port} and host ${ip}` : `tcp port ${port}`;

    const args = isTshark
        ? ['-i', String(resolved.iface), '-f', captureFilter, '-T', 'fields', '-e', 'ip.src', '-e', 'tcp.payload', '-l']
        : ['-i', String(resolved.iface), '-nn', '-s', '0', '-U', '-xx', captureFilter];

    console.log(`\n=== ${parserId} | ${ip}:${port} ===`);
    console.log(`Interface     : ${resolved.iface} (${resolved.reason})`);
    if (resolved.available.length > 0) {
        console.log(`Tersedia      : ${resolved.available.map(l => l.replace(/\s+/g, ' ')).join(' | ')}`);
    }
    console.log(`Filter        : ${captureFilter}`);
    console.log(`Perintah      : ${toolPath} ${args.join(' ')}`);
    if (process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() !== 0) {
        console.log('Catatan       : tcpdump di Linux umumnya butuh root atau CAP_NET_RAW.');
    }

    return new Promise((resolve) => {
        const before = typeof parser.getDiagnostics === 'function' ? parser.getDiagnostics() : { frames: 0, crcFail: 0 };
        const stats = { packets: 0, packetBytes: 0, payloadPackets: 0, payloadBytes: 0, extractFail: 0 };
        let lastStderr = '';
        let pendingLine = '';
        const tcpdumpStream = isTshark ? null : new TcpdumpHexStream();
        let sampleHex = [];
        let finished = false;

        const proc = spawn(toolPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

        const feed = (buf) => {
            if (!buf || buf.length === 0) return;
            stats.payloadPackets++;
            stats.payloadBytes += buf.length;
            if (verbose && sampleHex.length < 3) sampleHex.push(buf.subarray(0, 32).toString('hex'));
            parser.parse(buf);
        };

        proc.stdout.on('data', (data) => {
            const text = data.toString();

            if (isTshark) {
                const lines = (pendingLine + text).split('\n');
                pendingLine = lines.pop();

                for (const line of lines) {
                    const parts = line.trim().split('\t');
                    if (!parts.length) continue;
                    if (parts.length >= 2 && ip && parts[0].trim() && parts[0].trim() !== ip) continue;
                    const hexField = (parts.length >= 2 ? parts[1] : parts[0]).trim();
                    for (const piece of hexField.split(',')) {
                        const hex = piece.replace(/[:\s]/g, '');
                        if (hex.length >= 2 && hex.length % 2 === 0) {
                            stats.packets++;
                            stats.packetBytes += hex.length / 2;
                            feed(Buffer.from(hex, 'hex'));
                        }
                    }
                }
                return;
            }

            for (const pkt of tcpdumpStream.push(text)) {
                stats.packets++;
                stats.packetBytes += pkt.length;

                let payload = extractTcpPayload(pkt);
                if (!payload) {
                    stats.extractFail++;
                    payload = pkt;
                }
                feed(payload);
            }
        });

        proc.stderr.on('data', (data) => {
            const msg = data.toString().trim();
            if (!msg) return;
            lastStderr = msg;
            if (/Capturing on|listening on/i.test(msg)) {
                console.log(`[capture] ${msg}`);
            } else if (!/verbose output suppressed|packets captured|packets received by filter|packets dropped by kernel/i.test(msg)) {
                console.warn(`[capture stderr] ${msg}`);
            }
        });

        proc.on('error', (err) => {
            console.error(`Gagal menjalankan capture tool: ${err.message}`);
            finish(1);
        });

        const progress = setInterval(() => {
            const diag = typeof parser.getDiagnostics === 'function' ? parser.getDiagnostics() : {};
            console.log(`[progress] paket=${stats.packets} byte=${stats.packetBytes} payload=${stats.payloadPackets} frameOK=${(diag.frames || 0) - (before.frames || 0)} crcFail=${(diag.crcFail || 0) - (before.crcFail || 0)}`);
        }, 5000);
        if (typeof progress.unref === 'function') progress.unref();

        const timeout = setTimeout(() => {
            try { proc.kill('SIGINT'); } catch (e) { }
            setTimeout(() => finish(0), 1500);
        }, seconds * 1000);

        function finish(forceExit) {
            if (finished) return;
            finished = true;
            clearInterval(progress);
            clearTimeout(timeout);

            const diag = typeof parser.getDiagnostics === 'function' ? parser.getDiagnostics() : {};
            const frames = (diag.frames || 0) - (before.frames || 0);
            const crcFail = (diag.crcFail || 0) - (before.crcFail || 0);

            const capturedMatch = lastStderr.match(/(\d+)\s+packets captured/i);
            const droppedMatch = lastStderr.match(/(\d+)\s+packets dropped by kernel/i);

            console.log('\n--- Hasil ---');
            console.log(`Paket tertangkap       : ${stats.packets} (${stats.packetBytes} byte)`);
            console.log(`Paket ber-payload TCP  : ${stats.payloadPackets} (${stats.payloadBytes} byte)`);
            console.log(`Frame valid (CRC OK)   : ${frames}`);
            console.log(`Frame CRC gagal        : ${crcFail}`);
            if (stats.extractFail > 0) {
                console.log(`Header tak terbaca     : ${stats.extractFail} paket (dikirim utuh ke parser)`);
            }
            if (capturedMatch || droppedMatch) {
                console.log(`Statistik tcpdump      : captured=${capturedMatch ? capturedMatch[1] : '?'} dropped=${droppedMatch ? droppedMatch[1] : '0'}`);
            }
            if (verbose && sampleHex.length) {
                console.log(`Contoh payload (hex)   : ${sampleHex.join(' ')}`);
            }

            const summary = summarizeDecoded(parser);
            if (summary) {
                console.log('Data hasil parser:');
                console.log(JSON.stringify(summary, null, 2));
            }

            let verdict = 'OK';
            if (frames > 0) {
                verdict = 'DATA MASUK — parser menerima frame valid.';
            } else if (stats.payloadPackets === 0) {
                verdict = 'TIDAK ADA PAKET — cek kabel port mirror/SPAN, interface, filter IP/port, atau izin capture.';
            } else {
                verdict = 'PAKET ADA TAPI FRAME TIDAK VALID — cek filter (host/port), versi firmware/protokol, atau frame terpotong.';
            }
            console.log(`\nKESIMPULAN: ${verdict}`);

            if (forceExit) process.exit(frames > 0 ? 0 : 1);
            resolve({ frames, crcFail, ...stats });
        }

        proc.on('close', () => finish(0));
    });
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        printHelp();
        return;
    }

    console.log('Platform        :', `${process.platform} ${process.arch}`);
    console.log('Runtime         :', typeof Bun !== 'undefined' ? `bun ${Bun.version}` : `node ${process.version}`);
    console.log('Hostname        :', os.hostname());
    console.log('Interface lokal :');
    for (const iface of listSystemInterfaces()) {
        console.log(`  - ${iface.name.padEnd(18)} ${iface.address}/${iface.netmask}${iface.internal ? ' (internal)' : ''}`);
    }

    const { toolPath, isTshark } = findTool(args.tool);
    if (!toolPath) {
        console.error('\nTidak menemukan tcpdump/tshark. Install Wireshark (tshark) atau tcpdump, lalu jalankan ulang.');
        process.exit(1);
    }
    console.log(`Capture tool    : ${toolPath}${isTshark ? ' (tshark)' : ' (tcpdump)'}`);

    const captureList = listCaptureInterfaces(toolPath, isTshark);
    if (captureList.length > 0) {
        console.log('Daftar capture  :');
        for (const entry of captureList) console.log(`  ${entry.raw.replace(/\s+/g, ' ')}`);
    }

    let sources;
    if (args.ip) {
        sources = [{
            name: args.ip,
            parserId: args.parser || 'ils_mophien_llz',
            ip: args.ip,
            port: args.port || 38317,
            iface: args.iface || ''
        }];
    } else {
        sources = loadMophienSources();
        if (sources.length === 0) {
            console.error('\nTidak ada source ILS Mophien/DME Mophien di konfigurasi. Gunakan --ip/--port/--parser.');
            printHelp();
            process.exit(1);
        }
        if (args.iface) sources.forEach(s => { s.iface = args.iface; });
    }

    let allOk = true;
    for (const source of sources) {
        const result = await runCapture({
            parserId: source.parserId,
            ip: source.ip,
            port: source.port,
            iface: source.iface,
            toolPath,
            isTshark,
            seconds: args.seconds,
            verbose: args.verbose
        });
        if (!result || result.frames === 0) allOk = false;
    }

    process.exit(allOk ? 0 : 1);
}

main().catch(err => {
    console.error('Fatal:', err);
    process.exit(1);
});
