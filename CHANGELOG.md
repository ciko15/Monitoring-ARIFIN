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

### Kompatibilitas Pusat

- Aplikasi pusat minimal versi **v1.5.1** untuk membaca `targets_detail` ADS-B.
- Fusion multi-radar + ADS-B dan filter ADS-B tersedia di pusat mulai **v1.5.1**.
- Kalman filter fusion tersedia di pusat mulai **v1.5.2**.

### Commit terkait

- `44a7ca0` — fix(radar): parse CAT048 track velocity dan tangani heading 0 derajat
- `1b18597` — feat(adsb): decode CAT021 position velocity dan identity untuk fusion
- `5543653` — feat(adsb): parse multi-record CAT021 per data block
- `090d8f4` — fix(ils): polling Standby, pulihkan mode PASSIVE, dan penanda data stale

## v1.0.0 — Baseline

- Baseline aplikasi monitoring cabang.
- Dukungan parser radar/ADS-B, SNMP, Modbus, EMS, dan heartbeat cabang.
- Pengiriman telemetri dan status peralatan ke aplikasi pusat SMART-TOC.
