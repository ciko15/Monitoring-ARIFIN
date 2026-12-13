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

### Kompatibilitas Pusat

- Aplikasi pusat minimal versi **v1.5.1** untuk membaca `targets_detail` ADS-B.
- Fusion multi-radar + ADS-B dan filter ADS-B tersedia di pusat mulai **v1.5.1**.
- Kalman filter fusion tersedia di pusat mulai **v1.5.2**.

### Commit terkait

- `44a7ca0` — fix(radar): parse CAT048 track velocity dan tangani heading 0 derajat
- `1b18597` — feat(adsb): decode CAT021 position velocity dan identity untuk fusion
- `5543653` — feat(adsb): parse multi-record CAT021 per data block

## v1.0.0 — Baseline

- Baseline aplikasi monitoring cabang.
- Dukungan parser radar/ADS-B, SNMP, Modbus, EMS, dan heartbeat cabang.
- Pengiriman telemetri dan status peralatan ke aplikasi pusat SMART-TOC.
