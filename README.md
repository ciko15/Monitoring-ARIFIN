# CIKO - Monitoring ARIFIN (Advanced Real-time Interface)

Sistem monitoring peralatan navigasi dan komunikasi penerbangan secara real-time dengan dukungan multi-protokol (UDP, TCP, SNMP, Modbus) dan visualisasi geografis.

## 📚 Dokumentasi & Unit Test

- Dokumentasi lengkap (Markdown + diagram): [`docs/README.md`](docs/README.md) dan [`docs/DOKUMENTASI_LENGKAP.md`](docs/DOKUMENTASI_LENGKAP.md)
- Halaman dokumentasi siap buka di browser (dengan gambar diagram): [`docs/index.html`](docs/index.html)
- Dokumen Word (gambar tertanam): [`docs/Dokumentasi-Monitoring-ARIFIN.docx`](docs/Dokumentasi-Monitoring-ARIFIN.docx)
- Dokumentasi unit test lengkap: [`docs/DOKUMENTASI_UNIT_TEST.md`](docs/DOKUMENTASI_UNIT_TEST.md) · Word: [`docs/Dokumentasi-Unit-Test-Monitoring-ARIFIN.docx`](docs/Dokumentasi-Unit-Test-Monitoring-ARIFIN.docx)
- Unit test semua fitur: `npm test` (panduan ringkas di [`docs/PENGUJIAN.md`](docs/PENGUJIAN.md))

## 🚀 Cara Menjalankan Aplikasi

### Persyaratan Sistem
- **Bun Runtime** (Direkomendasikan) atau **Node.js v18+**
- **Sistem Operasi**: Linux, macOS, atau Windows
- **Port Default**: 3100

### Instalasi & Menjalankan (Development)
```bash
# 1. Install dependensi
npm install

# 2. Jalankan aplikasi (Development mode)
npm run dev
```

### Jalankan di Produksi (PM2)
Sangat disarankan menggunakan PM2 agar aplikasi otomatis berjalan kembali jika server restart atau aplikasi crash.
```bash
# 1. Setup PM2 (Sekali saja)
npm run pm2:setup

# 2. Jalankan dan simpan konfigurasi
npm run pm2:start
npm run pm2:save
```

### Jalankan di Produksi (Windows)
Gunakan konfigurasi khusus Windows agar PM2 memanggil Bun dengan benar.
```bash
npm run pm2:start:windows
npm run pm2:save
```

#### Setup Auto-Start di Windows
Untuk membuat aplikasi otomatis start saat Windows boot/login:

1. **Jalankan sebagai Administrator**:
   - Klik kanan `setup_task_scheduler.bat`
   - Pilih "Run as administrator"

2. **Atau manual dengan PowerShell (as Admin)**:
   ```powershell
   # Buat scheduled task
   $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c cd /d "C:\Users\CNSA SENTANI\Downloads\Monitoring-ARIFIN-main" && npx pm2 resurrect'
   $trigger = New-ScheduledTaskTrigger -AtLogOn
   $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
   Register-ScheduledTask -TaskName 'MonitoringARIFIN_PM2' -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest -Force
   ```

3. **Verifikasi**:
   - Buka Task Scheduler (search "Task Scheduler")
   - Cari task "MonitoringARIFIN_PM2"
   - Task akan berjalan saat user login dan restore PM2 processes

---

## 🔒 Sistem Keamanan & User Management

### Login & Autentikasi
Sistem menggunakan **Hashed Passwords** (keamanan tinggi) dan **Session-based Token**.
- **Admin Awal**: dibuat saat instalasi. Segera ganti password setelah login pertama; jangan gunakan kredensial default.
- **Session Timeout**: Otomatis logout jika token tidak valid.

### Level Pengguna (Roles)
1. **Admin**: Akses penuh ke seluruh menu (Konfigurasi, User Management, Network Tools).
2. **Teknisi**: Akses ke Dashboard, History Logs, dan Network Tools. Tidak dapat menghapus konfigurasi alat.
3. **User**: Hanya akses Monitoring Dashboard (Read-only).

---

## 🔐 Keamanan & Deployment (Solace AMQP)

- **Repository harus privat.** Aplikasi ini memuat topologi dan konfigurasi internal; jangan publikasikan repo atau fork-nya.
- **Kredensial tidak boleh di-commit.** Simpan kredensial per-site di `.env` (lokal) atau `db/branch_profile.json` (lokal, sudah di-ignore). `.env.example` hanya berisi placeholder.
- **Broker memakai Solace (AMQP 0-9-1).** Nama variabel environment `RABBITMQ_*` dipertahankan agar kode lama tetap kompatibel.
- **Rotasi kredensial** yang pernah terekspos: user/password Solace, API key radar, SNMP community, dan password user aplikasi. Ganti juga token akses GitHub yang pernah tertulis di URL remote.
- **Push/pull aman:**
  - Jalankan `git pull --rebase` sebelum push.
  - Jangan commit file runtime (`db/*.db`, `logs/`, dump PM2, `.env`).
  - Jika terjadi konflik pada file runtime, hentikan dan koordinasikan; jangan `force push` ke branch bersama.
- **Hak akses:** gunakan akun GitHub per-teknis dengan akses minimum, dan autentikasi via SSH/credential manager (bukan token di URL remote).

---

## 🧾 Activity Log (SNMP Trap & Syslog)

- Listener menerima **SNMP trap (UDP)** dan **syslog (UDP)** dari switch.
- Aktifkan/nonaktifkan via `ACTIVITY_LISTENER_ENABLED`; atur port dengan `SNMP_TRAP_PORT` (default `162`) dan `SYSLOG_PORT` (default `514`).
- Port `<1024` membutuhkan root / capability `NET_BIND_SERVICE`. Jika aplikasi berjalan sebagai user biasa, gunakan port `>1024` dan arahkan switch ke port tersebut.
- Konfigurasi di switch (contoh, sesuaikan vendor): `snmp-server host <IP_SERVER> traps version 2c <community>` dan `logging host <IP_SERVER>`.
- Event disimpan maksimal **5000 terakhir** di `db/switch_activity_log.json` (di-ignore git) dan dapat dilihat di **Switch Audit → Activity Log**.
- Event identik dalam 15 detik digabung (counter) untuk mencegah banjir trap.
- Event **baru** juga dipublikasikan ke pusat sebagai `equipment.activity.received`; nonaktifkan dengan `ACTIVITY_PUBLISH_ENABLED=false`.

---

## 📋 SOP Penggunaan per Menu

### 1. Monitoring Dashboard (Peta & List)
- **Tujuan**: Memantau status kesehatan seluruh peralatan secara visual.
- **Indikator Status**:
    - 🟢 **Normal**: Semua parameter dalam ambang batas aman.
    - 🟡 **Warning**: Satu atau lebih parameter melewati batas peringatan.
    - 🔴 **Alarm/Fail**: Parameter kritis melewati batas bahaya.
    - ⚪ **Disconnect**: Server tidak menerima data dari alat (Timeout > 4 menit).
- **Aksi**: Klik ikon alat di peta atau daftar untuk melihat panel detail parameter real-time.

### 2. History Logs
- **Tujuan**: Melakukan audit data historis peralatan.
- **Penggunaan**: Pilih alat dari dropdown, pilih rentang waktu, lalu klik filter.
- **Penyimpanan**: Sistem melakukan **Auto-Cleanup** setiap jam **00:00 UTC**. Data log yang lebih tua dari **2 hari** akan dihapus otomatis untuk menjaga performa server.

### 3. Configuration (Master Data)
- **Bandara**: Mengatur lokasi pusat monitoring.
- **Equipment**: Menambah unit alat. Setiap alat harus memiliki koordinat di peta.
- **Data Source**: Menghubungkan alat ke sensor/IP tertentu. 
    - Gunakan fitur **"Pick from Map"** untuk menentukan lokasi spesifik sensor.
    - Secara default, lokasi sensor akan mengikuti lokasi alat induk.
- **Limitation**: Mengatur nilai ambang batas (Threshold). Nilai ini yang menentukan kapan alat berubah status menjadi Warning atau Alarm.
    - Satu sumber data: **`db/limitation_config.json`**. Setiap baris diikat ke parser tertentu lewat `target_parsers`, jadi tiap merk/parser punya ambangnya sendiri dan tidak saling tumpang tindih.
    - Set ILS saat ini: Thales LLZ, Thales GP, Normac LLZ, Normac GP (field mengikuti output parser masing-masing).
- **Switch Audit OID**: Menambah/mengubah OID counter paket, CRC/alignment, atau OID vendor langsung dari aplikasi (tanpa koding), lengkap dengan threshold dan tombol **Test OID**.
- **Parsing**: Mengelola skrip pembaca data. Mendukung penambahan parser baru secara dinamis dengan mengunggah file skrip ke folder `src/parsers/`.

### 4. Sinkronisasi Pusat → Cabang

- **Otomatis**: Saat node **pusat** (`IS_CENTRAL=true`) mengubah Configuration (Equipment, Data Source, Limitasi, Parsing, dll), `SyncManager` langsung mengirim payload terbaru ke semua cabang yang terdaftar di `db/airport_config.json` (`ipBranch`).
- **Limitasi**: `db/limitation_config.json` ikut tersinkron. Cabang yang menerima akan menulis file tersebut lalu me-restart PM2 agar konfigurasi baru dipakai.
- **Manual resync**: `POST /api/limitations/push-to-branches` (role `superadmin`/`admin`/`user_pusat`) mengirim ulang seluruh limitasi ke semua cabang, beserta status per cabang. Berguna jika ada cabang yang sempat offline saat perubahan dilakukan.
- **Keamanan**: Endpoint penerima di cabang (`POST /api/sync/config`) memvalidasi header `X-Sync-Token`.
- **Arah balik**: Perubahan dari cabang juga dikirim ke pusat (Message Broker / `pushSyncToTOC`), sehingga pusat bisa menetapkan nilai baku lalu menyebarkannya kembali.

### 5. Network Tools (Analisis Jaringan)
- **Interface Stats**: Memantau penggunaan bandwidth pada network interface server.
- **Packet Sniffer**: Menangkap trafik masuk untuk melihat isi data mentah (raw data) yang dikirim alat. Sangat berguna untuk troubleshooting parser yang salah.
- **TCP Analyzer**: Mengetes konektivitas ke IP & Port tertentu dan memvalidasi "Sync Marker" data untuk memastikan integritas data dari peralatan.

---

## 🛠️ Pemeliharaan (Maintenance)

- **Logs**: File log PM2 tersimpan di folder `./logs/`.
- **Database**: Menggunakan file JSON di folder `./db/`. Lakukan backup rutin pada folder ini.
- **Update Parser**: Jika ada alat tipe baru, tambahkan parser di `src/parsers/` dan daftarkan di menu Configuration > Parsing.

---
*CIKO Monitoring System - Developed for High Availability & Real-time Reliability.*
