# Changelog — Monitoring ARIFIN (Cabang)

Semua perubahan penting pada aplikasi cabang dicatat di sini.
Format versi mengikuti SemVer: `major.minor.patch`.

## v1.3.0 — 2026-12-24

### EMS / Pusat — ID Parser & Informasi Versi Cabang

- **Perbaikan `parsing_id` telemetry ke EMS (`src/services/queued_data_processor.js`, `src/services/equipment.js`, `src/services/message_bus.js`)**: jalur split pipeline (`collector → RawEventQueue → processor`) kini menyertakan `parsing_id`/`source_parsing_id` pada event `raw` maupun `parsed`; `saveToLogs` dan `publishEquipmentTelemetry` fallback ke `connectionType` bila ID parser belum ada. Payload `equipment.telemetry.received` selalu membawa `source_parsing_id`, `parsing_id`, dan `data._parsing_id` agar popup enhancement di pusat tidak salah memilih parser.
- **Informasi versi cabang ke pusat (`src/utils/app_version.js`, `src/services/heartbeat.js`, `src/connection/ems.js`, `src/utils/syncTOC.ts`, `src/server.ts`)**: heartbeat cabang mengirim `app_version`, `app_version_number`, `version_changes`, dan `version_history`; envelope semua pesan EMS otomatis membawa header `APP_VERSION`; payload sinkronisasi TOC, configuration snapshot, dan `/health` juga menyertakan versi aplikasi.

### ASTERIX CAT021 ADS-B — Pemilihan Versi per Source

- **Tiga versi CAT021 + mode auto (`src/parsers/asterix_adsb.js`, `src/services/network_listener.js`, `public/app.js`, `public/index.html`, `public/enhancements.js`)**: opsi `cat021_edition` per source (`auto`, `0.23`, `0.26`, `2.1`). Decoder membedakan `I021/131` Edisi `0.23` (tidak ada), `0.26` (signal amplitude 1 byte), dan `2.1` (posisi high-res 8 byte), termasuk perbedaan `I021/040`, `I021/090`, dan `I021/165`. Output data memuat `cat021_edition`, `cat021_edition_version`, `cat021_edition_mode`, `cat021_edition_profile`; popup detail ADS-B menampilkan versi terpilih/terdeteksi.
- **Validasi koordinat & retensi target (`src/parsers/asterix_adsb.js`)**: validasi koordinat wilayah Indonesia (`lat` -20..15, `lon` 85..155), tolak target invalid/null beserta alasan + hex, serta retensi snapshot target 30 detik dengan `last_seen` diperbarui.

### Data Source — Perubahan UI

- **Field Network Interface (Port Mirror / Sniffer) dihapus (`public/index.html`, `public/app.js`, `src/services/network_listener.js`)**: parser ILS Mophien memakai deteksi interface otomatis (subnet IP perangkat → default route → NIC aktif); `network_interface` di backend tetap kompatibel sebagai manual override opsional untuk konfigurasi lama.
- **Modal Data Source diperlebar (`public/style.css`)**: `max-width: 820px`, lebar `94vw`, tinggi body `82vh`, dan `96vw` pada layar mobile agar form konfigurasi parser lebih lega.

## v1.2.1 — 2026-12-21

### ASTERIX CAT048 / CAT021 & Interval Surveillance EMS

- **CAT021 Dual-Edition FSPEC (`src/parsers/asterix_adsb.js`)**: mendukung otomatis Edisi `0.23/0.26` (stream ADS-B Papua) dan Edisi `2.1`, validasi koordinat wilayah Indonesia (`lat` -20..15, `lon` 85..155), serta retensi snapshot target 30 detik dengan pembaruan `last_seen`.
- **CAT048 Compound `I048/130` & Identitas Stabil (`src/parsers/asterix_radar.js`)**: perbaikan offset *compound item* `I048/130` agar `I048/200` (`speed` & `heading`) terbaca akurat, ID sintetis stabil (`TRK-<track_number>` / `SQ-<squawk>-<range>`), dan retensi target 30 detik.
- **Interval Pengiriman Surveillance (`src/services/message_bus.js`, `db/database.js`, `public/index.html`, `public/app.js`)**: penambahan pengaturan `emsAsterixIntervalMs` di menu Configure → Pengaturan Sinkronisasi & Interval EMS dengan default **1 detik** khusus untuk `asterix_radar` & `asterix_adsb`.

## v1.2.0 — 2026-12-16

### EMS Solace — Auto-Reconnect & Pembersihan Socket Gantung (`src/connection/ems.js`)

- **Timeout koneksi WAN lebih toleran**: `EMS_PUBLISH_TIMEOUT_MS` dinaikkan dari `2000 ms` menjadi `5000 ms` agar latensi jaringan cabang tidak memicu false timeout.
- **Jeda reconnect lebih cepat**: `EMS_RETRY_BACKOFF_MS` diturunkan dari `30s` menjadi `15s` dan `EMS_MAX_BACKOFF_MS` dari `300s` (5 menit) menjadi `60s`, sehingga pengiriman ke pusat pulih otomatis lebih cepat setelah jaringan normal kembali.
- **Pembersihan socket half-open saat timeout**: saat `connect()` gagal/timeout, objek koneksi dan daftar `senders` langsung ditutup dan di-reset agar tidak menggantung sampai perlu restart PM2.

### ILS Mophien LLZ / GP / T-DME — Data Hilang & Interface Otomatis

- **Penyebab data hilang #1 (parser)**: jika ETX dan 2 byte CRC jatuh di segmen TCP
  berbeda, frame dibuang total karena start marker ikut tergeser. Buffer kini ditahan
  sampai CRC lengkap (`ils_mophien_llz.js`, `ils_mophien_gp.js`, `dme_mophien_tdme.js`).
- **Penyebab data hilang #2 (sniffer)**: payload tiap paket dipotong mulai byte
  `01 02` pertama, sehingga sisa frame yang berlanjut ke paket berikutnya hilang.
  Sekarang payload TCP diekstrak dari header Ethernet/IP/TCP (VLAN, IPv6, `-i any`).
- Output `tcpdump` kini di-buffer per baris sehingga hex yang terpotong antar chunk
  tidak menghasilkan paket rusak.
- **Interface capture otomatis**: prioritas subnet IP perangkat → default route → NIC
  aktif (wired diprioritaskan). `network_interface` pada data source menjadi manual
  override opsional dan divalidasi; jika tidak ditemukan, otomatis fallback dan
  alasannya ditulis ke log.
- Log kesehatan **`[LLZ-SNIFFER]`** tiap 10 detik: paket/byte, frame OK, CRC gagal,
  jumlah parameter, register tak dikenal, serta `dropped by kernel` dari tcpdump.
- Peringatan otomatis saat 0 paket (30 detik), capture mati berulang, izin capture
  kurang, atau interface manual salah.
- Watchdog data basi (`SNIFFER_STALE_MS`, default 60 detik): source ditandai
  `Offline` (ping tetap Normal) agar dashboard tidak menampilkan nilai lama seolah hidup.
- Alat diagnosa baru: `bun scripts/diagnose-mophien.js` (`npm run diagnose:mophien`).
  Panduan: `Dokumentasi/PANDUAN_CAPTURE_ILS_MOPHIEN.md`.

### Status Alat — Offline vs Disconnect

- Aturan status diseragamkan: **ping Normal + data kosong = `Offline` (merah)**,
  sedangkan `Disconnect` (abu-abu) hanya jika host benar-benar tidak terjangkau.
- Sebelumnya lapisan data (`db/database.js`) menimpa semua source yang datanya
  basi (> 4 menit) menjadi `Disconnect` tanpa melihat ping, sehingga alat yang
  masih hidup tampil abu-abu. Sekarang status ditentukan dari cache ping terakhir
  (`src/utils/ping_status_cache.js`): `Offline` jika ping Normal, `Disconnect` jika gagal.
- Watchdog (`src/server.ts`) tidak lagi mempertahankan status lama untuk parser
  Mophien LLZ/GP ketika data berhenti; DME Mophien T-DME kini mengikuti aturan yang
  sama (sebelumnya bisa menjadi `Alarm`).
- Watchdog sniffer Mophien juga menandai `Offline`/`Disconnect` walaupun frame belum
  pernah diterima sama sekali (dihitung sejak capture dimulai), tidak hanya setelah
  ada data.
- `/api/equipment/stats` mengembalikan hitungan `offline`; kartu **Offline** pada
  dashboard menampilkan total `Offline + Alert`, sehingga angka tetap konsisten.
- Warna status `Offline` disamakan (merah) pada peta, badge detail, kartu peralatan,
  dan source pill; `Disconnect` tetap abu-abu.

### Data Source — Dropdown Pencarian Template Parsing

- Field **Template Parsing** pada modal **Tambah/Edit Data Source** kini berupa
  dropdown yang bisa dicari (searchable combobox), bukan select biasa.
- Pencarian mencocokkan **nama parser, kategori, nama file, dan id parser**.
- Mendukung navigasi keyboard: `↑`/`↓` untuk memilih, `Enter` untuk mengambil opsi,
  `Esc` untuk menutup, dan klik di luar dropdown untuk menutup panel.
- `<select id="dataSourceTemplate">` tetap dipertahankan di DOM, sehingga `value`,
  event `change`, mode edit, validasi `required`, serta logika port/extra config yang
  sudah ada tidak berubah.
- Opsi dropdown sekarang menampilkan badge kategori dan nama file parser sebagai
  informasi tambahan.
- Saat template **SmartLink Acti9 OFSD24** dipilih, port otomatis diisi `502`.

### Configuration > Parsing — Semua Parser Tampil

- **Penyebab parser tidak tampil semua:** `db/equipment_parsing_config.json` berisi
  35 entri, tetapi tabel menu memakai page size 10 dan fungsi pembuat kontrol
  pagination (`window.generateSharedPaginationHTML`) tidak ada di codebase. Data
  terpotong di 10 baris pertama tanpa tombol untuk membuka halaman berikutnya.
- Menambahkan `window.generateSharedPaginationHTML()` di `public/configure-app.js`:
  tombol prev/next, nomor halaman, info “Halaman X dari Y”, dan pilihan
  **10 / 25 / 50 / 100 baris per halaman**.
- Page size default menu **Parsing** dinaikkan menjadi **50**, sehingga seluruh entri
  registry (35 baris) langsung tampil.
- Perbaikan ini sekaligus mengaktifkan kontrol pagination pada tabel **Limitation**
  dan **Authentication** yang memakai helper yang sama.
- Diketahui tetapi belum diubah: id `temp_humidity_modbus` terdaftar dua kali
  (35 baris, 34 id unik) dan entri `marc_pae` belum memiliki field `files`.

## v1.1.1 — 2026-12-14

### ILS Thales 421 (LLZ & GP) — Standby Measurement

- **LLZ**: frame Subtype `0x01` (stream MON 1) yang sebelumnya diabaikan kini ikut
  didekode, dan Subtype `0x0E` (MON 2) dibaca dengan offset yang benar
  (`15/19/23/27/31/35/39/43/47/51/57/61/65/79`, bukan lagi `29/33/37/41/45/49`).
  Akibatnya seluruh nilai **Standby Measurement MON 1 & MON 2** terisi, tidak lagi kosong.
- **LLZ**: layout frame dipilih otomatis per paket (layout `0x0C` terverifikasi vs layout
  legacy offset 52) memakai sanity check fisik, sehingga frame bergeser tidak menghasilkan
  angka palsu, sedangkan nilai di luar limit tetap tampil sebagai alarm.
- **LLZ**: packet Standby MON 2 (`0x0E`) ditambahkan varian selector `0xA4` pada polling
  `ACTIVE`, sehingga Standby ter-refresh baik saat `PASSIVE` maupun `ACTIVE`.
- **GP**: parameter Standby MON 2 tidak lagi disalin sekali dari frame pertama yang bisa
  terpotong. MON 2 kini selalu dicerminkan dari MON 1 (dan sebaliknya) per parameter,
  sehingga tidak ada lagi kolom kosong pada `stby_mon2_*`.
- **GP & LLZ**: cache pengukuran melakukan **merge** per parameter, bukan menimpa seluruh
  objek. Frame yang terpotong antar-chunk TCP tidak lagi membuang sisa frame / frame
  berikutnya (buffer hanya dipotong setelah panjang frame benar-benar diterima).

### Data Limitasi ILS & Sinkronisasi Pusat–Cabang

- **Satu sumber limitasi**: seluruh ambang ILS disimpan di `db/limitation_config.json`
  (dipakai UI, evaluasi, dan sinkronisasi). `db/data_limitation_config.json` dihapus agar
  tidak ada definisi ganda.
- Setiap baris hanya menargetkan **satu keluarga parser** lewat `target_parsers`:
  - **Thales LLZ** (`ils_llz_thales421`): CRS RF/DDM/SDM, Ident AM, CRS Width RF/DDM/SDM,
    CLR Width RF/DDM/SDM, Nearfield RF/DDM/SDM, Frequency Deviation.
  - **Thales GP** (`ils_gp_thales421`): GP Angle, CRS RF/DDM/SDM, CRS Width RF/DDM/SDM,
    CLR Width RF/DDM/SDM, Nearfield RF/DDM/SDM.
  - **Normac LLZ** (`ils_llz_normac`, `ils_llz_normac7030`): CRS RF/DDM/SDM,
    CLR Width DDM/SDM (sesuai template `ils_llz_normac`).
  - **Normac GP** (`ils_gp_normac`, `ils_gp_normac7030`): CRS RF/DDM/SDM,
    CLR Width DDM/SDM (sesuai template `ils_gp_normac`).
- Tidak ada rule yang menargetkan Thales **dan** Normac sekaligus, sehingga pewarnaan
  dan evaluasi tidak tumpang tindih. Nama rule Normac diberi akhiran `(Normac)` agar
  jelas di menu Limitasi.
- Setiap rule punya batas **Warning** (kuning) dan **Alarm** (merah), dengan `source`
  persis mengikuti field parser. Rule GP Thales yang sebelumnya `is_active: false`
  diaktifkan.
- **Data limitasi pusat (`dev-smart`) disamakan**: 8 entri ILS lama (yang menargetkan
  Thales + Normac sekaligus) diganti dengan 37 entri ILS yang sama persis seperti cabang,
  sehingga evaluasi status di pusat memakai ambang yang identik.
- `scripts/gen_ils_limits.js` men-generate limitasi dari satu spesifikasi nilai.
- `scripts/test_ils_limits.js` memvalidasi: setiap rule menunjuk field parser yang ada,
  label cocok dengan label UI (panel Thales & template Normac), tidak ada target
  lintas-merk, rule pertama yang dipilih UI selalu milik parser itu sendiri, urutan
  Warning/Alarm valid, dan tidak ada nama ganda.
- Sinkronisasi pusat→cabang mencakup data limitasi:
  - `limitation_config.json` (`configType: limitations`) sudah ada di peta sinkronisasi.
  - `SyncManager.pushConfigToBranches()` kini mengembalikan hasil per cabang.
  - Endpoint baru `POST /api/limitations/push-to-branches` untuk kirim ulang manual.
  - `IS_CENTRAL` didokumentasikan di `.env.example`.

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
