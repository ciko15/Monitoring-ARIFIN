# Daftar Fitur Aplikasi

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
