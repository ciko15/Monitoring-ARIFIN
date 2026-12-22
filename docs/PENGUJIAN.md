# Panduan Pengujian Unit

> Dokumen unit test lengkap (daftar seluruh 106 test case per file) tersedia di
> [`DOKUMENTASI_UNIT_TEST.md`](./DOKUMENTASI_UNIT_TEST.md).

![Cakupan unit test](images/cakupan-test.svg)

*Gambar 6. Peta cakupan unit test per area fitur (16 file, 106 test case, 1.884 assertion).*

## Menjalankan

```bash
# Semua unit test (Bun >= 1.4)
bun test tests/unit

# Via npm script
npm test

# Satu file / pola
bun test tests/unit/core_utils.test.js
bun test tests/unit/parsers_*.test.js

# Semua test di folder tests (termasuk fixture lama)
npm run test:all
```

Unit test memakai `bun:test` (`describe`, `test`, `expect`) dan tidak
membutuhkan perangkat keras maupun koneksi jaringan keluar. File test yang
membutuhkan modul jaringan memakai mock/stub (`snmp-native`, `fetch`,
`require.cache` untuk EMS/modbus) dan file sementara di `os.tmpdir()`.

## Struktur Test

| File | Cakupan |
| --- | --- |
| `tests/unit/core_utils.test.js` | `BaseParser`, `thresholdEvaluator`, `ping_status_cache`, `SourceStatusGate`, `deepMerge`/`dashifyTelemetry`, agregasi status database. |
| `tests/unit/activity_log.test.js` | Parser syslog RFC3164/5424, SNMP trap v1/v2, `activity_store` (dedupe, filter, stats, persistensi, clear). |
| `tests/unit/snmp_catalog_sensor.test.js` | `snmp_oid_catalog` (normalize, lookup exact/prefix, enrich, format), sensor suhu SNMP (ENTITY, Alcatel, UCD). |
| `tests/unit/switch_audit.test.js` | Konfigurasi OID dinamis (normalize, save/reset/validasi duplikat) dan `switch_audit_engine` (bps, wrap, delta, pps, temuan, health score). |
| `tests/unit/server_audit.test.js` | `matchPattern`, `computeServerAudit` (proses, service, watchlist, unlisted, resource, UCD, health score), `checkTcpPort`. |
| `tests/unit/radar_rass.test.js` | `radar_rass_engine` CAT034/CAT048, missing sector, system fault, dropout, Pd, Mode A/C, rekomendasi, reset. |
| `tests/unit/capture_interface.test.js` | `extractTcpPayload` (Ethernet/IPv4/VLAN/IPv6/non-TCP), `TcpdumpHexStream`, `listSystemInterfaces`, `findInterfaceForIp`. |
| `tests/unit/ems_sync_queue.test.js` | `ems.js` (site id, queue mapping, envelope, enabled), `SyncManager` push ke cabang, `RawEventQueue` lifecycle & cleanup. |
| `tests/unit/message_bus_activity.test.js` | `publishActivityEvent` payload/opsi ke pusat, flag `ACTIVITY_PUBLISH_ENABLED`/`EMS_ENABLED`, dan payload telemetri ADS-B (`targets_detail`, `parsing_id`, `connection_type`, `source_type`). |
| `tests/unit/adsb_surabaya.test.js` | CAT021 Edisi 2.1, `I021/130`/`131`, multi-target, validasi koordinat, log invalid (`reason`/`hex`), retensi `last_seen`, resolver station Surabaya/WARR, replay hex, normalisasi source ADS-B. |
| `tests/unit/parsers_factory_generic.test.js` | `ParserFactory` (tipe statis, dynamic loading aman, custom ID), JsonParser, RcmsParser, UniversalApiParser, SNMP Host Resources. |
| `tests/unit/parsers_nav.test.js` | ASTERIX CAT048/CAT021, ASTERIX generik CAT10/21, ILS Normac LLZ/GP/MM, DVOR Maru 220, DME Maru 310/320, DVOR/DME Mopah binary. |
| `tests/unit/parsers_ils_advanced.test.js` | ILS Thales 421 LLZ/GP (executive, standby, layout legacy, chunk, PSU, stale) dan Mophien LLZ/GP/T-DME (CRC, frame split, register/tag). |
| `tests/unit/parsers_power_vhf.test.js` | PM5560, Diris A20, OTE DTR100, SmartLink, VHF T6TV WebSocket, T6TV SNMP collector, MARC RSE internal (CRC/SLIP/frame/decode T6). |
| `tests/unit/config_network_utils.test.js` | Validasi registry `equipment_parsing_config.json`, `limitation_config.json`, templates, profil bandara/cabang, konfigurasi audit, validator `network.ts`. |
| `tests/unit/snmp_network_parser.test.js` | `snmp_network_basic.pollSNMP` dengan SNMP mock: interface, counter tambahan, custom OID, `audit_switch`. |

Total saat ini: **16 file, 106 test case, 1.884 assertion** (semua lulus).
Daftar lengkap setiap test case ada di
[`DOKUMENTASI_UNIT_TEST.md`](./DOKUMENTASI_UNIT_TEST.md).

## Matriks Cakupan Fitur

| Fitur | Diuji | Keterangan |
| --- | --- | --- |
| Status peralatan & agregasi | Ya | `core_utils.test.js` |
| Threshold numerik/state/boolean | Ya | `core_utils.test.js` |
| Offline vs Disconnect | Ya | `core_utils.test.js` (ping cache + status gate) |
| Activity Log (trap/syslog/store/publish) | Ya | `activity_log.test.js`, `message_bus_activity.test.js` |
| Switch Audit engine & OID config | Ya | `switch_audit.test.js`, `snmp_network_parser.test.js` |
| Server Audit | Ya | `server_audit.test.js` |
| Radar RASS | Ya | `radar_rass.test.js` |
| Capture interface & payload TCP | Ya | `capture_interface.test.js` |
| EMS topology & SyncManager | Ya | `ems_sync_queue.test.js`, `message_bus_activity.test.js` |
| Raw event queue (pipeline split) | Ya | `ems_sync_queue.test.js` |
| Parser Factory & keamanan path | Ya | `parsers_factory_generic.test.js` |
| Parser ASTERIX, ILS, DVOR/DME, VHF, Modbus/power, SNMP | Ya | `parsers_*.test.js`, `snmp_network_parser.test.js` |
| Registry limitasi & parser config | Ya | `config_network_utils.test.js` |
| HTTP server Elysia / route end-to-end | Sebagian | Tidak dijalankan langsung di unit test (server melakukan inisialisasi background service saat import). Diuji lewat modul logika dan script manual/integrasi. |
| Koneksi perangkat nyata (TCP/UDP/SNMP/Modbus/WebSocket) | Manual | Perlu perangkat/simulator (`simulators/`, script `test_*` di root). |
| UI browser (pagination, combobox, peta, audit) | Manual | Diverifikasi di browser; logika parser HTML T6TV & filter data diuji unit. |
| Persistensi file JSON/DB penuh | Sebagian | `activity_store` dan `RawEventQueue` diuji dengan temp dir; `db/database.js` hanya helper murni agar tidak mengubah data runtime. |

## Mock & Isolasi

- **Env sementara**: `SWITCH_ACTIVITY_LOG_PATH`, `SWITCH_AUDIT_OIDS_PATH`
  diarahkan ke `os.tmpdir()` dan dibersihkan di `afterAll`.
- **SNMP mock**: `tests/unit/snmp_network_parser.test.js` mengganti
  `snmp-native` di `require.cache` sebelum memuat parser.
- **EMS mock**: `tests/unit/message_bus_activity.test.js` mengganti modul
  `src/connection/ems` agar tidak membuka koneksi Solace.
- **fetch mock**: `SyncManager` dan `UniversalApiParser` diuji dengan
  `global.fetch` palsu lalu dipulihkan.
- **Jaringan lokal**: hanya `checkTcpPort('127.0.0.1', 1)` untuk memastikan
  kegagalan cepat; tidak ada ketergantungan host eksternal.
- **Cache modul**: beberapa parser (mis. `snmp_network_basic`) dimuat ulang
  setelah mock terpasang.

## Menambah Test Baru

1. Buat file `tests/unit/<nama>.test.js`.
2. Gunakan `import { describe, test, expect } from 'bun:test';` dan
   `require('../../src/...')` untuk modul CommonJS aplikasi.
3. Jangan menulis ke `db/` atau `data/` runtime; gunakan path sementara
   (`process.env.*_PATH` atau `fs.mkdtemp`) dan bersihkan di `afterAll`.
4. Untuk parser, buat helper frame sintetis (lihat contoh di
   `parsers_nav.test.js`, `parsers_ils_advanced.test.js`,
   `parsers_power_vhf.test.js`).
5. Jalankan `bun test tests/unit` sebelum commit.

## Script Verifikasi Lama

Script berikut tetap dipertahankan di root/`scripts/` untuk pengujian
spesifik/manual dan dapat dijalankan dengan Node/Bun:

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

Script tersebut sebagian berisi assertion top-level (bukan `bun:test`) dan
sebagian memakai port/jaringan nyata (mis. listener e2e), sehingga tidak
dimasukkan ke `tests/unit/`.
