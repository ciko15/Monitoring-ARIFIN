/**
 * test_ils_thales421_offline.js
 *
 * Uji offline parser ILS Thales 421 (LLZ & GP) tanpa koneksi ke perangkat.
 * Memakai frame hex riil dari Dokumentasi/DOKUMENTASI_REVERSE_ENGINEERING_THALES_LLZ.md
 * serta frame sintetis untuk subtype Standby / Power Supply.
 *
 * Jalankan: node test_ils_thales421_offline.js
 */
const assert = require('assert');
const LlzParser = require('./src/parsers/ils_llz_thales421.js');
const GpParser = require('./src/parsers/ils_gp_thales421.js');

const HEX_LLZ_MON1 = '118d400c0000008bab6e48000000009a99c442faed6b3a9a99214200000041cdccc442c3642abb000022420000ca42aeb6823e33331f4200006666c54299bb963bcdcc2042401f01dd0000000000009a993940a426';
const HEX_LLZ_MON2 = '118d400c1000008bab6e4800000000cdccc44217b7d1380000224200000041cdccc442c3642abb000022426666ca4238f8823e6666204200003333c5420ad7a33bcdcc2042411f01dd000000000000cdcc0c4032c6';

let passed = 0;
function ok(name, cond, extra = '') {
    assert.ok(cond, name);
    passed++;
    console.log(`  [PASS] ${name} ${extra}`);
}

function frame({ size, subtype, byte4, flag = 0x40, floats = {}, u16s = {} }) {
    const buf = Buffer.alloc(size, 0);
    buf[0] = 0x11; buf[1] = 0x8D; buf[2] = flag; buf[3] = subtype; buf[4] = byte4;
    for (const [off, val] of Object.entries(floats)) buf.writeFloatLE(val, +off);
    for (const [off, val] of Object.entries(u16s)) buf.writeUInt16LE(val, +off);
    return buf;
}

// Frame pengukuran LLZ dengan layout terverifikasi (offset 15-79, sama seperti 0x0C).
// Nilai default = jendela Standby (CRS Width DDM ≈ 15.3%).
function llzMeasurementFrame({ subtype, byte4, size = 85, floats = {} }) {
    return frame({
        size, subtype, byte4,
        floats: {
            15: 99.1, 19: -0.002, 23: 40.5, 27: 8.0,
            31: 99.4, 35: 0.153, 39: 40.7,
            43: 99.1, 47: 0.252, 51: 39.8,
            57: 98.7, 61: 0.0046, 65: 40.2, 79: 2.9,
            ...floats
        }
    });
}

console.log('\n=== LLZ: Executive MON1/MON2 (subtype 0x0C) ===');
{
    const parser = new LlzParser();
    let res = parser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
    ok('parse MON1 sukses', res.success === true);
    ok('exec_mon1_rf = 98.3', res.data.exec_mon1_rf === 98.3);
    ok('exec_mon1_ddm = 0.09', res.data.exec_mon1_ddm === 0.09);
    ok('exec_mon1_sdm = 40.4', res.data.exec_mon1_sdm === 40.4);
    ok('exec_mon1_ident = 8', res.data.exec_mon1_ident === 8);
    ok('exec_mon1_width_ddm = -0.26', res.data.exec_mon1_width_ddm === -0.26);
    ok('exec_mon1_freq_dev = 2.9', res.data.exec_mon1_freq_dev === 2.9);
    ok('exec fresh', res.data.exec_mon1_stale === false && !!res.data.exec_mon1_updated_at);
    ok('standby belum ada -> stale', res.data.stby_mon1_stale === true && res.data.stby_available === false);

    res = parser.parse(Buffer.from(HEX_LLZ_MON2, 'hex'));
    ok('parse MON2 sukses', res.success === true);
    ok('exec_mon2_rf = 98.4', res.data.exec_mon2_rf === 98.4);
    ok('exec_mon2_freq_dev = 2.2', res.data.exec_mon2_freq_dev === 2.2);
}

console.log('\n=== LLZ: mode ACTIVE meminta Standby (subtype 0x0E) ===');
{
    const parser = new LlzParser();
    parser._lastDataTime = Date.now() - 5000; // paksa idle > PASSIVE_TIMEOUT
    const reqs = parser.getPollRequests();
    const labels = reqs.map(r => r.label);
    console.log('  request:', labels.join(', '));
    ok('request Standby MON1 dikirim', labels.includes('LLZ_STBY_MON1'));
    ok('request Standby MON2 dikirim', labels.includes('LLZ_STBY_MON2'));
    ok('payload STBY MON1 = 12 01 0E 00',
        reqs.find(r => r.label === 'LLZ_STBY_MON1').bytes.includes(Buffer.from([0x12, 0x01, 0x0E, 0x00])));

    const res = parser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
    ok('mode kembali PASSIVE setelah data masuk', res.data._mode === 'PASSIVE');
    ok('polling berhenti saat PASSIVE', parser.getPollRequests().length === 0);

    parser.reset();
    ok('reset() mengembalikan mode PASSIVE', parser.getMode() === 'PASSIVE');
}

console.log('\n=== LLZ: Standby Measurement (0x0E / 0x01, layout benar) ===');
{
    const parser = new LlzParser();
    let res = parser.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x00 }));
    ok('standby 0x0E MON1 ter-decode', res.success === true);
    ok('stby_mon1_rf = 99.1', res.data.stby_mon1_rf === 99.1);
    ok('stby_mon1_width_ddm = 15.3', res.data.stby_mon1_width_ddm === 15.3);
    ok('stby_mon1_clr_sdm = 39.8', res.data.stby_mon1_clr_sdm === 39.8);
    ok('stby fresh', res.data.stby_mon1_stale === false && res.data.stby_available === true);
    ok('param legacy CRS_RF terisi', res.data.CRS_RF === 99.1);

    // Paket MON 2 (byte4 0x10) tidak boleh lagi kosong
    res = parser.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x10 }));
    ok('standby 0x0E MON2 dikenali', res.data.stby_mon2_width_ddm === 15.3);
    ok('stby_mon2_rf terisi', res.data.stby_mon2_rf === 99.1);
    ok('stby_mon2_clr_sdm terisi', res.data.stby_mon2_clr_sdm === 39.8);
    ok('stby_mon2 tidak stale', res.data.stby_mon2_stale === false);

    // Stream Subtype 0x01 (MON 1) juga membawa jendela Standby
    const p2 = new LlzParser();
    res = p2.parse(llzMeasurementFrame({ subtype: 0x01, byte4: 0x40 }));
    ok('standby 0x01 ter-decode', res.data.stby_mon1_rf === 99.1 && res.data.stby_mon1_width_ddm === 15.3);
    ok('0x01 standby tidak mengisi Executive', res.data.exec_mon1_rf === undefined);

    // Executive pada 0x01 (Width DDM ≈ -0.26%) hanya jadi fallback, tidak menimpa Standby
    res = p2.parse(llzMeasurementFrame({
        subtype: 0x01, byte4: 0x40,
        floats: { 15: 98.3, 35: -0.0026, 47: 0.2553 }
    }));
    ok('0x01 executive tidak menimpa Standby', res.data.stby_mon1_width_ddm === 15.3);
    ok('0x01 executive mengisi Executive', res.data.exec_mon1_rf === 98.3);

    // Paket 0x0C resmi tetap paling otoritatif
    res = p2.parse(frame({
        size: 85, subtype: 0x0C, byte4: 0x00,
        floats: { 15: 97.9, 19: 0.0009, 23: 40.4, 27: 8, 31: 98.4, 35: -0.0026, 39: 40.5,
                  43: 101.0, 47: 0.2553, 51: 39.8, 57: 98.7, 61: 0.0046, 65: 40.2, 79: 2.9 }
    }));
    ok('0x0C menimpa nilai Executive legacy', res.data.exec_mon1_rf === 97.9);
    ok('exec 0x0C bukan halaman Standby', res.data.stby_mon1_width_ddm === 15.3);

    // Layout legacy 92 byte (offset 52+) tetap dikenali
    const legacy = frame({
        size: 92, subtype: 0x01, byte4: 0x40,
        floats: { 14: 8, 26: 98.8, 30: 0.004, 34: 40.2, 46: 2.9,
                  52: 99.1, 56: -0.002, 60: 40.5,
                  66: 99.4, 70: 0.153, 74: 40.7,
                  78: 99.1, 82: 0.252, 86: 37.0 }
    });
    res = new LlzParser().parse(legacy);
    ok('layout legacy 52 ter-decode', res.data.stby_mon1_rf === 99.1);
    ok('layout legacy Width DDM = 15.3', res.data.stby_mon1_width_ddm === 15.3);
    ok('layout legacy CLR SDM = 37', res.data.stby_mon1_clr_sdm === 37);

    // Hanya MON 1 yang mengalir -> MON 2 dilengkapi dari MON 1
    const p3 = new LlzParser();
    res = p3.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x00 }));
    ok('MON2 dilengkapi dari MON1', res.data.stby_mon2_rf === 99.1);
    ok('MON2 width DDM dilengkapi', res.data.stby_mon2_width_ddm === 15.3);
    ok('MON2 clr DDM dilengkapi', res.data.stby_mon2_clr_ddm === 25.2);
    ok('MON2 dianggap fresh saat MON1 fresh', res.data.stby_mon2_stale === false);
}

console.log('\n=== LLZ: alarm gabungan dan penanda STALE ===');
{
    const parser = new LlzParser();
    let res = parser.parse(llzMeasurementFrame({ subtype: 0x0E, byte4: 0x00 }));

    const outOfLimit = llzMeasurementFrame({
        subtype: 0x0E, byte4: 0x00,
        floats: { 31: 50.0 } // CRS Width RF Level di luar limit
    });
    res = parser.parse(outOfLimit);
    ok('alarm standby berlabel channel',
        res.alarms.some(a => a.startsWith('MON1 Stby') && a.includes('Width RF Level')));
    ok('status menjadi Alarm', res.status === 'Alarm');

    // Executive tetap dievaluasi walau frame terakhir bukan Executive
    parser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
    res = parser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
    ok('alarm dihitung dari cache, bukan frame terakhir',
        res.alarms.some(a => a.startsWith('MON1 Stby') || a.startsWith('MON1 Exec')));

    parser._stbyMon1At = Date.now() - 200000; // lewati STBY_STALE_MS
    parser._stbyMon2At = parser._stbyMon1At;
    res = parser.parse(Buffer.from(HEX_LLZ_MON1, 'hex'));
    ok('standby ditandai STALE', res.data.stby_mon1_stale === true);
    ok('nilai standby lama tetap disimpan', res.data.stby_mon1_rf === 99.1);
    ok('alarm standby tidak lagi dipakai saat stale', !res.alarms.some(a => a.startsWith('MON1 Stby')));
}

console.log('\n=== GP: klasifikasi Executive vs Standby pada subtype 0x01 ===');
{
    const parser = new GpParser();
    const rfFrame = (rf, ddm) => frame({
        size: 92, subtype: 0x01, byte4: 0x40,
        floats: { 52: rf, 56: ddm, 60: 73.7, 68: 97.3, 72: 16.0, 76: 73.7,
                  80: 110.4, 84: 29.8, 88: 79.6 }
    });

    let res = parser.parse(rfFrame(100.5, -0.0008));
    ok('RF 100.5% dibaca EXECUTIVE (bukan Standby)', res.data.exec_mon1_rf === 100.5);
    ok('cache standby tidak tercemar', res.data.stby_available === false);

    res = parser.parse(rfFrame(105.8, -0.124));
    ok('CSB1 RF 105.8% dibaca STANDBY', res.data.stby_mon1_csb1_rf === 105.8);
    ok('CSB1 DDM -12.4%', res.data.stby_mon1_csb1_ddm === -12.4);
    ok('cache executive tidak berubah', res.data.exec_mon1_rf === 100.5);

    res = parser.parse(rfFrame(102.5, -0.124));
    ok('zona 102-103% + DDM standby -> Standby', res.data.stby_mon1_csb1_rf === 102.5);

    res = parser.parse(rfFrame(102.5, -0.0008));
    ok('zona ambigu tidak menimpa data', res.data.exec_mon1_rf === 100.5);
}

console.log('\n=== GP: MON 2 Standby dilengkapi dari MON 1 (tanpa parameter kosong) ===');
{
    const parser = new GpParser();
    const standbyFull = frame({
        size: 92, subtype: 0x01, byte4: 0x40,
        floats: { 52: 105.8, 56: -0.124, 60: 79.9, 66: 98.3, 70: 0.192, 74: 80.8,
                  78: 100.3, 82: 0.3046, 86: 77.5 }
    });

    // Chunk pertama hanya berisi 80 byte: CLR Width (offset 78+) belum lengkap.
    // Dulu cache MON 2 dibuat sekali dari frame terpotong ini lalu tidak pernah
    // diperbarui, sehingga parameternya kosong permanen.
    let res = parser.parse(standbyFull.slice(0, 80));
    ok('standby MON1 CSB1 RF = 105.8', res.data.stby_mon1_csb1_rf === 105.8);
    ok('standby MON1 CLR belum tersedia (frame terpotong)', res.data.stby_mon1_clr_rf === undefined);
    ok('standby MON2 tetap terisi CSB1', res.data.stby_mon2_csb1_rf === 105.8);
    ok('standby MON2 width RF terisi', res.data.stby_mon2_width_rf === 98.3);
    ok('standby MON2 tidak dipaksa stale', res.data.stby_mon2_stale === false);

    // Sisa frame tiba -> CLR harus terisi di MON 1 maupun MON 2
    res = parser.parse(standbyFull.slice(80));
    ok('standby MON1 CLR RF terisi', res.data.stby_mon1_clr_rf === 100.3);
    ok('standby MON1 CLR DDM terisi', res.data.stby_mon1_clr_ddm === 30.46);
    ok('standby MON2 CLR RF terisi (dulu kosong)', res.data.stby_mon2_clr_rf === 100.3);
    ok('standby MON2 CLR DDM terisi', res.data.stby_mon2_clr_ddm === 30.46);
    ok('standby MON2 CLR SDM terisi', res.data.stby_mon2_clr_sdm === 77.5);
    ok('tidak ada parameter standby MON2 yang kosong',
        ['stby_mon2_csb1_rf', 'stby_mon2_csb1_ddm', 'stby_mon2_csb1_sdm',
         'stby_mon2_width_rf', 'stby_mon2_width_ddm', 'stby_mon2_width_sdm',
         'stby_mon2_clr_rf', 'stby_mon2_clr_ddm', 'stby_mon2_clr_sdm']
            .every(k => res.data[k] !== undefined && res.data[k] !== null));
}

console.log('\n=== GP: subtype 0x0C, Power Supply 0x1A, parameter legacy ===');
{
    const parser = new GpParser();
    const exec = frame({
        size: 80, subtype: 0x0C, byte4: 0x00,
        floats: { 15: 99.4, 19: -0.0077, 23: 73.7, 31: 97.3, 35: 0.16, 39: 73.7,
                  43: 110.4, 47: 0.298, 51: 79.6, 57: 100.0, 61: 0.01, 65: 79.0, 66: 3.041 },
        u16s: { 69: 8000 }
    });
    let res = parser.parse(exec);
    ok('exec 0x0C RF = 99.4', res.data.exec_mon1_rf === 99.4);
    ok('exec 0x0C GP angle = 3.041', res.data.exec_mon1_angle === 3.041);
    ok('exec 0x0C frekuensi = 8000 Hz', res.data.exec_mon1_freq === 8000);

    const psu = frame({
        size: 57, subtype: 0x1A, byte4: 0x20,
        floats: { 15: 5.01, 19: 15.0, 23: -15.0, 27: 24.1, 31: 54.0, 35: 30.5, 39: 33.0, 43: 0.4 }
    });
    res = parser.parse(psu);
    ok('PSU TX1 ter-decode', res.data.ps_tx1_v5 === 5.01 && res.data.ps_tx1_stale === false);
    ok('RF_POWER legacy tetap ada walau frame terakhir PSU', res.data.RF_POWER === 99.4);
    ok('executive tetap fresh', res.data.exec_mon1_stale === false);
    ok('standby belum ada -> stale', res.data.stby_mon1_stale === true);
}

console.log('\n=== GP: mode ACTIVE meminta Executive + Standby + PSU ===');
{
    const parser = new GpParser();
    parser._lastDataTime = Date.now() - 5000;
    const reqs = parser.getPollRequests();
    const labels = reqs.map(r => r.label);
    ok('request GP_STBY_MON1 dikirim', labels.includes('GP_STBY_MON1'));
    ok('request GP_STBY_MON2 dikirim', labels.includes('GP_STBY_MON2'));
    ok('request GP_PSU_TX1 dikirim', labels.includes('GP_PSU_TX1'));

    const stby0e = frame({
        size: 92, subtype: 0x0E, byte4: 0x00,
        floats: { 52: 105.8, 56: -0.124, 60: 79.9, 66: 98.3, 70: 0.192, 74: 80.8, 78: 100.3, 82: 0.3046, 86: 77.5 }
    });
    const res = parser.parse(stby0e);
    ok('GP 0x0E Standby MON1 ter-decode', res.data.stby_mon1_csb1_rf === 105.8 && res.data.stby_mon1_width_ddm === 19.2);
    ok('GP 0x0E kembali PASSIVE', res.data._mode === 'PASSIVE' && parser.getPollRequests().length === 0);
}

console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
