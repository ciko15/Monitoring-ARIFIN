# Perbaikan ADS-B Surabaya (CAT021) — v1.2.1

Dokumen ini mencatat analisis, patch, bukti uji, dan langkah deploy untuk
perbaikan source ADS-B Surabaya/WARR pada aplikasi cabang Monitoring ARIFIN.

## 1. Analisis Akar Masalah

### 1.1 Source memakai parser radar

Di data source produksi, source `ADSB` / `WARR` (`equipment_id =
warr_1791549537435`, `source_id = 1791549737899`) terbaca dengan
`parsingId = asterix_radar`. Akibatnya paket CAT021 masuk ke
`AsterixRadarParser` (CAT048/CAT034), bukan `AsterixAdsbParser`.

Pada repo lokal (`db/equipment_otentication_config.json`) tidak terdapat source
ADS-B tersebut (hanya 3 source non-ADS-B), sehingga patch difokuskan pada:

- koreksi otomatis + migrasi konfigurasi (`src/utils/adsb_source_fix.js`,
  `scripts/fix-adsb-sources.js`),
- routing `NetworkListener` ke `asterix_adsb`
  (`src/services/network_listener.js`),
- perbaikan parser CAT021 (`src/parsers/asterix_adsb.js`),
- payload builder (`src/services/message_bus.js`),
- publisher AMQP (`src/connection/ems.js`).

### 1.2 Bug parser CAT021

1. **Salah memilih edisi FSPEC.** Parser mencoba map legacy `ED026` lebih dulu
   dan langsung memakainya jika ada minimal satu target dengan koordinat
   dianggap valid. Paket Edisi 2.1 (urutan FRN standar: `010,040,161,015,071,
   130,131,...`) jadi diparse dengan urutan item legacy, sehingga field
   bergeser: sebagian target mendapat lat/lon palsu (contoh 0.000172/112.755,
   -1.017/91.72) dan sebagian lain `lat/lon = null`.
2. **`I021/130`/`I021/131` tidak konsisten dengan edisi.** Edisi 2.1:
   `130` = 6 byte (24-bit signed, LSB `180/2^23`), `131` = 8 byte (32-bit
   signed, LSB `180/2^30`).
3. **Item `150`/`151` tidak ditangani** pada dispatcher item, sehingga record
   berhenti sebagai unknown item dan field setelahnya hilang.
4. **Callsign 6-bit salah tabel** (`decode6BitString`): huruf A–Z dan angka
   0–9 tidak dipetakan sesuai ICAO 6-bit (A=1..Z=26, 0-9=48..57, spasi=32).
5. **Target tanpa koordinat tetap dikirim** ke `targets_detail` (menyebabkan
   `lat/lon null` pada payload pusat), dan tidak ada log `reason`/`hex`.
6. **Validasi koordinat terlalu longgar** — `0.000172,112.755282` masih masuk
   batas Indonesia sehingga lolos; perlu validasi jangkauan station.
7. **`setFallbackCoords` tidak ada** di `AsterixAdsbParser`, sementara
   `NetworkListener` memanggilnya saat source tidak mengisi lat/lon.
8. **Routing ADS-B** di `NetworkListener.startListener` memeriksa
   `parsing_id === 'asterix_adsb'` (bukan `moduleName`), dan `asterix_adsb`
   belum masuk daftar parser tanpa port default.

## 2. Patch yang Dilakukan

| File | Perubahan |
| --- | --- |
| `src/parsers/asterix_adsb.js` | Decode kedua map edisi (`ed026` legacy & `ed21` standar), pilih hasil dengan skor terbaik; perbaiki `I021/130` 6B signed, `I021/131` 8B signed, `I021/070`, `I021/140`, `I021/145`, `I021/152`, `I021/160`, `I021/170`, `I021/090` extended, `I021/110`/`220`/`295` compound, `I021/250` repetitive, `I021/150/151`, `095`, `032`; perbaiki decode callsign 6-bit; validasi koordinat + range station; target tanpa koordinat tidak masuk `targets_detail`; ID stabil; `setFallbackCoords`; resolver station Surabaya/WARR; log ringkas + detail invalid (`reason`, `hex`, `decoded`); field `source_type: adsb`, `cat021_edition`, `invalid_coord`, `null_coord`. |
| `src/services/network_listener.js` | Auto-koreksi source ADS-B ke `asterix_adsb` saat `initialize()` dan `startListener()` (persist via `db.updateOtentication`); routing memakai `moduleName === 'asterix_adsb'`; tambah `asterix_radar`/`asterix_adsb` ke parser tanpa port default; pass `station`/`location` ke parser; log station/SAC/SIC saat listener mulai. |
| `src/utils/adsb_source_fix.js` | Helper `isAdsbSource`, `normalizeAdsbSourceConfig`, `describeFix` untuk mendeteksi source ADS-B (dari `sup_category`, nama/lokasi, parsing id) dan menetapkan `parsing_id`/`connection_type = asterix_adsb`. |
| `scripts/fix-adsb-sources.js` | Migrasi seluruh source di `db/equipment_otentication_config.json` (mendukung `--dry-run` dan `--file`), mendeteksi source ADS-B yang masih `asterix_radar`. |
| `src/services/message_bus.js` | Payload `equipment.telemetry.received` membawa `source_type: 'adsb'` untuk source `asterix_adsb`, tetap mempertahankan `parsing_id`, `source_parsing_id`, `connection_type`, `targets_detail`, `target_count`, `last_cat021`. |
| `src/connection/ems.js` | `createSender` dan `sender.send` dibungkus timeout (`EMS_PUBLISH_TIMEOUT_MS`); semua reset koneksi menutup sender lama (`clearSenders`/`resetConnectionState`) agar tidak membuat sender AMQP menumpuk saat `Unable to create amqp sender ... timeout`. |
| `tests/unit/adsb_surabaya.test.js` | Test baru: FSPEC CAT021 edisi 2.1, `I021/130`/`131` positif & negatif, multi-target, multi-record, alt/speed/heading/ICAO/callsign, null/invalid ditolak + log reason/hex, retensi & `last_seen`, resolver Surabaya/WARR, replay hex, normalisasi source ADS-B. |
| `tests/unit/message_bus_activity.test.js` | Test payload telemetri ADS-B (`targets_detail`/`target_count`, `parsing_id`, `connection_type`, `source_type`). |

## 3. Contoh Hex & Hasil Decode

Catatan: pcap asli Surabaya (`adsb sby.pcapng`) tidak tersedia di workspace
repo saat perbaikan dilakukan. Hex berikut adalah paket CAT021 Edisi 2.1
representatif untuk target contoh `8A099F` (Surabaya/WARR) yang dihasilkan
test fixture dan direplay melalui parser:

```text
hex = 15002EC7114B8980209D00FAC07D50368FFD603E82281B477E8A099F12C0028004B0004908000049160820820820
```

Hasil decode (`AsterixAdsbParser.parse`):

```json
{
  "id": "8A099F",
  "icao": "8A099F",
  "callsign": "E",
  "squawk": "1200",
  "lat": -7.38013,
  "lon": 112.799699,
  "alt": 30000,
  "fl": 300,
  "speed": 450,
  "ground_speed_kt": 450,
  "heading": 0.4,
  "track_angle": 0.4,
  "magnetic_heading": 0.4,
  "range_nm": 0.73,
  "azimuth_deg": 91.6,
  "source_type": "adsb",
  "last_seen": 1797847403392
}
```

Log parser:

```text
[ASTERIX] source=Surabaya cat=021 edition=ed21 records=1 targets=1 valid_coord=1 invalid_coord=0 null_coord=0 with_heading=1 with_speed=1 sample={"icao":"8A099F","callsign":"E","lat":-7.38013,"lon":112.799699,"alt":30000,"speed":450,"heading":0.4}
```

Untuk target invalid (contoh koordinat 62.314454/22.556648):

```text
[ASTERIX] source=Surabaya cat=021 invalid_coord=1 reason=latitude_out_of_range hex=... decoded={"id":"BAD001","icao":"BAD001","lat":62.314454,"lon":22.556648,...}
```

## 4. Contoh Payload Sebelum / Sesudah

**Sebelum (dari bukti consumer pusat):**

```json
{
  "source": "ADSB",
  "parsing_id": "asterix_radar",
  "connection_type": "asterix_radar",
  "target_count": "61",
  "targets_detail": [
    { "id": "8A099F", "icao": "8A099F", "callsign": "E", "lat": -7.38013, "lon": 112.799699, "speed": 450, "heading": 0.4 },
    { "id": "TGT-...", "lat": null, "lon": null },
    { "id": "TGT-...", "lat": 0.000172, "lon": 112.755282 }
  ]
}
```

**Sesudah (payload `equipment.telemetry.received`):**

```json
{
  "equipment_id": "warr_1791549537435",
  "source_name": "ADSB",
  "source_parsing_id": "asterix_adsb",
  "parsing_id": "asterix_adsb",
  "connection_type": "asterix_adsb",
  "source_type": "adsb",
  "status": "Normal",
  "data": {
    "connectivity": "Connected",
    "station": "Surabaya",
    "source_type": "adsb",
    "_parsing_id": "asterix_adsb",
    "target_count": "1",
    "last_cat021": "2026-12-21T10:03:23.392Z",
    "targets_detail": [
      {
        "id": "8A099F",
        "icao": "8A099F",
        "callsign": "E",
        "squawk": "1200",
        "lat": -7.38013,
        "lon": 112.799699,
        "alt": 30000,
        "fl": 300,
        "speed": 450,
        "ground_speed_kt": 450,
        "heading": 0.4,
        "track_angle": 0.4,
        "last_seen": 1797846383336,
        "source_type": "adsb"
      }
    ]
  }
}
```

## 5. Test yang Dijalankan

```bash
bun test tests/unit/adsb_surabaya.test.js
# 14 pass, 0 fail

bun test tests/unit
# 106 pass, 0 fail, 1882 expect() calls, 16 files
```

Cakupan test baru:

- FSPEC CAT021 kombinasi item dan multi-record;
- `I021/130` 6 byte lat/lon positif/negatif;
- `I021/131` 8 byte lat/lon positif/negatif;
- multi-target dalam satu data block;
- target null/invalid/0-0/range berlebih ditolak + log `reason`/`hex`;
- altitude, speed, heading, callsign, ICAO, squawk;
- payload `targets_detail`/`target_count`, `parsing_id`, `connection_type`,
  `source_type`;
- `last_seen` berubah tiap scan dan retensi 30 detik;
- replay hex CAT021 Surabaya;
- normalisasi source `asterix_radar` → `asterix_adsb`.

## 6. Deploy / Restart Cabang

1. Backup konfigurasi runtime: `db/equipment_otentication_config.json`.
2. (Disarankan) migrasi eksplisit seluruh source ADS-B:

   ```bash
   node scripts/fix-adsb-sources.js --dry-run
   node scripts/fix-adsb-sources.js
   ```

   Atau biarkan `NetworkListener.initialize()` mengoreksi otomatis saat start
   (tetap menulis koreksi ke config lewat `db.updateOtentication`).
3. Pastikan hanya satu proses aplikasi berjalan. Hentikan duplikat
   `monitori` / `monitoring-arifin` bila ada.
4. Restart cabang:

   ```bash
   pm2 restart monitoring-arifin monitoring-collector monitoring-processor
   # atau
   npm run pm2:restart
   ```

5. Cek log startup:
   - `[NetworkListener] Auto-correct ADS-B source ... -> asterix_adsb` (jika
     sebelumnya salah),
   - `[Asterix] Listener started: ... / asterix_adsb station=Surabaya
     sac/sic=32/157`,
   - `[ASTERIX] source=Surabaya cat=021 edition=ed21 ... valid_coord=...
     with_heading=... with_speed=...`.

## 7. Verifikasi ke Pusat

```bash
curl "http://<consumer>:3110/api/live/asterix"
curl "http://<pusat>:3000/api/asterix/diagnostics"
```

Kriteria berhasil:

- source `ADSB` menampilkan `parsingId: asterix_adsb` (bukan `asterix_radar`);
- tidak ada `parserWarning` untuk source `ADSB`;
- jumlah `targets_detail` source `ADSB` sesuai jumlah target lokal cabang;
- mayoritas target memiliki `lat`/`lon` numerik di sekitar Surabaya/Jawa
  Timur; target `8A099F` muncul;
- `with_heading` dan `with_speed` > 0;
- tidak ada koordinat 0/0, 62/22, 295/19, atau 91.7 BT untuk Surabaya;
- payload tetap memakai nama field lama (`targets_detail`, `target_count`,
  `radar_name`, `sac`, `sic`, `last_cat021`, `last_cat048`);
- tidak ada error `Unable to create amqp sender` berulang.
