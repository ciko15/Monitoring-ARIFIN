# Dokumentasi Unit Test — Monitoring ARIFIN

Dokumen ini menjelaskan seluruh unit test aplikasi Monitoring ARIFIN: cara
menjalankan, struktur file, daftar test case per modul, cakupan fitur, isolasi
mock, serta batasan pengujian.

| Atribut | Nilai |
| --- | --- |
| Versi aplikasi | 1.2.1 |
| Runtime test | Bun >= 1.4 (`bun:test`) |
| Lokasi test | `tests/unit/` |
| Jumlah file test | 16 |
| Jumlah test case | 106 |
| Jumlah assertion | 1.884 `expect()` |
| Status terakhir | **106 pass, 0 fail** |
| Tanggal verifikasi | 2026-12-22 |

![Peta cakupan unit test](images/cakupan-test.svg)

*Diagram cakupan unit test per area fitur (lihat juga versi PNG
`docs/images/cakupan-test.png`).*

---

## 1. Tujuan & Ruang Lingkup

Unit test ini memverifikasi logika inti aplikasi tanpa membutuhkan perangkat
keras lapangan, broker Solace, maupun database eksternal:

- parsing protokol peralatan (ASTERIX, ILS, DVOR/DME, VHF, Modbus, SNMP, OTE);
- pemilihan dan keamanan `ParserFactory`;
- evaluasi threshold dan agregasi status peralatan;
- Activity Log (SNMP trap + syslog) dan penyimpanannya;
- Switch Audit, Server Audit, dan Radar RASS;
- capture interface TCP dan katalog OID/sensor SNMP;
- EMS helper, `SyncManager`, `RawEventQueue`, dan payload `message_bus`;
- perbaikan ADS-B Surabaya/CAT021 dan normalisasi source ADS-B;
- validasi file registry konfigurasi (`db/*.json`).

Yang **tidak** dijalankan di unit test (lihat Bagian 11): koneksi nyata ke
peralatan/broker, HTTP E2E server Elysia, dan pengujian UI browser.

---

## 2. Struktur Folder & Konvensi

```text
tests/
├── unit/                         # Unit test Bun (dokumen ini)
│   ├── activity_log.test.js
│   ├── adsb_surabaya.test.js
│   ├── capture_interface.test.js
│   ├── config_network_utils.test.js
│   ├── core_utils.test.js
│   ├── ems_sync_queue.test.js
│   ├── message_bus_activity.test.js
│   ├── parsers_factory_generic.test.js
│   ├── parsers_ils_advanced.test.js
│   ├── parsers_nav.test.js
│   ├── parsers_power_vhf.test.js
│   ├── radar_rass.test.js
│   ├── server_audit.test.js
│   ├── snmp_catalog_sensor.test.js
│   ├── snmp_network_parser.test.js
│   └── switch_audit.test.js
└── asterix_cat048_cat021.test.js # Script fixture lama (assert top-level)
```

Konvensi:

- Nama file: `<area>.test.js`.
- Menggunakan `import { describe, test, expect } from 'bun:test';`.
- Modul CommonJS aplikasi dimuat dengan `require('../../src/...')`.
- Test tidak menulis ke `db/` atau `data/` runtime; file sementara memakai
  `os.tmpdir()` dan dibersihkan di `afterAll`.
- Mock jaringan dipasang sebelum modul dimuat (`require.cache`) dan
  dipulihkan setelah test.

---

## 3. Cara Menjalankan

```bash
# Semua unit test
bun test tests/unit
npm test

# Satu file
bun test tests/unit/adsb_surabaya.test.js

# Pola file
bun test tests/unit/parsers_*.test.js

# Semua test di folder tests (termasuk fixture lama)
npm run test:all
```

Script verifikasi lama (assert top-level, sebagian butuh jaringan/port)
tetap tersedia:

```bash
node test_ils_thales421_offline.js
node test_switch_audit_postprocess.js
node test_switch_audit_oids.js
node test_snmp_network_basic_oids.js
node test_activity_log.js
node test_activity_publish.js
node test_activity_listener_e2e.js
node scripts/test_ils_limits.js
node scripts/test-limit-equivalence.js
```

---

## 4. Ringkasan Per File Test

| # | File | Test | Modul / Area |
| --- | --- | ---: | --- |
| 1 | `core_utils.test.js` | 15 | `BaseParser`, `thresholdEvaluator`, `ping_status_cache`, `SourceStatusGate`, `equipment.js`, `database.js` |
| 2 | `adsb_surabaya.test.js` | 14 | `asterix_adsb.js`, `adsb_source_fix.js` (CAT021 Edisi 2.1 & source fix) |
| 3 | `parsers_factory_generic.test.js` | 10 | `factory.js`, `rcms.js`, `universal_api.js`, `snmp_host_resources.js` |
| 4 | `parsers_nav.test.js` | 10 | `asterix_radar.js`, `asterix_adsb.js`, `asterix.js`, `ils_*_normac.js`, `dvor_maru_220.js`, `dme_maru_310_320.js`, `dvor_maru_binary.js`, `dme_mopah_binary.js` |
| 5 | `parsers_power_vhf.test.js` | 10 | `pm5560_modbus.js`, `diris_a20.js`, `ote_dtr100.js`, `smartlink_modbus.js`, `vhf_t6tv.js`, `vhf_t6tv_snmp.js`, `vhf_marc_rse.js` |
| 6 | `activity_log.test.js` | 6 | `activity_listener.js`, `activity_store.js` |
| 7 | `parsers_ils_advanced.test.js` | 6 | `ils_llz_thales421.js`, `ils_gp_thales421.js`, `ils_mophien_llz.js`, `ils_mophien_gp.js`, `dme_mophien_tdme.js` |
| 8 | `snmp_catalog_sensor.test.js` | 6 | `snmp_oid_catalog.js`, `snmp_sensor_utils.js` |
| 9 | `config_network_utils.test.js` | 5 | `db/*.json` registry, `switch_audit_config.js`, `server_audit_config.js`, `network.ts` |
| 10 | `ems_sync_queue.test.js` | 5 | `connection/ems.js`, `syncManager.js`, `raw_event_queue.js` |
| 11 | `switch_audit.test.js` | 5 | `switch_audit_oids.js`, `switch_audit_engine.js` |
| 12 | `server_audit.test.js` | 4 | `server_audit_engine.js` |
| 13 | `capture_interface.test.js` | 3 | `network/capture-interface.js` |
| 14 | `message_bus_activity.test.js` | 3 | `message_bus.js` (`publishActivityEvent`, `publishEquipmentTelemetry`) |
| 15 | `radar_rass.test.js` | 3 | `radar_rass_engine.js` |
| 16 | `snmp_network_parser.test.js` | 1 | `snmp_network_basic.js` + `switch_audit_engine.js` (SNMP mock) |
| | **Total** | **106** | |

---

## 5. Detail Test Case Per File

### 5.1 `core_utils.test.js` — 15 test

**BaseParser**
- `extractField` membaca tipe data (uint16/int16/uint8/int8/float/ascii/hex) dan divisor.
- `checkAlarms` mendukung semua operator dan prioritas Alarm.
- `getStatus` dan `applyThresholdOverrides`.

**thresholdEvaluator**
- `checkThreshold` numerik: alarm, warning, normal, disconnect.
- `checkThreshold` alias `alv/ahv/wlv/whv` dan format limitasi.
- `checkThreshold` state/boolean/string.
- `evaluateParameters` membatasi status Alert menjadi Warning.
- Helper warna dan ikon status.

**ping_status_cache & SourceStatusGate**
- Cache ping membedakan `Offline` vs `Disconnect`.
- `normalizeStatus` memetakan variasi status.
- Gate menahan disconnect pertama, transisi, heartbeat throttle, dan recovery.

**EquipmentService helpers**
- `deepMerge` memulihkan objek nested dari nilai skalar.
- `dashifyTelemetry` mempertahankan struktur objek dan menandai leaf.

**Database status aggregation**
- `aggregateSourceStatuses` mengikuti prioritas status.
- `computeEquipmentStatusFromLastData` membaca `_status` semua source.

### 5.2 `adsb_surabaya.test.js` — 14 test

**ADS-B Surabaya / CAT021 Edisi 2.1**
- FSPEC CAT021: kombinasi item berbeda terbaca tanpa menggeser record.
- `I021/130` 6 byte: positif & negatif (lat/lon signed 24-bit).
- `I021/131` 8 byte: positif & negatif (lat/lon signed 32-bit).
- Full record Surabaya: ICAO, callsign, posisi, altitude, speed, heading, squawk.
- `decode6BitString` ICAO (A-Z, 0-9, spasi).
- Multi-target satu data block + target invalid/null ditolak & dilog dengan hex.
- Target null-coordinate dilog `reason=missing_coord` dan tidak masuk `targets_detail`.
- `last_seen` diperbarui setiap scan dan target lama dibersihkan setelah retensi.
- Validasi posisi & resolver station Surabaya/WARR.
- `setFallbackCoords` mengisi koordinat station dari `branch_profile`.
- Replay hex mentah CAT021 Surabaya (satu block multi-record).

**Normalisasi source ADS-B (fix `parsing_id` asterix_radar)**
- Source ADSB dengan `parsing_id=asterix_radar` dikoreksi ke `asterix_adsb`.
- Source radar biasa tidak ikut diubah.
- Source ADS-B yang sudah benar dan source bernama ADSB tanpa `sup_category`.

### 5.3 `parsers_factory_generic.test.js` — 10 test

- `getSupportedTypes` memuat tipe utama aplikasi.
- `createParser` membuat instance parser statis yang sesuai.
- Custom parser ID dan dynamic file loading aman dari path traversal.
- `JsonParser`: mapping nested, array index, divisor, unit, alarm rules.
- `JsonParser`: tanpa mapping menyalin seluruh objek, input log berisi JSON, input invalid.
- `RcmsParser`: parse binary, string hex, alarm, threshold override, label/unit.
- `RcmsParser`: `parseHexAscii` menambahkan label dan `parseTagFormat` membaca `TAG=VALUE`.
- `UniversalApiParser`: mapping nested, array index, group, divisor, unit, parse objek data.
- `UniversalApiParser`: `fetchApiData` memakai endpoint template dan menangani error HTTP.
- `snmp_host_resources`: parse status Normal, Warning, Alarm, dan input invalid.

### 5.4 `parsers_nav.test.js` — 10 test

- ASTERIX CAT048: compound `I048/130`, velocity `I048/200`, multi-record, synthetic ID.
- ASTERIX CAT021: `I021/130+131`, validasi koordinat Indonesia, retensi 30 detik.
- ASTERIX generik `parseRecord` CAT10 dan CAT21.
- Helper ICAO, callsign, altitude ASTERIX.
- ILS Normac LLZ 44-byte frame: power, phase, tx status, partial buffer.
- ILS Normac GP 44-byte frame: RF/DDM/SDM/GP angle dan TX status.
- ILS Normac MM 44-byte frame: MON1/MON2 mod depth, keying, RF level.
- DVOR Maru 220: parse N1/N2/G1/LC, flatten, merge, mode & polling.
- DME Maru 310/320: decode `0x7A`, unit TXP1/TXP2, partial frame, polling.
- DVOR & DME Mopah binary skeleton: parse packet, update cache, waiting.

### 5.5 `parsers_power_vhf.test.js` — 10 test

- PM5560: parse beberapa frame float, hitung PF & rata-rata tegangan.
- PM5560: sanity bound menolak nilai tidak wajar dan menunggu data.
- Diris A20: decode frame int32 BE, CRC valid, PF terhitung, rata-rata tegangan.
- OTE DTR100: decode supply voltage, TX power/VSWR, frequency, RSSI, unknown raw.
- SmartLink Acti9: `parseChannelStatus` bitmask.
- VHF T6TV WebSocket: parse semua pane HTML, status Normal, prioritas BIT_ESC.
- VHF T6TV WebSocket: status Reduced → Warning, abnormal → Alarm, merge state, invalid message.
- VHF T6TV SNMP: `_buildOidList` dan `_buildFlatResult`.
- VHF MARC RSE: CRC16, SLIP roundtrip, PacketBuilder, FrameExtractor, decodeFrame.
- VHF MARC RSE: decodeT6Reply Settings1, TX BITE, RX BITE, Settings2.

### 5.6 `activity_log.test.js` — 6 test

- `severityFromCode` sesuai syslog PRI.
- `parseSyslog` format RFC5424.
- `parseSyslog` format RFC3164 + eskalasi kata kunci + PRI debug.
- `buildTrapEvent` SNMP v2 linkDown/linkUp/enterprise.
- `buildTrapEvent` SNMP v1 generic trap.
- `activity_store`: addEvent, dedupe 15 detik, query filter, stats, clear.

### 5.7 `parsers_ils_advanced.test.js` — 6 test

- ILS Thales LLZ: Executive MON1/MON2 dan mode ACTIVE/PASSIVE.
- ILS Thales LLZ: Standby `0x0E`/`0x01`, layout legacy, mirror MON2, alarm, stale.
- ILS Thales GP: klasifikasi Executive/Standby, mirror MON2, chunk 80 byte, PSU, heartbeat.
- ILS Mophien LLZ: decode bulk register, ident, frequency, CRC gagal, split frame.
- ILS Mophien GP: decode DDM/SDM/RF dan default nilai GLIDE_PATH.
- DME Mophien T-DME: register `0x86` & tag `0x7E`, MON1/MON2.

### 5.8 `snmp_catalog_sensor.test.js` — 6 test

- `normalizeOid` membersihkan leading dot dan array.
- `lookupOidEntry` exact dan prefix terpanjang.
- `displayValue` mendukung scale `milliC` dan unit.
- `enrichVarBind` dan `formatBindingLine`.
- `readTemperatureSensors` memilih sensor Celsius operasional & hottest.
- `readAlcatelTemperature` dan `readUcdTemperatureSensors`.

### 5.9 `config_network_utils.test.js` — 5 test

- `equipment_parsing_config` memuat parser utama dan field wajib.
- `limitation_config`: target parser tunggal, urutan ambang valid, nama unik per keluarga ILS.
- `templates`, `airport`, `branch_profile`, dan `sup_category` berbentuk valid.
- Konfigurasi audit switch & server memiliki threshold dan OID.
- Validator `network.ts`: `isValidIP` dan `isValidOID`.

### 5.10 `ems_sync_queue.test.js` — 5 test

- `normalizeSiteId`, kategori, dan queue mapping EMS.
- `buildMessageEnvelope` dan `isEmsEnabled`.
- `SyncManager`: tidak mengirim bila bukan pusat.
- `SyncManager`: mengirim ke cabang remote, melewati localhost, mencatat hasil per cabang.
- `RawEventQueue`: enqueue, claimBatch, acknowledge, release, fail, cleanupExpired.

### 5.11 `switch_audit.test.js` — 5 test

- `normalizeOid` dan `normalizeEntry` memvalidasi input.
- Default config, `extra_config`, save, duplikat ditolak, reset.
- `formatBps` dan `calculateBps` termasuk counter wrap.
- `computeSwitchAudit` polling pertama, delta, pps, findings, custom metric.
- `computeSwitchAudit` admin down, down fault, flapping, suhu/CPU/RAM/PSU/fan.

### 5.12 `server_audit.test.js` — 4 test

- `matchPattern` mendukung exact, prefix, dan wildcard.
- `computeServerAudit` menilai proses, service, unlisted, resource, UCD.
- `computeServerAudit` kondisi normal bernilai 100.
- `checkTcpPort` cepat gagal untuk port tertutup di localhost.

### 5.13 `capture_interface.test.js` — 3 test

- `extractTcpPayload` Ethernet IPv4, VLAN, IPv6, non-TCP, ACK kosong.
- `TcpdumpHexStream` merakit hex per paket dan menahan baris terpotong.
- `listSystemInterfaces` mengembalikan struktur IPv4 dan helper IP lokal.

### 5.14 `message_bus_activity.test.js` — 3 test

- `publishActivityEvent`: membentuk payload dan opsi event activity untuk pusat.
- `publishActivityEvent`: dapat dinonaktifkan lewat env.
- `publishEquipmentTelemetry`: mempertahankan `targets_detail`/`target_count` dan `parsing_id`/`connection_type`/`source_type` ADS-B.

### 5.15 `radar_rass.test.js` — 3 test

- `recordCat034`: north marker, missing sector, system fault.
- `recordCat048`: menghitung plot, Mode A/C, coverage, Pd, dan dropout.
- `resetRassSession` mengosongkan state.

### 5.16 `snmp_network_parser.test.js` — 1 test

- `pollSNMP` memetakan interface, counter tambahan, dan custom OID dengan SNMP mock.

---

## 6. Matriks Cakupan Fitur

| Fitur Aplikasi | Status Uji | File Test |
| --- | --- | --- |
| Status peralatan & agregasi | Teruji | `core_utils.test.js` |
| Threshold numerik/state/boolean | Teruji | `core_utils.test.js` |
| Offline vs Disconnect | Teruji | `core_utils.test.js` |
| Activity Log (parser, store, publish) | Teruji | `activity_log.test.js`, `message_bus_activity.test.js` |
| Switch Audit & OID configurable | Teruji | `switch_audit.test.js`, `snmp_network_parser.test.js` |
| Server Audit | Teruji | `server_audit.test.js` |
| Radar RASS | Teruji | `radar_rass.test.js` |
| Capture interface & ekstraksi TCP | Teruji | `capture_interface.test.js` |
| EMS topology, SyncManager | Teruji | `ems_sync_queue.test.js`, `message_bus_activity.test.js` |
| Raw event queue (pipeline split) | Teruji | `ems_sync_queue.test.js` |
| Parser Factory & keamanan path | Teruji | `parsers_factory_generic.test.js` |
| Parser ASTERIX/ILS/DVOR/DME/VHF/Modbus/SNMP | Teruji | `parsers_*.test.js`, `snmp_network_parser.test.js` |
| ADS-B Surabaya CAT021 Edisi 2.1 & fix source | Teruji | `adsb_surabaya.test.js` |
| Payload telemetry EMSS (ADS-B) | Teruji | `message_bus_activity.test.js` |
| Registry limitasi/parser/template | Teruji | `config_network_utils.test.js` |
| HTTP server Elysia / route E2E | Belum di unit test | Diuji manual/integrasi |
| Perangkat nyata (UDP/TCP/SNMP/Modbus/WS) | Belum di unit test | Perlu perangkat/simulator |
| UI browser (peta, pagination, combobox) | Belum di unit test | Verifikasi manual browser |
| Broker Solace/AMQP nyata | Belum di unit test | Diuji dengan mock/stub |
| Database/file JSON runtime penuh | Sebagian | Hanya helper murni & temp dir |

---

## 7. Mock, Stub, dan Isolasi Test

| Teknik | Dipakai di | Keterangan |
| --- | --- | --- |
| Temp path `os.tmpdir()` | `activity_log`, `switch_audit`, `ems_sync_queue`, `snmp_network_parser` | Env `SWITCH_ACTIVITY_LOG_PATH`, `SWITCH_AUDIT_OIDS_PATH`; dibersihkan di `afterAll`. |
| Mock `snmp-native` via `require.cache` | `snmp_network_parser` | Session SNMP palsu dengan tabel OID flat. |
| Mock modul EMS via `require.cache` | `message_bus_activity` | Tidak membuka koneksi Solace; menangkap payload publish. |
| Mock `global.fetch` | `ems_sync_queue`, `parsers_factory_generic` | Menguji `SyncManager` dan `UniversalApiParser` tanpa jaringan; dipulihkan di `finally`. |
| `Date.now` override | `switch_audit`, `adsb_surabaya` | Menguji delta waktu, `last_seen`, retensi, dan wrap counter. |
| Capture `console.log`/`warn` | `adsb_surabaya` | Memverifikasi format log `valid_coord`, `invalid_coord`, `reason`, `hex`. |
| Port lokal `127.0.0.1:1` | `server_audit` | Memastikan `checkTcpPort` gagal cepat tanpa host eksternal. |

---

## 8. Perintah Verifikasi Cepat

```bash
# Jalankan seluruh suite
bun test tests/unit

# Ringkasan output yang diharapkan
# 106 pass
# 0 fail
# 1884 expect() calls
# Ran 106 tests across 16 files.
```

Jika ada test gagal, jalankan file terkait secara terpisah, misalnya:

```bash
bun test tests/unit/adsb_surabaya.test.js
bun test tests/unit/parsers_nav.test.js
```

---

## 9. Menambah Unit Test Baru

1. Buat file `tests/unit/<nama>.test.js`.
2. Import `describe`, `test`, `expect` dari `bun:test`.
3. Muat modul aplikasi dengan `require('../../src/...')`.
4. Jangan menulis ke `db/` atau `data/` runtime; gunakan path sementara dan
   bersihkan setelah test.
5. Untuk parser, buat helper frame sintetis/hex (contoh di
   `adsb_surabaya.test.js`, `parsers_nav.test.js`, `parsers_ils_advanced.test.js`,
   `parsers_power_vhf.test.js`).
6. Untuk modul jaringan, pasang mock sebelum `require` modul target.
7. Jalankan `bun test tests/unit` sebelum commit.

---

## 10. Batasan & Rekomendasi

Unit test ini memverifikasi **logika** dan **kontrak data**, bukan kondisi
lapangan. Untuk verifikasi produksi tetap diperlukan:

1. **Integration test / replay pcap asli** untuk feed ADS-B Surabaya dan
   peralatan lain di cabang.
2. **Uji koneksi nyata** ke peralatan (TCP/UDP/SNMP/Modbus/WebSocket) atau
   simulator di `simulators/`.
3. **Uji broker Solace** (publish/subscribe, reconnect, sender timeout) di
   lingkungan staging.
4. **Uji E2E HTTP** route `src/server.ts` pada instance terisolasi (server
   saat ini menginisialisasi background service saat import).
5. **Uji UI browser** untuk dashboard, peta, pagination, combobox template,
   dan halaman audit.
6. **Verifikasi endpoint pusat**:
   `GET /api/live/asterix` dan `GET /api/asterix/diagnostics`.

---

## 11. Referensi Terkait

- `docs/PENGUJIAN.md` — panduan ringkas pengujian.
- `docs/ADS-B-SURABAYA-FIX.md` — detail perbaikan ADS-B Surabaya/CAT021.
- `package.json` — script `test`, `test:unit`, `test:all`.
- `CHANGELOG.md` — riwayat perubahan aplikasi.
