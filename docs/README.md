# Dokumentasi Monitoring ARIFIN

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
| [ADS-B-SURABAYA-FIX.md](./ADS-B-SURABAYA-FIX.md) | Analisis akar masalah, patch, contoh hex/decode, payload before/after, test, dan langkah deploy perbaikan ADS-B Surabaya CAT021. |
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
