# Changelog — Monitoring ARIFIN (Cabang)

Semua perubahan penting pada aplikasi cabang dicatat di sini.
Format versi mengikuti SemVer: `major.minor.patch`.

## v1.1.0 — 2026-12-13

### ASTERIX Radar CAT048

- Parser CAT048 membaca **I048/200** (calculated track velocity):
  - ground speed,
  - track angle / heading.
- Menambahkan pembacaan **I048/250**, **I048/161**, **I048/042**, dan **I048/170**.
- `heading` dan `speed` tidak lagi default `0`; jika tidak tersedia nilainya `null`.
- **Heading 0° diperlakukan sebagai Utara yang sah**, bukan “tidak ada heading”.
- ICAO address disimpan terpisah dari callsign untuk kebutuhan fusion.
- Audit radar tidak lagi memakai bearing radial atau tebakan hash untuk arah pesawat.

### ASTERIX ADS-B CAT021

- Decoder CAT021 sekarang menghasilkan `targets_detail` berisi:
  - ICAO 24-bit,
  - callsign,
  - posisi latitude/longitude,
  - altitude / flight level,
  - ground speed,
  - track angle / heading,
  - squawk.
- Mendukung **beberapa record target dalam satu data block**.
- Data ADS-B siap digabung dengan radar di aplikasi pusat.

### ILS Thales 421 (LLZ & GP)

- Mode `ACTIVE` pada LLZ kini meminta **Standby Measurement (subtype `0x0E`)** untuk MON 1 dan MON 2,
  bukan hanya Executive, sehingga nilai Standby ikut ter-refresh saat ADRACS offline.
- LLZ otomatis kembali ke **`PASSIVE`** ketika stream pasif mengalir lagi (memulihkan regresi `9fc4982`),
  sehingga polling mandiri berhenti dan tidak bertabrakan dengan sesi ADRACS di Moxa.
- Klasifikasi frame GP subtype `0x01` dipisahkan: **Executive 85–102 %**, **Standby 103–112 %**,
  zona 102–103 % diputuskan lewat **CSB1 DDM** (≈ -12.4 %). Executive dengan RF 100–102 %
  tidak lagi salah dibaca sebagai Standby.
- Penanda kesegaran data per grup: `exec_mon*_stale`, `stby_mon*_stale`, `ps_tx*_stale`,
  `*_updated_at`, `stby_fresh`, `stby_available`. Nilai lama tidak lagi tampil seolah data baru.
- Alarm LLZ dievaluasi dari seluruh cache yang masih segar (MON 1/MON 2, Executive & Standby)
  dan diberi label channel; grup yang STALE tidak memicu alarm.
- Parameter legacy (`CRS_RF`, `RF_POWER`, dst.) tetap tersedia walau frame terakhir berupa Power Supply.
- Template `PARSER_TEMPLATES` dan `data_limitation_config.json` disamakan dengan key output parser
  (`exec_mon1_*`, `exec_mon2_*`, `stby_mon*`, `ps_tx*`).
- Dashboard menampilkan baris **STANDBY DATA** (Fresh/STALE) dan penanda pada judul seksi Standby.
- Uji offline: `node test_ils_thales421_offline.js` (43 pemeriksaan).

### Keamanan & Deployment (Solace AMQP)

- Sanitasi kredensial di file contoh, dokumentasi, dan script dev: `.env.example`,
  `Dokumentasi/message-topology.md`, `test_amqp091.js`, `test_vhost.js`, `cek_snmpwalk.js`,
  serta script setup radar/DVOR (API key dibaca dari `RADAR_API_KEY`).
- `pm2env.txt` (dump berisi kredensial) dihapus dari repo; `.gitignore` diperketat untuk
  `.env.*`, `*.pem`, `*.key`, `pm2_*.txt`, `db/*.db`, dan file `.bak`.
- UI tidak lagi menampilkan host/user default internal Solace.
- Kode produksi (`ecosystem*.config.js`, `src/connection/ems.js`, `db/database.js`)
  **tidak diubah** agar site yang sudah berjalan tidak terganggu.
- **Wajib rotasi** kredensial yang pernah terekspos: user/password Solace, API key radar,
  SNMP community, password user aplikasi, dan token GitHub. Repo disarankan dibuat **privat**.
- Alur push/pull aman: `git pull --rebase`, jangan commit file runtime
  (`db/*.db`, `logs/`, dump PM2, `.env`), dan jangan `force push` ke branch bersama.

### Switch Audit

- Perbaikan pemulihan data `audit_switch` setelah perangkat sempat `Disconnect`:
  `deepMerge` kini mengganti target non-objek (mis. `"—"`) dan konversi `"—"`
  dilakukan rekursif sehingga struktur objek (`interfaces`, `findings`,
  `hardware_health`) tetap utuh dan bisa pulih otomatis saat perangkat online.
- CSV Switch Audit menampilkan **Health Score** yang benar (sebelumnya selalu
  `100 / 100 (Normal)` karena `health_score` dari parser berupa string).
- Uji regresi: `node test_switch_audit_postprocess.js` (19 pemeriksaan).

### Switch Audit — OID Configurable

- OID baru sebagai default: counter **unicast/multicast/broadcast** dan **CRC/alignment errors**,
  sehingga laju paket dan error fisik terlihat di audit.
- Menu **Configuration → Switch Audit OID** untuk menambah/mengubah/menonaktifkan OID,
  mengatur threshold warning/critical, dan **Test OID** langsung dari aplikasi.
- Konfigurasi lokal disimpan di `db/switch_audit_oids.json` (di-ignore git); default berada di
  `src/config/switch_audit_oids.js`. Per-source override dapat lewat `extra_config.switchAuditOids`.
- Audit engine menghitung **delta dan pps** per interval serta membuat findings otomatis
  untuk lonjakan paket/CRC maupun OID custom vendor.
- API baru: `GET/PUT/DELETE /api/switch-audit/config` dan `POST /api/switch-audit/test-oid`.
- Audit UI menampilkan paket/s, total paket, CRC/alignment, dan **Custom OID Metrics**.
- Perbaikan: `pollSNMPWithTimeout` tidak lagi membuang `limits`/`extraConfig`.
- Uji: `node test_switch_audit_oids.js` (27) dan `node test_snmp_network_basic_oids.js` (10).

### Activity Log (SNMP Trap & Syslog)

- Listener **SNMP trap (UDP)** dan **syslog (UDP)**; aktif/nonaktif via `ACTIVITY_LISTENER_ENABLED`,
  port diatur via `SNMP_TRAP_PORT` / `SYSLOG_PORT`.
- Parser trap SNMP v1/v2 (`linkUp`, `linkDown`, `authenticationFailure`, enterprise)
  dan syslog RFC 3164/5424, dengan severity PRI + eskalasi kata kunci.
- Ring buffer **5000 event**, dedupe event identik 15 detik, persistensi di
  `db/switch_activity_log.json` (di-ignore git).
- Pemetaan IP pengirim ke source/equipment (refresh 60 detik).
- API `GET/DELETE /api/switch-audit/events` dan status listener.
- Tab **Activity Log** di Switch Audit: filter tipe/severity/sumber, detail event,
  tombol bersihkan, dan auto-refresh.
- Port `<1024` membutuhkan root/capability; gunakan port `>1024` bila aplikasi
  berjalan sebagai user biasa.
- Event **baru** dipublikasikan ke pusat sebagai `equipment.activity.received`
  (queue kategori alat) dan dapat dinonaktifkan via `ACTIVITY_PUBLISH_ENABLED=false`.
- Kontrak payload + lokasi data `audit_switch` didokumentasikan di
  `Dokumentasi/message-topology.md`.
- Uji: `node test_activity_log.js` (29), `node test_activity_publish.js` (13),
  dan `node test_activity_listener_e2e.js` (4).

### Kompatibilitas Pusat

- Aplikasi pusat minimal versi **v1.5.1** untuk membaca `targets_detail` ADS-B.
- Fusion multi-radar + ADS-B dan filter ADS-B tersedia di pusat mulai **v1.5.1**.
- Kalman filter fusion tersedia di pusat mulai **v1.5.2**.
- **Switch Audit:** data sudah dikirim di `equipment.telemetry.received.data.audit_switch`
  (dan `extra_metrics`); pusat perlu komponen UI yang merender objek tersebut.
- **Activity Log:** pusat perlu consumer untuk `equipment.activity.received` dan
  tampilan filter `type`/`severity`/`source_ip`.

### Commit terkait

- `44a7ca0` — fix(radar): parse CAT048 track velocity dan tangani heading 0 derajat
- `1b18597` — feat(adsb): decode CAT021 position velocity dan identity untuk fusion
- `5543653` — feat(adsb): parse multi-record CAT021 per data block
- `090d8f4` — fix(ils): polling Standby, pulihkan mode PASSIVE, dan penanda data stale
- `cbec5c6` — chore(security): sanitasi kredensial di contoh env, dokumentasi, dan script dev
- `ee6d1aa` — fix(switch-audit): pulihkan data audit nested setelah disconnect & perbaiki CSV health score
- `306af5b` — feat(switch-audit): OID tambahan configurable via aplikasi + counter paket/CRC
- `93f0736` — feat(activity-log): SNMP trap + syslog listener, API, dan tab Activity Log
- `8c48819` — feat(activity-log): publish event ke pusat + kontrak payload

## v1.0.0 — Baseline

- Baseline aplikasi monitoring cabang.
- Dukungan parser radar/ADS-B, SNMP, Modbus, EMS, dan heartbeat cabang.
- Pengiriman telemetri dan status peralatan ke aplikasi pusat SMART-TOC.
