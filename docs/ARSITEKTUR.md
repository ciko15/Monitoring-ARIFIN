# Arsitektur Aplikasi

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
