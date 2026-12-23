# Parser & Protokol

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
| `asterix_adsb` | `asterix_adsb.js` | ASTERIX CAT021 ADS-B (UDP multicast) | 3 versi (`0.23`, `0.26`, `2.1`) + mode `auto`, dipilih per source via `cat021_edition`; ICAO/callsign/posisi/altitude/speed/heading/squawk, validasi koordinat Indonesia (lat -20..15, lon 85..155), retensi 30 detik. |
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
