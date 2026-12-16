# Panduan Capture ILS Mophien (LLZ / GP / T-DME)

Dokumen ini untuk menjawab kasus: **ping ke perangkat Normal, tetapi data monitoring hilang/tidak masuk.**

Ketiga parser berikut **tidak mengirim request apa pun** ke perangkat. Datanya diambil dari
**port mirror / SPAN** switch (passive sniffing) memakai `tcpdump` atau `tshark`:

| Parser | Perangkat | Port default |
|---|---|---|
| `ils_mophien_llz` | ILS Localizer Mophien | 38317 |
| `ils_mophien_gp` | ILS Glide Path Mophien | 38317 |
| `dme_mophien_tdme` | DME Mophien T-DME | 38317 |

Karena itu **ping tidak membuktikan data mengalir**. Ping hanya menguji jalur IP biasa,
sedangkan data monitoring lewat jalur mirror yang bisa saja belum diaktifkan di switch
atau diarahkan ke NIC yang salah.

---

## 1. Cek cepat: data masuk atau tidak?

```bash
bun scripts/diagnose-mophien.js
# atau
npm run diagnose:mophien
```

Script akan:

1. Menampilkan semua interface jaringan + IP/netmask.
2. Menampilkan daftar interface yang bisa ditangkap `tcpdump -D` / `tshark -D`.
3. Memilih interface secara otomatis (sama seperti service produksi).
4. Menangkap 20 detik per source (LLZ/GP/T-DME yang ada di `db/equipment_otentication_config.json`).
5. Mengumpankan payload TCP ke **parser asli** lalu melaporkan:
   - paket tertangkap,
   - frame valid (CRC OK),
   - frame CRC gagal,
   - parameter yang berhasil didekode,
   - contoh nilai (DDM/SDM/RF level, dll),
   - statistik `dropped by kernel` dari tcpdump.

Contoh untuk satu perangkat saja:

```bash
bun scripts/diagnose-mophien.js \
  --ip 10.62.3.20 --port 38317 \
  --parser ils_mophien_llz --seconds 30
```

Paksa interface tertentu (kalau auto-detect memilih NIC yang salah):

```bash
bun scripts/diagnose-mophien.js --iface eth3
bun scripts/diagnose-mophien.js --iface "Ethernet 3"
bun scripts/diagnose-mophien.js --iface 5          # index tshark
```

Windows (jalankan PowerShell **sebagai Administrator**, butuh Npcap/Wireshark):

```powershell
bun scripts/diagnose-mophien.js --tool "C:\Program Files\Wireshark\tshark.exe"
```

### Membaca kesimpulan

| Hasil | Arti | Tindakan |
|---|---|---|
| `frames > 0` | Data masuk dan parser valid | Selesai |
| `paket = 0` | Tidak ada paket sama sekali | Cek kabel mirror, konfigurasi SPAN di switch, filter host/port, izin capture |
| `paket > 0`, `frames = 0`, `crcFail = 0` | Paket ada tapi bukan frame perangkat | IP/port salah, atau yang tertangkap traffic lain |
| `crcFail` besar | Frame rusak | Capture drop / mirror terlalu sibuk / duplikasi retransmisi |
| `frames > 0`, `params = 0`, `unknownRegs` besar | Frame valid tapi register tidak dikenali | Mapping register/firmware berbeda — bukan masalah jaringan |

---

## 2. Interface capture sekarang otomatis

Urutan pemilihan interface (`src/network/capture-interface.js`):

1. **Manual override** — jika `network_interface` pada data source diisi.
   Nilai boleh berupa nama (`eth3`, `en0`, `Ethernet 3`) atau index `tshark` (`5`).
2. **Subnet perangkat** — NIC yang satu subnet dengan `ip_address` perangkat.
3. **Default route** — NIC yang dipakai OS untuk mencapai IP perangkat
   (`ip route get` di Linux, `route get` di macOS, `Find-NetRoute` di Windows).
4. **NIC aktif pertama** (bukan loopback).

Jika manual override **tidak ada** di daftar interface (mis. masih `eth3` padahal NIC-nya
`Ethernet 2`), service otomatis beralih ke deteksi otomatis dan menulis alasannya di log:

```
[LLZ-SNIFFER] ...: capture on "en0" — manual override "eth3" tidak ditemukan; auto (default route: en0)
```

Jadi **mengosongkan kolom Network Interface = otomatis**. Kolom itu hanya perlu diisi jika
ada lebih dari satu NIC yang menuju jaringan perangkat dan auto-detect memilih yang salah.

> **Penting untuk NIC mirror khusus:** bila PC monitoring memakai kartu jaringan kedua
> khusus port mirror **tanpa IP address**, NIC tersebut tidak terlihat oleh deteksi subnet
> maupun route. Isi manual, misalnya `Ethernet 4` (Windows) atau `eth1`/`en7` (Linux/macOS).
> Nama tersebut dicocokkan ke daftar `tshark -D` / `tcpdump -D`, jadi tidak perlu tahu index-nya.

---

## 3. Log kesehatan yang bisa dipantau

Setiap 10 detik, service menulis statistik per source:

```
[LLZ-SNIFFER] ILS LLZ | iface=eth3 | 10s: 184 pkt / 210330 B | frame OK=92 CRC-fail=0 | total frame=15234 param=4120 unknownReg=0
```

- `pkt` / `B` — paket dan byte tertangkap pada window 10 detik.
- `frame OK` — frame dengan CRC valid yang diterima parser.
- `CRC-fail` — frame yang CRC-nya tidak cocok (biasanya karena capture drop/duplikasi).
- `param` — jumlah register yang berhasil dipetakan ke parameter.
- `unknownReg` — register yang tidak dikenali (indikasi mapping/firmware beda).

Peringatan otomatis:

- **0 paket selama 30 detik** → peringatan bahwa ping bisa Normal tetapi mirror/SPAN belum
  mengarah ke NIC tersebut.
- **proses capture mati cepat 3x** → jika memakai interface manual, otomatis pindah ke
  deteksi otomatis.
- **`packets dropped by kernel` > 0** → capture kewalahan; kurang filter atau naikkan buffer.
- **tidak ada frame valid selama 60 detik** → status source di dashboard diubah menjadi
  `Offline` (ping tetap `Normal`), sehingga nilai lama tidak lagi tampil seolah-olah hidup.

Bisa diatur lewat environment variable:

```bash
SNIFFER_STALE_MS=60000   # default 60 detik
```

## 3a. Aturan status alat (Offline vs Disconnect)

| Kondisi | Status | Warna |
|---|---|---|
| Data masuk dan nilai normal | `Normal` | hijau |
| Data masuk tetapi ada nilai melewati warning/alarm | `Warning` / `Alert` | kuning / merah |
| **Ping Normal, data kosong / basi** | **`Offline`** | **merah** |
| Ping gagal / host tidak terjangkau | `Disconnect` | abu-abu |

Status ini ditentukan otomatis oleh watchdog dan disimpan di cache ping
(`src/utils/ping_status_cache.js`), sehingga refresh dashboard tidak perlu ping
berulang. Watchdog berjalan tiap 60 detik (dengan masa tenggang 3 menit setelah
service start); watchdog sniffer Mophien mengecek tiap 15 detik dengan ambang
`SNIFFER_STALE_MS` (default 60 detik).

---

## 4. Checklist "ping aman tapi data hilang"

1. Jalankan `bun scripts/diagnose-mophien.js`. Jika `paket = 0`:
   - pastikan port switch tempat PC monitoring terpasang sudah dikonfigurasi sebagai
     **SPAN/mirror destination** untuk port perangkat (bukan hanya "connected"),
   - pastikan VLAN mirror ikut terbawa (beberapa switch perlu `encapsulation replicate`),
   - pastikan kabel mirror terpasang di NIC yang dipilih (lihat log `capture on "..."`).
2. Jika `paket > 0` tetapi frame tidak valid:
   - pastikan `ip_address` dan `tcp_port` pada data source sama dengan perangkat,
   - coba `--verbose` untuk melihat hex payload,
   - bandingkan dengan capture manual Wireshark di PC yang sama.
3. Jika `frames > 0` tetapi nilai di dashboard kosong:
   - lihat `unknownReg` pada log; jika besar, mapping register parser perlu disesuaikan
     dengan firmware perangkat (bukan masalah ETH/jaringan).
4. Pastikan service punya izin capture:
   - Linux: jalankan sebagai root atau beri `CAP_NET_RAW` pada binary tcpdump/tshark,
   - Windows: install **Npcap** (bagian dari Wireshark) dan jalankan service sebagai
     Administrator.

---

## 5. Perbaikan yang dilakukan

1. **Frame hilang saat CRC terpotong** (`src/parsers/ils_mophien_*.js`, `dme_mophien_tdme.js`):
   dulu, jika ETX dan 2 byte CRC jatuh di segmen TCP berbeda, frame dibuang total.
   Sekarang buffer ditahan sampai CRC lengkap.
2. **Payload diambil utuh** (`src/services/network_listener.js`):
   dulu payload dipotong mulai byte STX pertama pada tiap paket, sehingga sisa frame
   yang berlanjut ke paket berikutnya hilang. Sekarang payload TCP diekstrak dari header
   Ethernet/IP/TCP (termasuk VLAN, IPv6, dan `-i any`), sehingga frame lintas segmen utuh.
3. **Buffering baris tcpdump**: output `tcpdump` yang terpotong di tengah baris tidak lagi
   menghasilkan paket rusak.
4. **Deteksi interface otomatis** + validasi + fallback (lihat bagian 2).
5. **Log kesehatan capture** tiap 10 detik + deteksi 0 paket + watchdog data basi.
6. **Aturan status Offline vs Disconnect** (lihat bagian 3a): ping Normal + data kosong
   tidak lagi dipaksa menjadi `Disconnect` (abu-abu), melainkan `Offline` (merah).
   Berlaku konsisten di daftar alat, detail alat, peta, statistik, dan publish ke Pusat.
7. **Diagnostic tool** `scripts/diagnose-mophien.js`.
