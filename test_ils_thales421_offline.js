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

console.log('\n=== LLZ: Standby 0x0E, alarm gabungan, dan penanda STALE ===');
{
    const parser = new LlzParser();
    const standby = frame({
        size: 77, subtype: 0x0E, byte4: 0x00,
        floats: { 15: 99.1, 19: -0.002, 23: 40.5, 29: 99.4, 33: 0.153, 37: 40.7,
                  41: 99.1, 45: 0.252, 49: 37.0, 71: 2.9 }
    });
    let res = parser.parse(standby);
    ok('standby 0x0E ter-decode', res.success === true);
    ok('stby_mon1_rf = 99.1', res.data.stby_mon1_rf === 99.1);
    ok('stby_mon1_width_ddm = 15.3', res.data.stby_mon1_width_ddm === 15.3);
    ok('stby fresh', res.data.stby_mon1_stale === false && res.data.stby_available === true);
    ok('param legacy CRS_RF terisi', res.data.CRS_RF === 99.1);

    const outOfLimit = frame({
        size: 77, subtype: 0x0E, byte4: 0x00,
        floats: { 15: 99.1, 19: 0, 23: 40.5, 29: 50.0, 33: 0, 37: 40.5,
                  41: 99.1, 45: 0.25, 49: 37.0, 71: 2.9 }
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

console.log(`\nSEMUA ${passed} PEMERIKSAAN LULUS`);
