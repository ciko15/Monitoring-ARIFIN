# Materi Keunggulan Aplikasi — Dukungan Protokol & Parser
## Monitoring ARIFIN (CIKO — Advanced Real-time Interface)

> Dokumen ini disusun sebagai bahan presentasi/marketing teknis untuk menunjukkan
> keunggulan aplikasi dari sisi **protokol komunikasi** dan **parser peralatan**
> yang sudah benar-benar diimplementasikan di dalam kode.

---

## 1. Ringkasan Eksekutif

Monitoring ARIFIN bukan sekadar dashboard monitoring. Aplikasi ini adalah
**multi-protocol data acquisition engine** yang mampu berbicara langsung dengan
peralatan navigasi, komunikasi, surveillance, power, dan IT di bandara — tanpa
perantara middleware pihak ketiga.

Poin jual utama:

| Aspek | Keunggulan |
|---|---|
| **Jumlah parser** | **34 modul parser peralatan** siap pakai |
| **Protokol transport** | TCP, UDP, UDP Multicast, WebSocket, HTTP/HTTPS Pull, SNMP v2c, Modbus TCP / RTU-over-TCP, AMQP 1.0 |
| **Mode akuisisi** | Active polling, passive streaming, passive packet sniffing |
| **Arsitektur parser** | Plugin/dynamic loading — tambah alat baru tanpa ubah core |
| **Cakupan domain** | Navigation (DVOR/DME/ILS), Surveillance (Radar/ADS-B), Communication (VHF), Support (UPS, genset, panel listrik, sensor, server/switch) |
| **Vendor yang sudah didukung** | Maru, Thales, Normarc, Mophien, Park Air (T6), MARC/PAE, OTE, Schneider, Datakom, DSE, Moxa, NetAgent, ASTERIX |

Kalimat kunci untuk presentasi:

> *"Satu aplikasi, satu dashboard, lebih dari 30 jenis peralatan bandara, dan
> 8 keluarga protokol industri — dari SNMP dan Modbus sampai ASTERIX dan binary
> proprietary yang di-reverse-engineer langsung dari perangkat asli."*

---

## 2. Protokol Transport yang Sudah Didukung

### 2.1 Transport Layer (cara data diambil)

| # | Protokol / Mekanisme | Implementasi | Dipakai untuk |
|---|---|---|---|
| 1 | **TCP Client (persistent)** | `src/connection/manager.js`, `src/services/network_listener.js` | DVOR, DME, ILS, VHF, Moxa NPort, Modbus TCP |
| 2 | **UDP** | `src/connection/manager.js` (`connectUDP`) | Data stream peralatan, heartbeat |
| 3 | **UDP Multicast** | `network_listener.js` → `startAsterixListener` | Radar MSSR (CAT034/048), ADS-B (CAT021) |
| 4 | **WebSocket** | `src/parsers/vhf_t6tv.js` (`ws://host/ws`) | Park Air T6 VHF |
| 5 | **HTTP/HTTPS Pull** | `src/parsers/universal_api.js` (`isHttpPull`) | API peralatan / sistem eksternal |
| 6 | **SNMP v2c** (UDP 161) | `snmp-native`, `net-snmp` | Server, workstation, switch, UPS, VHF T6 SNMP |
| 7 | **Modbus TCP** | `modbus-serial` | PM5560, PM5350, DSE7320, Datakom D700, ioLogik, sensor suhu |
| 8 | **Modbus RTU-over-TCP** | `modbus_wrapper.js` (`type: 'telnet'`) | Perangkat RTU yang dibungkus Moxa/serial gateway |
| 9 | **Passive Packet Sniffing** | `tcpdump` / `tshark` (Wireshark) | ILS Mophien, LLZ/GP Thales, DME Mophien (mode mirror port) |
| 10 | **AMQP 1.0** | `rhea-promise` (`src/connection/ems.js`) | Uplink data ke EMS pusat (Solace/RabbitMQ) |

### 2.2 Framing / Encoding yang Sudah Diurai

Ini bagian yang membedakan aplikasi dari tools monitoring biasa — banyak
peralatan bandara memakai protokol **binary proprietary**, dan semuanya sudah
di-reverse-engineer:

- **SOH + STX + payload + ETX** (RCMS, DVOR Maru, DME Maru)
- **ASCII-HEX framing** (header hex + payload hex)
- **SLIP framing** dengan delimiter `0xC0` + escape `0xDB` (MARC/RSE)
- **CRC-16/CCITT** (init `0x0000`) dan **CRC-16/AUG-CCITT** (init `0x1D0F`)
- **HDLC framing** (`7E 7E 7E ...`) untuk ILS Normarc
- **Fixed-length binary packet** dengan sync marker (Thales 421, 92/96 byte)
- **Trigger + heartbeat protocol** (kirim trigger, tunggu balasan alat)
- **ASTERIX** category decoding (CAT010, CAT021, CAT034, CAT048)
- **SNMP MIB decoding** (HOST-RESOURCES-MIB, IF-MIB, UPS-MIB RFC 1628)
- **Modbus register map** (FC03, 16-bit & 32-bit MSW-first, scaling factor)

---

## 3. Matriks Parser per Domain Peralatan

### 3.1 Navigation (DVOR / DME / ILS)

| Parser | Peralatan | Protokol | Mode |
|---|---|---|---|
| `dvor_maru_220` | DVOR Maru 220 | TCP SOH/STX/ETX, ASCII + biner | Passive + Active polling |
| `dvor_maru_binary` | DVOR Maru (Merauke) | TCP biner SOH/STX/ETX + CRC | Passive sniffing |
| `dme_maru_310_320` | DME Maru 310/320 | TCP ASCII-HEX + payload biner | Active polling |
| `dme_mopah_binary` | DME Mopah (Merauke) | TCP biner SOH/STX/ETX + CRC | Passive sniffing |
| `dme_mophien_tdme` | DME Mophien PMDT | Binary frame + CRC-16 | Passive sniffing |
| `rcms` | RCMS DME/DVOR | Hex-ASCII / biner (generik) | Stream |
| `ils_gp_normac` | ILS Glide Path Normarc | HDLC `7E 7E 7E` | Binary TCP |
| `ils_llz_normac` | ILS Localizer Normarc | HDLC `7E 7E 7E` | Binary TCP |
| `ils_mm_normac` | ILS Middle Marker Normarc | HDLC `7E 7E 7E` | Binary TCP |
| `ils_gp_thales421` | ILS GP Thales 421 | Binary PKT_C 92 byte, sync `0x118D` | Binary TCP |
| `ils_llz_thales421` | ILS LLZ Thales 421 | Binary 96 byte, sync `56 00 F9 06` | Binary TCP |
| `ils_mophien_llz` | ILS Localizer Mophien | Binary + CRC-16/AUG-CCITT | Passive sniffing |
| `ils_mophien_gp` | ILS Glide Path Mophien | Binary + CRC-16/AUG-CCITT | Passive sniffing |
| `ote_dtr100` | OTE DTR100 (TX/RX) | Binary poll command + CRC | Active polling |

### 3.2 Surveillance (Radar & ADS-B)

| Parser | Peralatan | Protokol | Mode |
|---|---|---|---|
| `asterix_radar` | Radar MSSR | **ASTERIX CAT034/048 via UDP Multicast** | Passive |
| `asterix_adsb` | ADS-B Receiver | **ASTERIX CAT021 via UDP Multicast** (`239.71.40.2:50000`) | Passive |
| `asterix` | Generic ASTERIX | ASTERIX CAT010 & lainnya | Passive |
| `asterix_parser` | Wrapper ASTERIX | Multi-category | Passive |

Fitur lanjutan: identifikasi stasiun berdasarkan **SAC/SIC**, timeout 5 detik
otomatis `Disconnected`, serta engine RASS (`radar_rass_engine.js`) untuk
menghitung availability radar.

### 3.3 Communication (VHF)

| Parser | Peralatan | Protokol | Mode |
|---|---|---|---|
| `vhf_t6tv` | Park Air T6 | **WebSocket** `ws://host/ws` + Digest Auth MD5 | Push |
| `vhf_t6tv_snmp` | Park Air T6 | **SNMP v2c** (pull) | Active polling |
| `vhf_marc_rse` | MARC / RSE | **TCP + SLIP framing + CRC-16/CCITT** | Active polling |
| `marc_pae` | MARC / PAE | TCP + SLIP framing + CRC-16/CCITT | Active polling |

### 3.4 Support / Power / IT

| Parser | Peralatan | Protokol | Mode |
|---|---|---|---|
| `pm5560_modbus` | Schneider PowerLogic PM5560 | **Modbus TCP FC03** | Active polling |
| `pm5350_modbus` | Schneider PowerLogic PM5350 | **Modbus RTU-over-TCP** | Active polling |
| `dse7320_modbus` | Genset DSE7320 (via DSE890) | **Modbus TCP** (GenComm map) | Active polling |
| `datakom_d700_modbus` | Genset Datakom D700 | **Modbus TCP** (single FC03, anti-hang) | Active polling |
| `diris_a20` | Socomec Diris A20 | **Modbus TCP/RTU** | Active polling |
| `iologik_modbus` | Moxa ioLogik 4000 | **Modbus TCP** + mutex lock | Active polling |
| `temp_humidity_modbus` | Sensor suhu & kelembapan | **Modbus RTU-over-TCP / Modbus TCP** (auto-fallback) | Active polling |
| `ups_netagent_snmp` | UPS NetAgent | **SNMP v2c — UPS-MIB RFC 1628** | Active polling |
| `snmp_system` | Server / Workstation / Switch | **SNMP v2c — HOST-RESOURCES-MIB + System MIB** | Active polling |
| `snmp_network_basic` | Switch jaringan | **SNMP v2c — IF-MIB** (traffic, error, status port) | Active polling |
| `snmp_host_resources` | Host resources | **SNMP v2c** (CPU/RAM/Disk) | Active polling |
| `universal_api` | API generik | **HTTP/HTTPS Pull + JSON mapping** | Pull |

### 3.5 Generik / Fleksibel

| Parser | Fungsi |
|---|---|
| `universal_api` | Menarik data dari endpoint HTTP apa pun, mapping via dot-notation (`items[0].value`), alarm rules |
| `factory.js` → `JsonParser` | Parsing JSON langsung + ekstraksi substring JSON dari log |
| `rcms` | Parser generik framing SOH/STX/ETX untuk peralatan sejenis |

---

## 4. Keunggulan Teknis (Bahan Jualan)

### 4.1 Plugin Parser — Tambah Alat Tanpa Ubah Core
- Parser baru cukup berupa file `.js` di `src/parsers/`, lalu didaftarkan lewat
  menu **Configuration → Parsing**.
- `ParserFactory` mendukung **dynamic loading aman** (validasi `.js`, cegah
  path traversal) dan **custom parser ID** (`custom_<timestamp>`).
- Artinya: aplikasi bisa terus bertambah peralatannya **tanpa rebuild** dan
  **tanpa menyentuh kode inti**.

### 4.2 Multi-Mode Akuisisi dalam Satu Aplikasi
- **Active polling** untuk peralatan yang harus ditanya (Modbus, SNMP).
- **Passive streaming** untuk peralatan yang mengirim terus-menerus (DVOR/DME).
- **Passive sniffing** (tcpdump/tshark) untuk peralatan yang tidak boleh
  dikirimi perintah — penting untuk ILS yang koneksinya kritis.
- **Trigger + heartbeat** untuk peralatan yang butuh "pemicu" agar mengirim data.

### 4.3 Kesiapan Jaringan Bandara
- Auto-reconnect dengan **jittered backoff** (hindari badai koneksi).
- **TCP keepalive** dan `setNoDelay` agar koneksi tidak diputus NAT/firewall.
- **Mutex lock per IP:Port** di Modbus wrapper — mencegah tabrakan request
  yang membuat perangkat hang (kasus nyata Datakom D700).
- Buffer framing dengan **deteksi batas frame** dan proteksi **overflow** (128 KB).
- Throttling log & reconnect timer agar CPU/network tetap stabil.

### 4.4 Sudah Teruji di Perangkat Nyata
Banyak parser dibangun dari **hasil sniffing PCAP / reverse engineering**
langsung terhadap perangkat, bukan asumsi dokumentasi:

- Thales 421 — sync marker & struktur paket 92/96 byte dari capture.
- ILS Normarc — trigger `7E 7E 7E` dari PCAP.
- DME Mophien — CRC-16/AUG-CCITT dari pembacaan langsung.
- ASTERIX — SAC/SIC tiap stasiun radar/ADS-B dipetakan lengkap.

Ini adalah bukti **kapabilitas engineering**, bukan sekadar integrasi library.

### 4.5 Skalabilitas Multi-Site
- Parser mendukung identifikasi per **SAC/SIC** dan per **site**.
- Satu UDP multicast ADS-B bisa melayani **banyak station sekaligus**.
- Data di-forward ke pusat via **AMQP 1.0** dengan throttling delta.

### 4.6 Keamanan
- Password user di-hash, session token, role-based access (Admin/Teknisi/User).
- Dynamic parser loading divalidasi (hanya `.js`, basename saja).
- Kredensial tidak ditanam di kode; dibaca dari env/config.

---

## 5. Angka Ringkas untuk Slide

| Metrik | Nilai |
|---|---|
| Modul parser peralatan | **34** |
| Keluarga protokol | **10** (TCP, UDP, Multicast, WebSocket, HTTP, SNMP, Modbus TCP, Modbus RTU, Sniffing, AMQP) |
| Vendor/peralatan didukung | **20+** (Maru, Thales, Normarc, Mophien, Park Air, MARC/PAE, OTE, Schneider, Socomec, Datakom, DSE, Moxa, NetAgent, ASTERIX radar/ADS-B) |
| Domain monitoring | **4** (Navigation, Surveillance, Communication, Support) |
| Mode akuisisi | **4** (active poll, passive stream, passive sniff, trigger/heartbeat) |

---

## 6. Narasi Presentasi (30 Detik)

> "Monitoring ARIFIN dirancang untuk bandara yang peralatannya sangat beragam.
> Dalam satu aplikasi, kami sudah mendukung **34 parser peralatan** dan
> **10 keluarga protokol** — mulai dari SNMP dan Modbus yang standar industri,
> WebSocket dan HTTP, sampai protokol biner proprietary seperti ASTERIX,
> Thales, Normarc, MARC, dan Mophien yang kami urai langsung dari perangkat
> aslinya. Jadi ketika bandara menambah alat baru, kami tidak perlu mengganti
> sistem — cukup menambahkan satu parser, dan alat itu langsung masuk dashboard."

---

## 7. Peta Bukti Teknis (untuk verifikasi)

| Klaim | Lokasi Kode |
|---|---|
| Registry & factory parser | `src/parsers/factory.js` |
| Routing protokol per source | `src/services/network_listener.js` (`startListener`) |
| TCP/UDP/multicast connection | `src/connection/manager.js` |
| Modbus wrapper + lock | `src/utils/modbus_wrapper.js` |
| ASTERIX radar/ADS-B | `src/parsers/asterix_radar.js`, `asterix_adsb.js`, `asterix.js` |
| SNMP | `src/parsers/snmp_system.js`, `snmp_network_basic.js`, `ups_netagent_snmp.js`, `vhf_t6tv_snmp.js` |
| VHF WebSocket | `src/parsers/vhf_t6tv.js` |
| VHF MARC/SLIP | `src/parsers/vhf_marc_rse.js`, `marc_pae.js` |
| ILS Thales/Normarc/Mophien | `src/parsers/ils_*.js` |
| Power/genset Modbus | `src/parsers/pm5560_modbus.js`, `pm5350_modbus.js`, `dse7320_modbus.js`, `datakom_d700_modbus.js`, `diris_a20.js` |
| Passive sniffing | `src/network/sniffer.js`, `startIlsMophienSnifferListener` |
| Uplink AMQP 1.0 | `src/connection/ems.js` |
| Daftar parser terdaftar | `db/equipment_parsing_config.json` |

---

## 8. Rekomendasi Pengembangan Protokol Berikutnya (Opsional)

Untuk memperkuat positioning sebagai platform monitoring bandara menyeluruh:

1. **MQTT / MQTT-SN** — untuk sensor IoT dan perangkat edge.
2. **Modbus RTU Serial langsung** (RS-232/RS-485) — saat ini masih via gateway TCP.
3. **IEC 61850 / DNP3** — jika masuk ke domain kelistrikan/SCADA yang lebih luas.
4. **OPC-UA** — interoperabilitas dengan sistem SCADA pabrikan.
5. **Syslog / SNMP Trap receiver** — monitoring event real-time dari switch/router.
6. **REST API publik + Webhook** — integrasi ke sistem pihak ketiga.

---

*Disusun otomatis dari analisis kode sumber repository Monitoring ARIFIN.*
