# Dokumentasi Lengkap Monitoring ARIFIN

Dokumen ini merupakan gabungan seluruh dokumentasi di folder `docs/` dan menampilkan diagram gambar secara langsung.

![Arsitektur Monitoring ARIFIN](images/arsitektur-overview.svg)

**Daftar isi:** [Ringkasan](#ringkasan) · [Fitur](#daftar-fitur-aplikasi) · [Arsitektur](#arsitektur-aplikasi) · [API](#katalog-api-http) · [Parser](#parser-protokol) · [Pengujian](#panduan-pengujian-unit)

---



# Ringkasan

<!-- README.md -->


Direktori `docs/` berisi dokumentasi fitur, arsitektur, API, parser, dan panduan
pengujian unit untuk aplikasi Monitoring ARIFIN (versi 1.2.1).

![Arsitektur Monitoring ARIFIN](images/arsitektur-overview.svg)

*Gambar 1. Ringkasan arsitektur aplikasi. Sumber gambar: `docs/images/arsitektur-overview.svg` (versi PNG tersedia di `docs/images/arsitektur-overview.png`).*

## Daftar File Dokumentasi

| File | Isi |
| --- | --- |
| [FITUR.md](./FITUR.md) | Inventaris seluruh fitur aktif: dashboard, konfigurasi, sinkronisasi pusat-cabang, audit switch/server, activity log, network tools, parser multi-protokol, EMS/Solace, scheduler, penyimpanan, dan keamanan. |
| [ARSITEKTUR.md](./ARSITEKTUR.md) | Struktur komponen, alur data, role runtime (`SERVICE_ROLE`, `PIPELINE_MODE`), daftar file konfigurasi di `db/`, serta pemetaan direktori. |
| [API.md](./API.md) | Katalog endpoint HTTP Elysia (`src/server.ts`), payload umum, dan catatan autentikasi/sinkronisasi. |
| [PARSER.md](./PARSER.md) | Daftar parser per peralatan/protokol, format data, field keluaran utama, dan mekanisme registrasi parser. |
| [PENGUJIAN.md](./PENGUJIAN.md) | Panduan menjalankan unit test, struktur `tests/unit/`, matriks cakupan fitur, dan batasan pengujian offline. |
| [DOKUMENTASI_LENGKAP.md](./DOKUMENTASI_LENGKAP.md) | Dokumen gabungan siap baca yang memuat ringkasan semua fitur + seluruh gambar diagram. |
| [index.html](./index.html) | Halaman dokumentasi mandiri (buka langsung di browser) dengan diagram dan navigasi. |
| [Dokumentasi-Monitoring-ARIFIN.docx](./Dokumentasi-Monitoring-ARIFIN.docx) | Versi dokumen Word dengan gambar diagram tertanam (`docs/images/*.png`). |

### Daftar Gambar

| Gambar | File SVG | File PNG |
| --- | --- | --- |
| Arsitektur aplikasi | `images/arsitektur-overview.svg` | `images/arsitektur-overview.png` |
| Alur data real-time | `images/alur-data.svg` | `images/alur-data.png` |
| Aturan penentuan status | `images/status-keputusan.svg` | `images/status-keputusan.png` |
| Topologi pesan EMS | `images/topologi-pesan.svg` | `images/topologi-pesan.png` |
| Cakupan unit test | `images/cakupan-test.svg` | `images/cakupan-test.png` |

## Daftar Dokumen

| File | Isi |
| --- | --- |
| [FITUR.md](./FITUR.md) | Inventaris seluruh fitur aktif: dashboard, konfigurasi, sinkronisasi pusat-cabang, audit switch/server, activity log, network tools, parser multi-protokol, EMS/Solace, scheduler, penyimpanan, dan keamanan. |
| [ARSITEKTUR.md](./ARSITEKTUR.md) | Struktur komponen, alur data, role runtime (`SERVICE_ROLE`, `PIPELINE_MODE`), daftar file konfigurasi di `db/`, serta pemetaan direktori. |
| [API.md](./API.md) | Katalog endpoint HTTP Elysia (`src/server.ts`), payload umum, dan catatan autentikasi/sinkronisasi. |
| [PARSER.md](./PARSER.md) | Daftar parser per peralatan/protokol, format data, field keluaran utama, dan mekanisme registrasi parser. |
| [PENGUJIAN.md](./PENGUJIAN.md) | Panduan menjalankan unit test, struktur `tests/unit/`, matriks cakupan fitur, dan batasan pengujian offline. |

## Menjalankan Unit Test

```bash
# Semua unit test (Bun test runner)
bun test tests/unit
# atau
npm test

# Satu file test
bun test tests/unit/parsers_nav.test.js

# Script verifikasi lama yang tetap dipertahankan
node test_ils_thales421_offline.js
node test_switch_audit_postprocess.js
node test_switch_audit_oids.js
node test_activity_log.js
node test_activity_publish.js
node scripts/test_ils_limits.js
```

Unit test di `tests/unit/` tidak membutuhkan perangkat keras, broker Solace,
atau database eksternal. Beberapa modul yang memanggil jaringan/SNMP diganti
dengan stub/mock di dalam test.

## Catatan Versi

Perubahan terbaru (lihat `CHANGELOG.md`):

- **v1.2.1** — perbaikan ASTERIX CAT048/021 (compound `I048/130`, validasi
  koordinat, retensi 30 detik) dan interval EMS surveillance 1 detik.
- **v1.2.0** — auto-reconnect EMS Solace, perbaikan kehilangan data ILS
  Mophien, status `Offline` vs `Disconnect`, dropdown pencarian template,
  pagination menu Parsing.
- **v1.1.x** — Standby measurement ILS Thales, limitasi per parser, Switch Audit
  OID configurable, Activity Log (SNMP trap & syslog), dan dukungan pusat.


---


# Daftar Fitur Aplikasi

<!-- FITUR.md -->


Dokumen ini merangkum seluruh fitur yang tersedia pada aplikasi Monitoring
ARIFIN saat ini, termasuk lokasi implementasi utama dan unit test yang
mencakupnya.

## 1. Dashboard Monitoring Real-time

- Kanal status peralatan: **Normal**, **Warning**, **Alert/Alarm**, **Offline**,
  **Disconnect**.
- Peta lokasi bandara dan peralatan dengan panel detail parameter real-time.
- Kartu ringkasan statistik (`/api/equipment/stats`): total, normal, warning,
  alert, offline, disconnect, dan jumlah per kategori (`Communication`,
  `Navigation`, `Surveillance`, `Data Processing`, `Support`).
- Aturan agregasi status peralatan dari seluruh data source
  (`aggregateSourceStatuses` / `computeEquipmentStatusFromLastData` di
  `db/database.js`):
  - ada `Alarm/Alert/Critical/Fail` → **Alert**;
  - ada `Warning` → **Warning**;
  - semua `Offline`/`Disconnect` → **Offline** jika ada `Offline`, selain itu
    **Disconnect**;
  - campuran `Normal` + `Offline/Disconnect` → **Warning**;
  - selain itu **Normal**.
- Pembedaan **Offline vs Disconnect** memakai cache ping terakhir
  (`src/utils/ping_status_cache.js`): host hidup tetapi data basi = `Offline`
  (merah); host tidak terjangkau = `Disconnect` (abu-abu).
- Data real-time dikirim melalui WebSocket (`src/websocket/server.js`) dan
  endpoint REST `/api/equipment`, `/api/airports`.
- Halaman utama: `public/index.html`, `public/app.js`, `public/enhancements.js`.

![Aturan penentuan status peralatan](images/status-keputusan.svg)

*Gambar 4. Diagram keputusan agregasi status peralatan (Alert → Warning → Offline/Disconnect → Normal) dan aturan data basi.*

Test terkait: `tests/unit/core_utils.test.js` (agregasi status, ping cache,
threshold), `tests/unit/activity_log.test.js` (event aktivitas).

## 2. History Logs

- Log per peralatan disimpan sebagai JSON Lines di
  `data/{YYYY-MM}/{DD}/{nama_peralatan}.log` oleh `src/utils/fileLogger.js`.
- Fitur:
  - pencarian dan filter rentang tanggal (`GET /api/history-logs`);
  - agregasi grafik per timeframe `60m`, `24h`, `7d`, `30d`, `1y`
    (`GET /api/equipment/:id/chart/aggregated`);
  - auto-cleanup log lebih tua dari 2 hari setiap pukul 00:00 UTC
    (`FileLogger.cleanupOldLogs`).
- Endpoint riwayat juga tersedia untuk log peralatan di memori
  (`GET /api/equipment/logs`).

## 3. Master Data Configuration

Menu **Configuration** mengelola berkas JSON di `db/` melalui `db/database.js`:

| Fitur | Endpoint utama | Penyimpanan |
| --- | --- | --- |
| Bandara / Cabang | `/api/airports`, `/api/branches` | `db/airport_config.json` |
| Equipment | `/api/equipment` | `db/equipment_config.json` |
| Data Source / Otentikasi | `/api/otentication`, `/api/config/authentications` | `db/equipment_otentication_config.json` |
| Limitation / Threshold | `/api/limitations`, `/api/config/limitations` | `db/limitation_config.json` |
| Parsing / Template Parser | `/api/parsing-configs`, `/api/config/parsings` | `db/equipment_parsing_config.json` |
| Template SNMP | `/api/templates` | `db/templates_config.json` |
| Sup Kategori | `/api/sup-categories`, `/api/config/sup-categories` | `db/sup_category.json` |
| Profil Cabang | `/api/config/branch-profile` | `db/branch_profile.json` |
| User Management | `/api/users`, `/api/login`, `/api/register` | `db/users_config.json` |
| Threshold per Equipment | `/api/equipment/:id/thresholds` | runtime DB/config |
| Watchlist Server Audit | `/api/server-audit/watchlist` | `db/server_watchlist_config.json` |

Fitur konfigurasi penting:

- **Limitation per parser** — setiap rule memiliki `target_parsers` sehingga
  ambang ILS Thales, ILS Normac, DVOR, DME, PM5560, dsb. tidak saling tumpang
  tindih. Data limitasi tunggal ada di `db/limitation_config.json`.
- **Editor OID Switch Audit** — menu Configuration → Switch Audit OID
  (`/api/switch-audit/config`) menambah/mengubah OID counter/error/custom,
  threshold warning/critical, dan tombol **Test OID**
  (`/api/switch-audit/test-oid`). Override lokal di
  `db/switch_audit_oids.json`; default di `src/config/switch_audit_oids.js`.
- **Parsing registry** — menambah/mengubah parser dinamis (file `.js` di
  `src/parsers/`); menu Parsing menampilkan semua entri dengan pagination
  (default 50 baris per halaman) dan pencarian template pada modal Data Source.
- **Dropdown pencarian template parsing** — combobox pada modal Tambah/Edit
  Data Source mencari nama parser, kategori, nama file, dan id parser; nilai
  `<select id="dataSourceTemplate">` tetap dipertahankan untuk kompatibilitas.
- **Picker lokasi sensor** ("Pick from Map") dan pewarisan koordinat dari
  peralatan induk.
- **CRUD user** dengan role `superadmin`, `admin`, `teknisi`, `user`
  (password di-hash; lihat `db/database.js`).

Test terkait: `tests/unit/config_network_utils.test.js`,
`tests/unit/core_utils.test.js`, `tests/unit/switch_audit.test.js`.

## 4. Sinkronisasi Pusat ↔ Cabang

- `src/utils/syncManager.js` (`SyncManager.pushConfigToBranches`) mengirim
  perubahan konfigurasi dari node pusat (`IS_CENTRAL=true` / `IS_PUSAT=true`)
  ke seluruh cabang di `db/airport_config.json` (`ipBranch`) melalui
  `POST http://{ipBranch}:3100/api/sync/config` dengan header
  `X-Sync-Token: ARIFIN-SYNC-2026`.
- Tipe konfigurasi yang disinkronkan: `equipment`, `airports`, `parsers`,
  `auth`, `limitations`, `templates`, `users`, `sup-category`.
- Di sisi cabang, `/api/sync/config` menulis file konfigurasi lalu menjadwalkan
  restart PM2 (`monitoring-arifin`, `monitoring-collector`,
  `monitoring-processor`).
- Sinkronisasi manual limitasi: `POST /api/limitations/push-to-branches`
  (role `superadmin`/`admin`/`user_pusat`) yang mengembalikan status per
  cabang.
- Sinkronisasi balik cabang → pusat: `pushSyncToTOC`
  (`src/utils/syncTOC.ts`, URL `TOC_API_URL`) dan publikasi pesan EMS.
- Endpoint sinkronisasi alat terpilih: `POST /api/equipment/sync-to-pusat`.

Test terkait: `tests/unit/ems_sync_queue.test.js` (SyncManager dengan fetch
mock), `tests/unit/message_bus_activity.test.js`.

## 5. Activity Log (SNMP Trap & Syslog)

- Listener UDP di `src/services/activity_listener.js`:
  - SNMP trap port `SNMP_TRAP_PORT` (default 162), mendukung v1/v2
    (`linkUp`, `linkDown`, `authenticationFailure`, `coldStart`, `warmStart`,
    `egpNeighborLoss`, enterprise-specific);
  - Syslog port `SYSLOG_PORT` (default 514), mendukung RFC 3164 dan RFC 5424
    dengan pemetaan severity PRI + eskalasi kata kunci gangguan.
- Penyimpanan `src/services/activity_store.js`:
  - ring buffer maksimal 5000 event;
  - dedupe event identik dalam 15 detik (`count++`, severity tertinggi);
  - persistensi debounce ke `db/switch_activity_log.json` (path dapat diubah
    lewat `SWITCH_ACTIVITY_LOG_PATH`);
  - query filter `type`, `severity`, `source_ip`, `since`, `q` dan pagination
    `limit`/`offset`.
- Aktivasi listener: `ACTIVITY_LISTENER_ENABLED`; publish ke pusat:
  `ACTIVITY_PUBLISH_ENABLED` (message `equipment.activity.received` ke queue
  kategori alat, payload mengikuti `Dokumentasi/message-topology.md`).
- API: `GET /api/switch-audit/events`, `DELETE /api/switch-audit/events`,
  `GET /api/switch-audit/events/status`.
- UI: tab **Activity Log** di Switch Audit (filter tipe/severity/sumber,
  detail event, tombol bersihkan, auto-refresh).

Test terkait: `tests/unit/activity_log.test.js`,
`tests/unit/message_bus_activity.test.js`.

## 6. Switch Audit

- Parser `src/parsers/snmp_network_basic.js` membaca SNMP v2c switch
  (IF-MIB, HOST-RESOURCES-MIB, ENTITY-SENSOR-MIB, Alcatel enterprise MIB,
  OID counter paket & CRC/alignment) dan memanggil
  `computeSwitchAudit` (`src/parsers/switch_audit_engine.js`).
- Engine menghitung:
  - `health_score` (`Normal`, `Peringatan`, `Kritis`) dari temuan;
  - total/active/down/flapping/error interface;
  - total in/out bps + format `bps/Kbps/Mbps/Gbps` dengan penanganan counter
    wrap 32-bit/64-bit;
  - delta error/discard, deteksi flapping, temuan admin-down/oper-down,
    suhu/CPU/RAM, PSU/fan/stack, custom OID threshold;
  - `extra_metrics.interface_oids` dan `extra_metrics.custom`.
- Konfigurasi OID dinamis (`src/config/switch_audit_oids.js`): default
  counter unicast/multicast/broadcast, CRC/alignment, frame-too-long, symbol
  error; dapat ditambah via UI/`extra_config.switchAuditOids`.
- Data audit ikut terkirim ke pusat di
  `equipment.telemetry.received` (`data.audit_switch`, `data.extra_metrics`).
- `deepMerge` / `dashifyTelemetry` di `src/services/equipment.js` menjaga
  struktur objek nested saat perangkat disconnect dan memulihkannya saat
  online kembali.
- UI: `public/audit/switch_audit.js`, `public/switch-audit-config.js`.

Test terkait: `tests/unit/switch_audit.test.js`,
`tests/unit/snmp_network_parser.test.js`, `tests/unit/core_utils.test.js`.

## 7. Server Audit (PC / Server / Aplikasi)

- Engine `src/parsers/server_audit_engine.js`:
  - pencocokan proses/service terhadap watchlist (exact, prefix, wildcard `*`,
    pathContains, case-insensitive);
  - status aplikasi `BERJALAN`, `MATI`, `PERLU DICEK` (proses `notRunnable`,
    jumlah instance tidak sesuai `expectedCount`, cek opsional TCP port/HTTP
    health check);
  - deteksi proses tak terdaftar (aplikasi non-sistem) dan proses dengan CPU
    tinggi;
  - evaluasi resource CPU/RAM/Disk, UCD process error, temuan
    critical/warning;
  - health score `Normal` / `Peringatan` / `Kritis` beserta skor numerik;
  - tren CPU & memori per aplikasi (ring buffer in-memory).
- Konfigurasi OID/threshold di `src/config/server_audit_config.js`.
- API watchlist: `GET/POST /api/server-audit/watchlist`.
- UI: `public/audit/server_audit.js`.

Test terkait: `tests/unit/server_audit.test.js`.

## 8. Radar RASS (Radar Health & Miss-Data Analyzer)

- Engine `src/parsers/radar_rass_engine.js` menganalisis stream ASTERIX:
  - CAT034: north marker, scan period/jitter, missing sector, scan gap,
    system fault;
  - CAT048: jumlah plot, validitas Mode-A/C, coverage per 16 sektor
    (22,5°), range per ketinggian, Probability of Detection (Pd), dropout
    target;
  - ring buffer insiden (maksimal 100) dan rekomendasi otomatis.
- Data disajikan pada UI audit radar (`public/audit/radar_audit.js`).

Test terkait: `tests/unit/radar_rass.test.js`.

## 9. Network Tools

- **Interface Stats** — `/api/network/interfaces`, `/ifstats`, `/stats`,
  `/local-info`, `/system-info`, `/arp-table`, `/discover-devices`,
  `/discover-snmp` (`src/network/monitor.js`).
- **Packet Sniffer** — `/api/network/sniffer/start|stop|clear|packets|stats`
  dan export `/api/sniffer/export?format=json|csv` (`src/network/sniffer.js`).
- **TCP Analyzer** — `/api/network/tcp-test` (tes koneksi gateway/device dan
  validasi sync marker) serta `/api/network/tcp-scan` (`src/network/tcp-tester.ts`).
- **SNMP Tools** — `/api/network/snmp-get`, `/api/network/snmp-walk`,
  `/api/network/snmp-oid-catalog` (katalog OID dengan enrich nama/label/unit),
  `/api/snmp/test`, `/api/snmp/data/:id`.
- **Ping Tool** — `/api/ping/start|stop|status|results`, ping peralatan
  `/api/equipment/:id/ping` (multi-tier), ping manual `/api/equipment/ping`,
  `/api/network/ping`.
- **Capture interface otomatis** — `src/network/capture-interface.js`:
  prioritas subnet IP perangkat → default route → NIC aktif (wired
  diprioritaskan), validasi manual override, ekstraksi payload TCP dari frame
  Ethernet/VLAN/IPv4/IPv6/SLL, parser streaming output `tcpdump -xx`, dan
  fallback bila daftar interface tidak terbaca.
- **Proxy API** — `POST /api/proxy` untuk pull API peralatan/universal API.
- **Utils** — `GET /api/utils/ping`, `GET /api/utils/list-files` (dibatasi
  dalam root proyek).

Test terkait: `tests/unit/capture_interface.test.js`,
`tests/unit/snmp_catalog_sensor.test.js`, `tests/unit/config_network_utils.test.js`.

## 10. Parser Multi-Protokol

Daftar lengkap dan detail field ada di [PARSER.md](./PARSER.md). Ringkasnya:

- **ASTERIX** — CAT048 radar MSSR (`asterix_radar.js`), CAT021 ADS-B
  (`asterix_adsb.js`), parser generik CAT10/CAT21 (`asterix.js`,
  `asterix_parser.js`).
- **ILS** — Thales 421 LLZ/GP (Executive & Standby, mode PASSIVE/ACTIVE,
  heartbeat, PSU), Normac LLZ/GP/MM (frame HDLC 44 byte), Mophien PMDT
  LLZ/GP/T-DME (frame STX/ETX + CRC + unmask, register bulk).
- **DVOR/DME** — Maru 220 (section SOH/STX/TAG/ETX, mode PASSIVE/ACTIVE),
  Maru 310/320 (header HEX + payload 0x7A), DVOR/DME Mopah binary.
- **VHF** — Park Air T6TV WebSocket (HTML pane parser) dan T6TV SNMP
  (collector EventEmitter), MARC/RSE (SLIP, CRC-16/CCITT, packet builder,
  decoder T6 reply, shared TCP client), MARC PAE.
- **Power/Modbus** — PM5560 (`float32` + perhitungan PF, rata-rata tegangan,
  sanity bound), PM5350, Diris A20 (frame RTU + CRC16, int32 BE), DSE7320
  (GenComm), Datakom D700 (single FC03 8 register), ioLogik 4000 (discrete
  input + mapping dinamis), Temp/Humidity Modbus, SmartLink Acti9 (bitmask
  channel).
- **SNMP** — `snmp_system.js`, `snmp_network_basic.js`, `snmp_host_resources.js`,
  `ups_netagent_snmp.js`, `vhf_t6tv_snmp.js`.
- **Lainnya** — RCMS (binary/tag/hex), Universal API (HTTP pull + JSON path),
  OTE DTR100 (frame STX/length/ID), parser JSON dinamis.
- **Parser Factory** (`src/parsers/factory.js`) memilih parser berdasarkan
  `connection_type`/`protocol`, `parser_file`/`files` (hanya basename `.js`,
  mencegah path traversal), atau ID `custom_*` dari registry.
- Fitur **Parser Test** (`POST /api/parser/test` dan halaman
  `public/parser-test.html`) menjalankan parser terhadap sample data.

Test terkait: `tests/unit/parsers_*.test.js`.

## 11. Messaging EMS / Solace (AMQP 1.0)

- Konfigurasi koneksi Solace di `src/connection/ems.js` (membaca env
  `RABBITMQ_*` / `EMS_*` dan `db/branch_profile.json` /
  `db/airport_config.json`).
- Fungsi: `connect()` dengan timeout dan backoff reconnect
  (`EMS_RETRY_BACKOFF_MS`, `EMS_MAX_BACKOFF_MS`, pembersihan socket half-open),
  `publishMessage`, `publishCategorizedEvent`, `publishByCategory`,
  `produceInternalMessage`, `normalizeSiteId`, `resolveQueue`,
  `buildMessageEnvelope`, `isEmsEnabled`.
- Topologi pesan (`Dokumentasi/message-topology.md`):
  - EVENT: `equipment.telemetry.received`, `equipment.status.changed`,
    `configuration.threshold.applied/failed`, `branch.heartbeat.sent`;
  - COMMAND: `configuration.threshold.apply`;
  - REQUEST/RESPONSE: `equipment.snapshot.requested/responded`;
  - Activity: `equipment.activity.received`.
- Queue kategori: `Q.COM`, `Q.NAV`, `Q.SUR`, `Q.DAT`, `Q.SUP`; command
  `CMD.CONFIG.<SITE>`, `CMD.COLLECTOR.<SITE>`; request/response
  `REQ.EQUIPMENT.<SITE>`, `RSP.EQUIPMENT`.
- `src/services/message_bus.js` membentuk payload telemetri, status, threshold,
  snapshot, konfigurasi, dan activity; `src/services/heartbeat.js` mengirim
  heartbeat cabang tiap 60 detik; `src/services/command_consumer.js` memproses
  command dari pusat; `src/services/queue*` menangani antrean event raw
  (file-based queue dengan TTL & limit).

![Topologi pesan EMS Solace](images/topologi-pesan.svg)

*Gambar 5. Pemetaan pesan cabang ↔ Solace ↔ pusat, termasuk activity log, command/request, dan sinkronisasi konfigurasi HTTP.*

Test terkait: `tests/unit/ems_sync_queue.test.js`,
`tests/unit/message_bus_activity.test.js`.

## 12. Pipeline Collector & Processor

- Entry `src/server.ts` dengan role:
  - `SERVICE_ROLE=all|web|collector|processor`;
  - `PIPELINE_MODE=inline|split`.
- `src/collector.ts` + `src/connection/manager.js` + `src/scheduler/collector.js`
  mengumpulkan data peralatan (TCP/UDP/SNMP/Modbus/HTTP) dan parser.
- `src/services/network_listener.js` mengelola listener modular per source,
  polling/stream, watchdog data basi (`SNIFFER_STALE_MS`), status gate
  (`SourceStatusGate`), serta evaluasi limitasi (`getLimitsCached`,
  `limitMatchesKey`).
- `src/processor.ts` + `src/services/queued_data_processor.js` +
  `src/services/raw_event_queue.js` memproses event dalam mode split
  (pending → processing → ack/release/fail, cleanup TTL, batas `maxPending`).
- `src/services/source_status_gate.js` menahan transisi Disconnect/Offline
  sampai beberapa kegagalan beruntun dan membatasi log/heartbeat.
- `src/services/equipment.js` (`EquipmentService`) mengatur pengambilan data,
  parsing, penyimpanan log, publikasi telemetri, cache telemetry, dan
  `deepMerge`/`dashifyTelemetry`.
- Watchdog server setiap 60 detik dan periodic telemetry sync ke pusat.
- `src/network/tcp-tester.ts` dan `src/network/monitor.js` untuk tools jaringan.

Test terkait: `tests/unit/core_utils.test.js`,
`tests/unit/ems_sync_queue.test.js`, `tests/unit/parsers_nav.test.js`.

## 13. Keamanan & Deployment

- Password user di-hash; login menghasilkan token sesi
  (`session-{role}-{username}-{timestamp}`). Catatan: pada `src/server.ts`
  saat ini middleware `authenticate` dan `authorize` di-bypass (selalu
  `superadmin`) atas permintaan operator; role tetap didefinisikan di route.
- Endpoint sinkronisasi cabang memvalidasi header `X-Sync-Token`.
- Path traversal dicegah pada dynamic parser loading (`path.basename`, hanya
  `.js`) dan `/api/utils/list-files` (dibatasi `process.cwd()`).
- `.env` dan file runtime sensitif tidak di-commit (`.gitignore`): `db/*.json`
  tertentu di-ignore, kredensial hanya di `.env`/`branch_profile.json` lokal.
- Deployment: Bun (>=1.4), PM2 (`ecosystem.config.js`,
  `ecosystem.windows.config.js`, `ecosystem.split.windows.config.js`);
  konfigurasi `IS_CENTRAL`, `SITE_ID`, `RABBITMQ_*`, `EMS_*`,
  `ACTIVITY_LISTENER_ENABLED`, `ACTIVITY_PUBLISH_ENABLED`, `SERVICE_ROLE`,
  `PIPELINE_MODE`, `PORT`.
- Dokumentasi tambahan di `Dokumentasi/` (message topology, panduan capture
  ILS Mophien, reverse engineering Thales LLZ, keunggulan parser).


---


# Arsitektur Aplikasi

<!-- ARSITEKTUR.md -->


## Ringkasan

![Arsitektur Monitoring ARIFIN](images/arsitektur-overview.svg)

*Gambar 2. Lapisan frontend, HTTP server, service/engine, storage lokal, dan sistem eksternal.*

Monitoring ARIFIN adalah aplikasi full-stack berbasis **Bun + ElysiaJS** untuk
memantau peralatan navigasi/komunikasi penerbangan. Aplikasi dapat berjalan
sebagai satu proses (`all`) atau dipisah menjadi `web`, `collector`, dan
`processor` dengan pipeline `inline` atau `split`.

```
┌───────────────────────────────────────────────────────────────────────────┐
│                           Browser / Dashboard                             │
│  public/index.html, app.js, enhancements.js, audit/*, configure-app.js   │
└───────────────┬───────────────────────────────────────────┬───────────────┘
                │ HTTP REST                                 │ WebSocket
                ▼                                           ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                         src/server.ts (ElysiaJS)                          │
│  Static plugin, API routes, error handler, service initializer            │
│  - Config CRUD (db/database.js)                                           │
│  - Sync pusat↔cabang (SyncManager, /api/sync/config, syncTOC)             │
│  - Network tools (monitor, sniffer, tcp-tester, SNMP)                     │
│  - Audit API (switch, server, radar, activity log)                        │
└───────┬───────────────────────┬─────────────────────────┬─────────────────┘
        │                       │                         │
        ▼                       ▼                         ▼
┌───────────────┐     ┌───────────────────┐     ┌──────────────────────────┐
│ Collector     │     │ Processor         │     │ Messaging / EMS          │
│ collector.ts  │     │ processor.ts      │     │ connection/ems.js        │
│ scheduler/    │     │ queued_data_      │     │ services/message_bus.js  │
│ connection/   │     │ processor.js      │     │ services/command_        │
│ network_      │     │ raw_event_queue.js│     │ consumer.js, heartbeat.js│
│ listener.js   │     │ equipment.js      │     │ Solace AMQP 1.0          │
└───────┬───────┘     └─────────┬─────────┘     └────────────┬─────────────┘
        │                       │                            │
        ▼                       ▼                            ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Parser & Engine (src/parsers/*)                                           │
│ ASTERIX, ILS (Thales/Normac/Mophien), DVOR/DME, VHF, Modbus, SNMP,        │
│ Switch Audit, Server Audit, Radar RASS                                   │
└───────────────────────────────────────────────────────────────────────────┘
        │
        ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Storage lokal                                                             │
│ db/*.json (konfigurasi & registry), db/database.js (logger/query),        │
│ data/{YYYY-MM}/{DD}/*.log (fileLogger), data/raw-queue/* (queue split)    │
│ db/switch_activity_log.json (activity), db/switch_audit_oids.json         │
└───────────────────────────────────────────────────────────────────────────┘
```

## Struktur Direktori

| Path | Peran |
| --- | --- |
| `src/server.ts` | Entry point HTTP + inisialisasi service, scheduler, route Elysia. |
| `src/collector.ts`, `src/processor.ts`, `src/web.ts` | Entry point per role runtime. |
| `src/parsers/` | Semua parser protokol dan engine audit (`switch_audit_engine.js`, `server_audit_engine.js`, `radar_rass_engine.js`, `factory.js`). |
| `src/services/` | `equipment.js`, `network_listener.js`, `message_bus.js`, `activity_listener.js`, `activity_store.js`, `command_consumer.js`, `heartbeat.js`, `raw_event_queue.js`, `queued_data_processor.js`, `source_status_gate.js`, `template.js`. |
| `src/connection/` | Koneksi EMS Solace (`ems.js`), connection manager, T6TV connector. |
| `src/network/` | Monitor interface, SNMP/ping/discovery, packet sniffer, TCP tester, capture interface helper. |
| `src/utils/` | `thresholdEvaluator.js`, `ping_status_cache.js`, `snmp_oid_catalog.js`, `syncManager.js`, `syncTOC.ts`, `fileLogger.js`, `modbus_wrapper.js`, `network.ts`. |
| `src/config/` | Threshold/OID audit switch & server, konfigurasi OID switch audit dinamis. |
| `db/` | Konfigurasi JSON (`equipment_config.json`, `airport_config.json`, `branch_profile.json`, `limitation_config.json`, `equipment_parsing_config.json`, `templates_config.json`, `sup_category.json`, `users_config.json`, `snmp_oid_catalog.json`, `server_watchlist_config.json`) + file runtime yang di-ignore git. |
| `public/` | Frontend statis (dashboard, konfigurasi, audit, SNMP monitor, parser test). |
| `tests/unit/` | Unit test Bun (`bun:test`). Test/script lama berada di root repo dan `scripts/`. |
| `docs/` | Dokumentasi fitur, arsitektur, API, parser, dan pengujian. |
| `Dokumentasi/` | Dokumen analisis/topologi/panduan operasional tambahan. |
| `simulators/` | Simulator SNMP untuk pengujian lokal. |

## Runtime Role & Env Penting

| Env | Default | Fungsi |
| --- | --- | --- |
| `PORT` | `3100` | Port HTTP Elysia. |
| `SERVICE_ROLE` | `all` | `all` / `web` / `collector` / `processor`. |
| `PIPELINE_MODE` | `inline` | `inline` atau `split` (pakai `RawEventQueue`). |
| `DATABASE_URL` / konfigurasi DB | lihat `.env.example` | Konfigurasi PostgreSQL bila digunakan oleh modul DB. |
| `IS_CENTRAL` / `IS_PUSAT` | - | Mengaktifkan push konfigurasi dari pusat ke cabang. |
| `SITE_ID` / `AIRPORT_SITE_ID` | profil cabang/`UNKNOWN` | Identitas site pada pesan EMS. |
| `EMS_ENABLED` | `true` | Menyalakan/mematikan koneksi EMS. |
| `RABBITMQ_HOST`, `RABBITMQ_PORT`, `RABBITMQ_USERNAME`, `RABBITMQ_PASSWORD` | dari profil | Kredensial Solace (nama env dipertahankan kompatibilitas). |
| `EMS_PUBLISH_TIMEOUT_MS`, `EMS_RETRY_BACKOFF_MS`, `EMS_MAX_BACKOFF_MS` | `5000`, `15000`, `60000` | Timeout & backoff reconnect EMS. |
| `ACTIVITY_LISTENER_ENABLED` | `true` | Menyalakan listener SNMP trap & syslog UDP. |
| `SNMP_TRAP_PORT`, `SYSLOG_PORT` | `162`, `514` | Port listener activity. |
| `ACTIVITY_PUBLISH_ENABLED` | `true` | Publish event activity baru ke pusat. |
| `SWITCH_ACTIVITY_LOG_PATH`, `SWITCH_AUDIT_OIDS_PATH` | file di `db/` | Override path penyimpanan (berguna untuk test). |
| `FAIL_COUNT_TO_DISCONNECT`, `RECOVERY_COUNT_TO_NORMAL`, `DISCONNECT_REPEAT_INTERVAL_MS`, `LOG_THROTTLE_MS` | lihat `source_status_gate.js` | Pengaturan status gate. |
| `SNIFFER_STALE_MS` | `60000` | Watchdog data basi sniffer Mophien. |
| `STARTUP_WATCHDOG_GRACE_MS` | `180000` | Grace period watchdog saat startup. |
| `TOC_API_URL` | `http://localhost:3000/api/sync/config` | Endpoint sinkronisasi balik ke pusat. |

## Alur Data Utama

![Alur data real-time](images/alur-data.svg)

*Gambar 3. Alur dari peralatan → collector/listener → parser → evaluasi threshold/status → dashboard, log, dan EMS/pusat.*

1. **Konfigurasi** dibaca/ditulis `db/database.js` ke file JSON di `db/`.
   Setiap perubahan memicu `setConfigUpdateHook` → `SyncManager.pushConfigToBranches`
   (bila node pusat) dan reload `network_listener` untuk tipe `auth`,
   `parsers`, `equipment`.
2. **Collector** membaca daftar equipment + data source + template parser,
   membuka koneksi (TCP/UDP/SNMP/Modbus/HTTP), memanggil
   `ParserFactory.createParser`, lalu menyimpan hasil.
3. **Parser** mengembalikan objek `{ success, data, status, alarms, warnings,
   triggeredParams, timestamp }`. Engine khusus (Switch Audit, Server Audit,
   Radar RASS) memperkaya hasil sebelum disimpan/dikirim.
4. **Evaluasi threshold** memakai `thresholdEvaluator.checkThreshold` dan rule
   limitasi per parser (`target_parsers`) di `network_listener`/`database`.
   Status per source digabung dengan `aggregateSourceStatuses`.
5. **Status basi** ditentukan `ping_status_cache`: source dengan data basi
   menjadi `Offline` jika ping terakhir hidup, atau `Disconnect` jika gagal.
6. **Penyimpanan**:
   - log data ke `FileLogger` (JSON Lines per hari/peralatan);
   - telemetry cache in-memory dan `db/equipment_logs.json`;
   - Activity Log di `db/switch_activity_log.json`;
   - queue raw event di `data/raw-queue/{pending,processing,failed}` untuk
     mode split.
7. **Publikasi EMS** lewat `message_bus.js` → `ems.js` ke queue Solace
   (`Q.COM/NAV/SUR/DAT/SUP`, `EVT.*`, `CMD.*`, `REQ.*`, `RSP.*`), dengan
   throttle delta-sync (default 60 detik; asterix default hard limit 1 detik
   dan dapat diatur `emsAsterixIntervalMs` di `branch_profile.json`).
8. **Watchdog & cleanup** di `server.ts`: watchdog 60 detik, cleanup log
   harian 00:00 UTC, pembersihan cache SNMP per jam, periodic telemetry sync.

## Message Topology (Ringkas)

| Pattern | Message | Queue |
| --- | --- | --- |
| EVENT | `equipment.telemetry.received` | `Q.COM/NAV/SUR/DAT/SUP` |
| EVENT | `equipment.status.changed` | `Q.COM/NAV/SUR/DAT/SUP` |
| EVENT | `equipment.activity.received` | `Q.COM/NAV/SUR/DAT/SUP` |
| EVENT | `configuration.threshold.applied` / `failed` | `EVT.CONFIG.RESULT` |
| COMMAND | `configuration.threshold.apply` | `CMD.CONFIG.<SITE_ID>` |
| REQUEST | `equipment.snapshot.requested` | `REQ.EQUIPMENT.<SITE_ID>` |
| RESPONSE | `equipment.snapshot.responded` | `RSP.EQUIPMENT` |
| EVENT | `branch.heartbeat.sent` | `Q.BRANCH.HEARTBEAT` |

Detail kontrak payload ada di `Dokumentasi/message-topology.md`.

## Konfigurasi & Data Runtime

- File konfigurasi versioned di repo: `db/equipment_parsing_config.json`,
  `db/limitation_config.json`, `db/snmp_oid_catalog.json`,
  `db/sup_category.json`, `db/templates_config.json`, `db/airport_config.json`,
  `db/branch_profile.json` (sebagian di-ignore dan spesifik site).
- File runtime (tidak di-commit): `db/*.db`, `db/*.sqlite*`, `logs/`,
  `db/switch_activity_log.json`, `db/switch_audit_oids.json`,
  `data/ipc_state.json`, `.env`.
- `db/database.js` menyediakan operasi CRUD, query log, agregasi status,
  pembacaan/penulisan JSON dengan lock, serta hook update konfigurasi.


---


# Katalog API HTTP

<!-- API.md -->


Semua route didefinisikan di `src/server.ts` (ElysiaJS, default port `3100`).
Catatan autentikasi: saat ini middleware `authenticate`/`authorize` di
`src/server.ts` di-bypass (selalu dianggap `superadmin`) atas permintaan
operator. Kolom **Role** di bawah mencatat role yang dideklarasikan pada route
untuk referensi bila bypass diaktifkan kembali.

## Umum & Static

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/` , `/index.html` | Halaman dashboard (`public/index.html`). |
| GET | `/favicon.ico` | Favicon/icon. |
| GET | `/api/test-chain` | Smoke test router. |
| GET | `/health` | Status runtime, role, pipeline mode, uptime, status EMS, statistik queue, memori. |
| POST | `/api/sync/config` | Endpoint penerima sinkronisasi cabang. Wajib header `X-Sync-Token: ARIFIN-SYNC-2026`; body `{ configType, payload }`; `configType` ∈ `equipment, airports, parsers, auth, limitations, templates, users, sup-category`. |
| POST | `/api/proxy` | Proxy HTTP GET/JSON ke URL eksternal (timeout 10 detik). Body `{ url, method, headers }`. |

## Autentikasi & User Management

| Method | Path | Keterangan |
| --- | --- | --- |
| POST | `/api/login` | Body `{ username, password }`; mengembalikan `token`, `user`. |
| POST | `/api/register` | Registrasi user baru dengan role `user`. |
| GET | `/api/users` | Daftar user (role: superadmin/admin). |
| POST | `/api/users` | Tambah user (superadmin). |
| PUT | `/api/users/:id` | Ubah user (superadmin). |
| DELETE | `/api/users/:id` | Hapus user (superadmin). |

## Dashboard & Equipment

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/equipment/stats` | Ringkasan status peralatan (`total`, `normal`, `warning`, `alert`, `offline`, `disconnect`, `byCategory`). |
| GET | `/api/airports` | Daftar bandara + status agregat & jumlah peralatan aktif. |
| GET | `/api/branches` | Alias daftar bandara (`getAllAirports`). |
| GET | `/api/equipment` | Query: `branchId`, `category`, `isActive` (`all`/`false`/true), `page`, `limit`, `includeData`. |
| GET | `/api/equipment/logs` | Query: `equipmentId`, `source`, `from`, `to`, `page`, `limit`. |
| GET | `/api/equipment/:id` | Detail peralatan + config, komponen, limitasi, template. |
| POST | `/api/equipment` | Tambah peralatan (role superadmin/admin/user_pusat/teknisi_cabang). |
| PUT | `/api/equipment/:id` | Ubah peralatan. |
| DELETE | `/api/equipment/remove/:id` | Hapus peralatan beserta data source-nya. |
| GET | `/api/equipment/discover-marc` | Query `ip`, `port` (default 950), `rse_range` (`1-100`). |
| GET | `/api/equipment/:id/ping` | Ping multi-tier peralatan. |
| POST | `/api/equipment/ping` | Ping manual body `{ ip }`. |
| GET | `/api/equipment/:id/chart/aggregated` | Query `tf=60m|24h|7d|30d|1y`; data grafik dari file log. |
| GET | `/api/history-logs` | Query `page`, `limit`, `search`, `startDate`, `endDate`; pencarian log file. |

## Ping Tool

| Method | Path | Keterangan |
| --- | --- | --- |
| POST | `/api/ping/start` | Body `{ ip, interval }` (interval 1–60 detik); menjalankan ping berkala. |
| POST | `/api/ping/stop` | Menghentikan ping aktif. |
| GET | `/api/ping/status` | Status & hasil ping aktif. |
| GET | `/api/ping/results` | Hasil ping aktif. |

## Master Data & Konfigurasi

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/parsing-configs`, `/api/snmp/templates` | Daftar registry parser/template. |
| GET | `/api/parsing-configs/:id` | Detail parser/template. |
| POST | `/api/parser/test` | Body `{ connectionType, parserConfig, sampleData }` → hasil parse. |
| GET | `/api/templates`, `/api/templates/:id` | Daftar/detail template SNMP. |
| POST/PUT/DELETE | `/api/templates`, `/api/templates/:id` | CRUD template SNMP (role superadmin/admin/user_pusat). |
| GET | `/api/sup-categories`, `/api/sup-categories/:category` | Daftar sup kategori / per kategori. |
| PUT | `/api/sup-categories/:category` | Update sub kategori. |
| GET | `/api/otentication/:equipmentId` | Data source/otentikasi peralatan. |
| POST | `/api/otentication` | Tambah data source. |
| DELETE | `/api/otentication/:equipmentId` | Hapus data source peralatan. |
| GET | `/api/limitations/:equipmentId` | Limitasi yang berlaku untuk peralatan. |
| PUT | `/api/limitations` | Update limitasi. |
| POST | `/api/limitations/push-to-branches` | Kirim ulang seluruh limitasi ke cabang (role superadmin/admin/user_pusat). |
| GET | `/api/airports/:id` | Detail bandara. |
| POST/PUT/DELETE | `/api/airports`, `/api/airports/:id` | CRUD bandara (role sesuai route). |
| GET | `/api/airports/gateway-status?airportId=` | Cek ping gateway (`ipBranch`). |
| GET | `/api/config/limitations` | Publik: seluruh limitasi. |
| GET | `/api/config/authentications` | Publik: seluruh data source. |
| GET | `/api/config/parsings` | Publik: seluruh parsing config. |
| GET | `/api/config/categories` | Publik: kategori. |
| GET | `/api/config/sup-categories` | Publik: sup kategori. |
| GET/PUT | `/api/config/branch-profile` | Baca/ubah profil cabang. |
| POST/PUT/DELETE | `/api/config/limitations`, `/api/config/limitations/:id` | CRUD limitasi (role superadmin/admin). |
| POST/PUT/DELETE | `/api/config/authentications`, `/api/config/authentications/:id` | CRUD data source. |
| POST/PUT/DELETE | `/api/config/parsings`, `/api/config/parsings/:id` | CRUD parsing config. |
| POST/DELETE | `/api/config/sup-categories`, `/api/config/sup-categories/:id` | Tambah/hapus sup kategori. |

## Threshold & Messaging

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/equipment/:id/thresholds` | Daftar threshold peralatan. |
| POST | `/api/equipment/:id/thresholds` | Tambah threshold; publish `configuration.threshold.applied`/`failed`. |
| PUT | `/api/equipment/:id/thresholds/:thresholdId` | Ubah threshold; publish hasil. |
| DELETE | `/api/equipment/:id/thresholds/:thresholdId` | Hapus threshold. |
| POST | `/api/messaging/threshold/apply` | Publish command `configuration.threshold.apply`; opsional `applyLocally`. |
| POST | `/api/messaging/equipment-snapshot/request` | Publish request snapshot & opsional respons inline. |
| POST | `/api/equipment/sync-to-pusat` | Body `{ equipmentIds: [] }`; publish batch konfigurasi alat ke pusat. |

## Network Tools

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/network/interfaces` | Daftar interface jaringan. |
| GET | `/api/network/ifstats` | Interface + statistik lalu lintas. |
| GET | `/api/network/stats` | Statistik jaringan. |
| GET | `/api/network/snmp-oid-catalog` | Query `profile` opsional; katalog OID. |
| POST | `/api/network/ping` | Body `{ host, count }`. |
| GET | `/api/network/sniffer/packets` | Query filter paket sniffer. |
| GET | `/api/network/sniffer/stats` | Statistik sniffer. |
| POST | `/api/network/sniffer/start` | Body `{ interface }`. |
| POST | `/api/network/sniffer/stop` | Stop capture. |
| POST | `/api/network/sniffer/clear` | Bersihkan buffer paket. |
| GET | `/api/network/local-info` | Info jaringan lokal. |
| GET | `/api/network/system-info` | Info sistem jaringan. |
| GET | `/api/network/arp-table` | ARP table. |
| GET | `/api/network/discover-devices` | Discovery perangkat jaringan. |
| GET | `/api/network/discover-snmp?community=` | Discovery perangkat SNMP. |
| POST | `/api/network/tcp-test` | Body `{ gatewayIp, deviceIp, port, syncMarker }`. |
| POST | `/api/network/tcp-scan` | Body `{ deviceIp, startPort, endPort }`. |
| POST | `/api/network/snmp-get` | Body `{ ip, port, community, version, oid }`. |
| POST | `/api/network/snmp-walk` | Body permintaan SNMP walk (lihat `server.ts`). |
| GET | `/api/sniffer/export?format=json|csv` | Export paket sniffer. |
| POST | `/api/snmp/test` | Legacy test SNMP GET. |
| GET | `/api/snmp/data/:id` | Ambil data SNMP peralatan (cache fallback). |

## Audit Switch & Activity Log

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/switch-audit/config` | Konfigurasi efektif + default OID switch audit. |
| PUT | `/api/switch-audit/config` | Simpan konfigurasi OID/threshold. |
| DELETE | `/api/switch-audit/config` | Reset ke default. |
| POST | `/api/switch-audit/test-oid` | Body `{ source_id, oid }`; snmpwalk subtree OID pada data source. |
| GET | `/api/switch-audit/events` | Query `limit`, `offset`, `type`, `severity`, `source_ip`, `since`, `q`; menyertakan status listener. |
| DELETE | `/api/switch-audit/events` | Bersihkan Activity Log. |
| GET | `/api/switch-audit/events/status` | Status listener activity (enabled, port, jumlah event). |

## Server Audit & System

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/server-audit/watchlist` | Query `host` opsional; baca `db/server_watchlist_config.json`. |
| POST | `/api/server-audit/watchlist` | Body `{ host, apps: [] }`; perbarui watchlist host. |
| POST | `/api/system/hard-reset` | Body `{ password }` (`smart1234`); menjalankan `reset_aplikasi.bat` (Windows). |
| POST | `/api/system/command` | Body `{ command }`; hanya perintah berawalan `pm2 ` (role superadmin/admin). |

## Utils

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/utils/ping` | Health check API utils. |
| GET | `/api/utils/list-files?path=` | Daftar file dalam root proyek (path dibatasi agar tidak keluar `process.cwd()`). |

## Format Respons Error

Error handler global mengembalikan:

```json
{
  "success": false,
  "message": "Pesan error",
  "type": "NamaError"
}
```

Untuk route tidak ditemukan (`NOT_FOUND`) status `404` dengan
`message: "Endpoint NOT_FOUND..."`.


---


# Parser & Protokol

<!-- PARSER.md -->


Semua parser berada di `src/parsers/` dan dipilih oleh
`src/parsers/factory.js` berdasarkan `connection_type`/`protocol`,
`parser_file`/`files` dari registry `db/equipment_parsing_config.json`, atau ID
`custom_*`. Parser mewarisi `BaseParser` (`base.js`) dan umumnya
mengembalikan:

```js
{
  success: true,
  data: { ...parameter... },
  status: 'Normal' | 'Warning' | 'Alarm' | 'Disconnect' | 'Waiting',
  alarms: [], warnings: [], triggeredParams: [],
  timestamp: ISOString
}
```

`BaseParser` menyediakan `extractField` (uint16/int16/uint8/int8/float/ascii/
hex + divisor), `checkAlarms` (lt/gt/eq/ne/lte/gte), `getStatus`, dan
`applyThresholdOverrides`.

## Daftar Parser

| ID / Tipe | File | Protokol & Peralatan | Catatan Utama |
| --- | --- | --- | --- |
| `asterix_radar` | `asterix_radar.js` | ASTERIX CAT048 radar MSSR (UDP multicast) | Target detail multi-record, `I048/200` speed/heading, `I048/130` compound, `I048/250`, `I048/161`, `I048/042`, `I048/170`; ID sintetis `TRK-<track>`/`SQ-<squawk>-<range>`; retensi 30 detik; integrasi Radar RASS. |
| `asterix_adsb` | `asterix_adsb.js` | ASTERIX CAT021 ADS-B (UDP multicast) | Dual edition (0.23/0.26 & 2.1), ICAO/callsign/posisi/altitude/speed/heading/squawk, validasi koordinat Indonesia (lat -20..15, lon 85..155), retensi 30 detik. |
| `asterix` | `asterix.js`, `asterix_parser.js` | Parser ASTERIX generik CAT10/CAT21 | `parseAsterix`, `parseRecord`, helper ICAO/callsign/altitude. |
| `ils_llz_thales421` | `ils_llz_thales421.js` | ILS Localizer Thales 421 (Moxa TCP) | Frame `0x11 0x8D`, layout `0x0C` & legacy, Executive/Standby MON1/MON2, frame terpotong ditahan, mode PASSIVE/ACTIVE polling Standby, heartbeat, alarm gabungan, penanda stale. |
| `ils_gp_thales421` | `ils_gp_thales421.js` | ILS Glide Path Thales 421 (Moxa TCP) | Klasifikasi Executive/Standby berbasis RF/DDM, mirror MON2, PSU subtype `0x1A`, GP Angle, frequency, heartbeat, stale. |
| `ils_llz_normac`, `ils_llz_normac7030` | `ils_llz_normac.js` | ILS LLZ Normarc NM7000 | Frame HDLC `7E 7E 7E` 44 byte, little-endian power/phase, TX main/stby label, trigger polling. |
| `ils_gp_normac`, `ils_gp_normac7030` | `ils_gp_normac.js` | ILS GP Normarc | Frame 44 byte big-endian: `rf_level`, `crs_ddm`, `crs_width_rf`, `clr_ddm`, `crs_sdm`, `gp_angle`, TX label. |
| `ils_mm_normac` | `ils_mm_normac.js` | ILS Middle Marker Normarc | Header `7E7E7E 89 26 00`, MON1/MON2 mod depth/keying/RF level. |
| `ils_mophien_llz` | `ils_mophien_llz.js` | ILS LLZ Mophien PMDT (passive capture) | Frame STX `01 02` + ETX `01 03` + CRC16/AUG-CCITT, masking/unmask, register bulk `0x86`, ident, deteksi frekuensi, koneksi split TCP. |
| `ils_mophien_gp` | `ils_mophien_gp.js` | ILS GP Mophien PMDT | Decode register CL/DS/CLR (DDM/SDM/RF), frekuensi UHF, dual monitor. |
| `dme_mophien_tdme` | `dme_mophien_tdme.js` | DME T-DME Mophien PMDT | Register `0x86` & tag `0x7E`, pulse spacing/duration/rise/decay, tx rate, peak power, VSWR, reply efficiency, MON1/MON2. |
| `dvor_maru_220` | `dvor_maru_220.js` | DVOR Maru 220 (TCP Moxa) | Section `SOH+STX+tag+data+ETX`, tag N1/N2/G1/G2/LC, mode PASSIVE/ACTIVE (polling 5 request), flatten + merge antar chunk. |
| `dme_maru_310_320` | `dme_maru_310_320.js` | DME Maru 310/320 (TCP) | Header HEX 8 byte + payload HEX 122 byte (`0x7A`), unit TXP1/TXP2, MON1/MON2, mode PASSIVE/ACTIVE, 9 poll request. |
| `dvor_maru_binary` | `dvor_maru_binary.js` | DVOR Maru binary (passive) | Skeleton packet SOH/STX/ETX + checksum, cache sensor per cmdId (maks 12), mode PASSIVE. |
| `dme_mopah_binary` | `dme_mopah_binary.js` | DME Mopah binary (passive) | Skeleton serupa DVOR binary dengan field default DME. |
| `vhf_t6tv` | `vhf_t6tv.js` | Park Air T6TV WebSocket | Pane HTML `BIT_STS`, `SYS_SET`, `RADIO_C`, `S_N_M_P`, `AMV_TXS`, `AMV_RXS`, `BIT_ESC`; status Normal/Warning/Alarm; prioritas nilai live `BIT_ESC`. |
| `vhf_t6tv_snmp` | `vhf_t6tv_snmp.js` | Park Air T6TV via SNMP v2c | Collector EventEmitter; OID system/RF/AM voice/BIT escalate; `_buildFlatResult` menghasilkan field yang sama dengan parser WebSocket. |
| `vhf_marc_rse` | `vhf_marc_rse.js` | MARC/RSE binary via Moxa TCP 950 | SLIP framing, CRC-16/CCITT, PacketBuilder, FrameExtractor, decode T6 reply (Settings1/2, TX/RX BITE), shared client per host:port. |
| `marc_pae` | `marc_pae.js` | MARC PAE radio | SLIP/CRC dan decoder T6, multi-radio state; `_internal` diekspor untuk test. |
| `rcms` (alias `tcp`/`udp`) | `rcms.js` | RCMS generic | Mapping byte, hex ASCII, tag format `TAG=VALUE;`, alarm & override threshold. |
| `json` | `factory.js` (JsonParser) | JSON generik | Mapping `json_path` nested/index array, divisor/unit, alarm rule; menerima objek/string/log berisi JSON. |
| `universal_api` | `universal_api.js` | HTTP pull API generik | `fetchApiData` dengan template URL `{ip}`/`{port}`, mapping JSON + group/divisor/unit, `AbortSignal.timeout(10s)`. |
| `snmp_host_resources_01` | `snmp_host_resources.js` | SNMP Host Resources | Parse payload RAM/disk/CPU menjadi status Normal/Warning/Alarm. |
| `snmp_system` | `snmp_system.js` | Server/workstation/switch SNMP | Poll SNMP sistem (CPU/RAM/disk/temperature) dengan fallback CLI, timeout. |
| `snmp_network_basic` | `snmp_network_basic.js` | Switch SNMP v2c | Interface table, counter paket/CRC, custom OID, hardware health, output `audit_switch` melalui `switch_audit_engine`. |
| `ups_netagent_snmp` | `ups_netagent_snmp.js` | UPS NetAgent (RFC 1628) | Poll SNMP chunked, fallback individual, cache data terakhir, timeout. |
| `pm5560_modbus` | `pm5560_modbus.js` | Schneider PM5560 (Modbus TCP) | Frame float 13 byte + TID map, hitung PF dari KW/KVAR, rata-rata VLN/VLL, sanity bound, 24 poll request. |
| `pm5350_modbus` | `pm5350_modbus.js` | Schneider PM5350 | Poll RTU-over-TCP float32, hitung PF, alarm/warning. |
| `diris_a20` | `diris_a20.js` | Socomec Diris A20 | Frame RTU `[addr][03][40][64 data][CRC]`, int32 BE + skala, hitung PF & rata-rata tegangan. |
| `dse7320_modbus` | `dse7320_modbus.js` | Genset DSE7320 via DSE890 | Register GenComm u16/s16/u32, kode sensor tidak terpasang -> `null`, batas error link beruntun. |
| `datakom_d700_modbus` | `datakom_d700_modbus.js` | Genset Datakom D700 | Satu FC03 membaca 8 register sekaligus, scaling, status RUNNING/STANDBY/STOPPED, alarm code. |
| `iologik_modbus` | `iologik_modbus.js` | Moxa ioLogik 4000 | Baca discrete input 48/32/16/8 bit, mapping dinamis per perangkat atau fallback DME/DVOR1/DVOR2, alarm/warning. |
| `temp_humidity_modbus` | `temp_humidity_modbus.js` | Sensor suhu/kelembaban | Coba RTU-over-TCP lalu Modbus TCP murni, validasi suhu -50..150 & kelembaban 0..100, mutex per IP. |
| `smartlink_modbus` | `smartlink_modbus.js` | Acti9 SmartLink OFSD24 | Register `14200 + 40*(ch-1)`, bitmask contact/connected/trip/alarm, status channel, key parameter dinamis. |
| `ote_dtr100` | `ote_dtr100.js` | OTE DTR100 | Frame STX + length + payload + 2 byte, ID parameter (4, 7, 29, 45, 48, 104, dll), VSWR, polling 26 request. |

## Registrasi & Pemilihan Parser

1. `db/equipment_parsing_config.json` adalah registry parser/template untuk UI
   dan dynamic loading (entri `id`, `name`, `category`, `files`).
2. `ParserFactory.createParser(type, config)`:
   - menangani ID `custom_*` dengan memetakan `files` atau nama ke parser
     statis;
   - memuat file dari `config.parser_file`/`config.files` menggunakan
     `path.basename` dan hanya mengizinkan `.js`;
   - fallback ke `switch (moduleName)` untuk tipe statis;
   - mengembalikan `null` untuk tipe tidak dikenal (dan untuk `snmp`, karena
     SNMP ditangani service khusus).
3. `POST /api/parser/test` dan UI `public/parser-test.html` memungkinkan
   pengujian sample data kapan saja.

## Limitasi per Parser

`db/limitation_config.json` berisi rule dengan `target_parsers`, `source`,
batas warning/alarm (`wlv/whv`, `alv/ahv`), dan `value_type`. Keluarga ILS
yang didukung: Thales LLZ (`ils_llz_thales421`), Thales GP
(`ils_gp_thales421`), Normac LLZ (`ils_llz_normac`, `ils_llz_normac7030`),
Normac GP (`ils_gp_normac`, `ils_gp_normac7030`). Generator & validator:
`scripts/gen_ils_limits.js`, `scripts/test_ils_limits.js`,
`scripts/test-limit-equivalence.js`.

## Referensi Pengujian Parser (Offline)

Semua parser utama diuji tanpa perangkat keras dengan frame sintetis/hex
riil di `tests/unit/parsers_*.test.js`. Script legacy yang tetap dapat
dijalankan: `test_ils_thales421_offline.js`, `test_switch_audit_postprocess.js`,
`test_switch_audit_oids.js`, `test_snmp_network_basic_oids.js`,
`test_activity_log.js`, `test_activity_publish.js`.


---


# Panduan Pengujian Unit

<!-- PENGUJIAN.md -->


![Cakupan unit test](images/cakupan-test.svg)

*Gambar 6. Peta cakupan unit test per area fitur (15 file, 91 test case, 1.737 assertion).*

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
| `tests/unit/message_bus_activity.test.js` | `publishActivityEvent` payload/opsi ke pusat dan flag `ACTIVITY_PUBLISH_ENABLED`/`EMS_ENABLED`. |
| `tests/unit/parsers_factory_generic.test.js` | `ParserFactory` (tipe statis, dynamic loading aman, custom ID), JsonParser, RcmsParser, UniversalApiParser, SNMP Host Resources. |
| `tests/unit/parsers_nav.test.js` | ASTERIX CAT048/CAT021, ASTERIX generik CAT10/21, ILS Normac LLZ/GP/MM, DVOR Maru 220, DME Maru 310/320, DVOR/DME Mopah binary. |
| `tests/unit/parsers_ils_advanced.test.js` | ILS Thales 421 LLZ/GP (executive, standby, layout legacy, chunk, PSU, stale) dan Mophien LLZ/GP/T-DME (CRC, frame split, register/tag). |
| `tests/unit/parsers_power_vhf.test.js` | PM5560, Diris A20, OTE DTR100, SmartLink, VHF T6TV WebSocket, T6TV SNMP collector, MARC RSE internal (CRC/SLIP/frame/decode T6). |
| `tests/unit/config_network_utils.test.js` | Validasi registry `equipment_parsing_config.json`, `limitation_config.json`, templates, profil bandara/cabang, konfigurasi audit, validator `network.ts`. |
| `tests/unit/snmp_network_parser.test.js` | `snmp_network_basic.pollSNMP` dengan SNMP mock: interface, counter tambahan, custom OID, `audit_switch`. |

Kurang lebih 91 test case dan 1.700+ assertion pada suite unit saat ini.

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


---
