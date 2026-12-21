# Katalog API HTTP

Semua route didefinisikan di `src/server.ts` (ElysiaJS, default port `3100`).
Catatan autentikasi: saat ini middleware `authenticate`/`authorize` di
`src/server.ts` di-bypass (selalu dianggap `superadmin`) atas permintaan
operator. Kolom **Role** di bawah mencatat role yang dideklarasikan pada route
untuk referensi bila bypass diaktifkan kembali.

## Umum & Static

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/` , `/index.html` | Halaman dashboard (`public/index.html`). |
| GET | `/favicon.ico` | Favicon/icon. |
| GET | `/api/test-chain` | Smoke test router. |
| GET | `/health` | Status runtime, role, pipeline mode, uptime, status EMS, statistik queue, memori. |
| POST | `/api/sync/config` | Endpoint penerima sinkronisasi cabang. Wajib header `X-Sync-Token: ARIFIN-SYNC-2026`; body `{ configType, payload }`; `configType` ∈ `equipment, airports, parsers, auth, limitations, templates, users, sup-category`. |
| POST | `/api/proxy` | Proxy HTTP GET/JSON ke URL eksternal (timeout 10 detik). Body `{ url, method, headers }`. |

## Autentikasi & User Management

| Method | Path | Keterangan |
| --- | --- | --- |
| POST | `/api/login` | Body `{ username, password }`; mengembalikan `token`, `user`. |
| POST | `/api/register` | Registrasi user baru dengan role `user`. |
| GET | `/api/users` | Daftar user (role: superadmin/admin). |
| POST | `/api/users` | Tambah user (superadmin). |
| PUT | `/api/users/:id` | Ubah user (superadmin). |
| DELETE | `/api/users/:id` | Hapus user (superadmin). |

## Dashboard & Equipment

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/equipment/stats` | Ringkasan status peralatan (`total`, `normal`, `warning`, `alert`, `offline`, `disconnect`, `byCategory`). |
| GET | `/api/airports` | Daftar bandara + status agregat & jumlah peralatan aktif. |
| GET | `/api/branches` | Alias daftar bandara (`getAllAirports`). |
| GET | `/api/equipment` | Query: `branchId`, `category`, `isActive` (`all`/`false`/true), `page`, `limit`, `includeData`. |
| GET | `/api/equipment/logs` | Query: `equipmentId`, `source`, `from`, `to`, `page`, `limit`. |
| GET | `/api/equipment/:id` | Detail peralatan + config, komponen, limitasi, template. |
| POST | `/api/equipment` | Tambah peralatan (role superadmin/admin/user_pusat/teknisi_cabang). |
| PUT | `/api/equipment/:id` | Ubah peralatan. |
| DELETE | `/api/equipment/remove/:id` | Hapus peralatan beserta data source-nya. |
| GET | `/api/equipment/discover-marc` | Query `ip`, `port` (default 950), `rse_range` (`1-100`). |
| GET | `/api/equipment/:id/ping` | Ping multi-tier peralatan. |
| POST | `/api/equipment/ping` | Ping manual body `{ ip }`. |
| GET | `/api/equipment/:id/chart/aggregated` | Query `tf=60m|24h|7d|30d|1y`; data grafik dari file log. |
| GET | `/api/history-logs` | Query `page`, `limit`, `search`, `startDate`, `endDate`; pencarian log file. |

## Ping Tool

| Method | Path | Keterangan |
| --- | --- | --- |
| POST | `/api/ping/start` | Body `{ ip, interval }` (interval 1–60 detik); menjalankan ping berkala. |
| POST | `/api/ping/stop` | Menghentikan ping aktif. |
| GET | `/api/ping/status` | Status & hasil ping aktif. |
| GET | `/api/ping/results` | Hasil ping aktif. |

## Master Data & Konfigurasi

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/parsing-configs`, `/api/snmp/templates` | Daftar registry parser/template. |
| GET | `/api/parsing-configs/:id` | Detail parser/template. |
| POST | `/api/parser/test` | Body `{ connectionType, parserConfig, sampleData }` → hasil parse. |
| GET | `/api/templates`, `/api/templates/:id` | Daftar/detail template SNMP. |
| POST/PUT/DELETE | `/api/templates`, `/api/templates/:id` | CRUD template SNMP (role superadmin/admin/user_pusat). |
| GET | `/api/sup-categories`, `/api/sup-categories/:category` | Daftar sup kategori / per kategori. |
| PUT | `/api/sup-categories/:category` | Update sub kategori. |
| GET | `/api/otentication/:equipmentId` | Data source/otentikasi peralatan. |
| POST | `/api/otentication` | Tambah data source. |
| DELETE | `/api/otentication/:equipmentId` | Hapus data source peralatan. |
| GET | `/api/limitations/:equipmentId` | Limitasi yang berlaku untuk peralatan. |
| PUT | `/api/limitations` | Update limitasi. |
| POST | `/api/limitations/push-to-branches` | Kirim ulang seluruh limitasi ke cabang (role superadmin/admin/user_pusat). |
| GET | `/api/airports/:id` | Detail bandara. |
| POST/PUT/DELETE | `/api/airports`, `/api/airports/:id` | CRUD bandara (role sesuai route). |
| GET | `/api/airports/gateway-status?airportId=` | Cek ping gateway (`ipBranch`). |
| GET | `/api/config/limitations` | Publik: seluruh limitasi. |
| GET | `/api/config/authentications` | Publik: seluruh data source. |
| GET | `/api/config/parsings` | Publik: seluruh parsing config. |
| GET | `/api/config/categories` | Publik: kategori. |
| GET | `/api/config/sup-categories` | Publik: sup kategori. |
| GET/PUT | `/api/config/branch-profile` | Baca/ubah profil cabang. |
| POST/PUT/DELETE | `/api/config/limitations`, `/api/config/limitations/:id` | CRUD limitasi (role superadmin/admin). |
| POST/PUT/DELETE | `/api/config/authentications`, `/api/config/authentications/:id` | CRUD data source. |
| POST/PUT/DELETE | `/api/config/parsings`, `/api/config/parsings/:id` | CRUD parsing config. |
| POST/DELETE | `/api/config/sup-categories`, `/api/config/sup-categories/:id` | Tambah/hapus sup kategori. |

## Threshold & Messaging

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/equipment/:id/thresholds` | Daftar threshold peralatan. |
| POST | `/api/equipment/:id/thresholds` | Tambah threshold; publish `configuration.threshold.applied`/`failed`. |
| PUT | `/api/equipment/:id/thresholds/:thresholdId` | Ubah threshold; publish hasil. |
| DELETE | `/api/equipment/:id/thresholds/:thresholdId` | Hapus threshold. |
| POST | `/api/messaging/threshold/apply` | Publish command `configuration.threshold.apply`; opsional `applyLocally`. |
| POST | `/api/messaging/equipment-snapshot/request` | Publish request snapshot & opsional respons inline. |
| POST | `/api/equipment/sync-to-pusat` | Body `{ equipmentIds: [] }`; publish batch konfigurasi alat ke pusat. |

## Network Tools

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/network/interfaces` | Daftar interface jaringan. |
| GET | `/api/network/ifstats` | Interface + statistik lalu lintas. |
| GET | `/api/network/stats` | Statistik jaringan. |
| GET | `/api/network/snmp-oid-catalog` | Query `profile` opsional; katalog OID. |
| POST | `/api/network/ping` | Body `{ host, count }`. |
| GET | `/api/network/sniffer/packets` | Query filter paket sniffer. |
| GET | `/api/network/sniffer/stats` | Statistik sniffer. |
| POST | `/api/network/sniffer/start` | Body `{ interface }`. |
| POST | `/api/network/sniffer/stop` | Stop capture. |
| POST | `/api/network/sniffer/clear` | Bersihkan buffer paket. |
| GET | `/api/network/local-info` | Info jaringan lokal. |
| GET | `/api/network/system-info` | Info sistem jaringan. |
| GET | `/api/network/arp-table` | ARP table. |
| GET | `/api/network/discover-devices` | Discovery perangkat jaringan. |
| GET | `/api/network/discover-snmp?community=` | Discovery perangkat SNMP. |
| POST | `/api/network/tcp-test` | Body `{ gatewayIp, deviceIp, port, syncMarker }`. |
| POST | `/api/network/tcp-scan` | Body `{ deviceIp, startPort, endPort }`. |
| POST | `/api/network/snmp-get` | Body `{ ip, port, community, version, oid }`. |
| POST | `/api/network/snmp-walk` | Body permintaan SNMP walk (lihat `server.ts`). |
| GET | `/api/sniffer/export?format=json|csv` | Export paket sniffer. |
| POST | `/api/snmp/test` | Legacy test SNMP GET. |
| GET | `/api/snmp/data/:id` | Ambil data SNMP peralatan (cache fallback). |

## Audit Switch & Activity Log

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/switch-audit/config` | Konfigurasi efektif + default OID switch audit. |
| PUT | `/api/switch-audit/config` | Simpan konfigurasi OID/threshold. |
| DELETE | `/api/switch-audit/config` | Reset ke default. |
| POST | `/api/switch-audit/test-oid` | Body `{ source_id, oid }`; snmpwalk subtree OID pada data source. |
| GET | `/api/switch-audit/events` | Query `limit`, `offset`, `type`, `severity`, `source_ip`, `since`, `q`; menyertakan status listener. |
| DELETE | `/api/switch-audit/events` | Bersihkan Activity Log. |
| GET | `/api/switch-audit/events/status` | Status listener activity (enabled, port, jumlah event). |

## Server Audit & System

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/server-audit/watchlist` | Query `host` opsional; baca `db/server_watchlist_config.json`. |
| POST | `/api/server-audit/watchlist` | Body `{ host, apps: [] }`; perbarui watchlist host. |
| POST | `/api/system/hard-reset` | Body `{ password }` (`smart1234`); menjalankan `reset_aplikasi.bat` (Windows). |
| POST | `/api/system/command` | Body `{ command }`; hanya perintah berawalan `pm2 ` (role superadmin/admin). |

## Utils

| Method | Path | Keterangan |
| --- | --- | --- |
| GET | `/api/utils/ping` | Health check API utils. |
| GET | `/api/utils/list-files?path=` | Daftar file dalam root proyek (path dibatasi agar tidak keluar `process.cwd()`). |

## Format Respons Error

Error handler global mengembalikan:

```json
{
  "success": false,
  "message": "Pesan error",
  "type": "NamaError"
}
```

Untuk route tidak ditemukan (`NOT_FOUND`) status `404` dengan
`message: "Endpoint NOT_FOUND..."`.
