# Message Topology Monitoring ARIFIN

Dokumen ini menerapkan skema message yang praktis untuk integrasi cabang dan pusat di project ini.

## Site ID

Set environment variable berikut pada instance cabang (contoh nilai, **bukan kredensial asli**).
Simpan nilai sebenarnya hanya di `.env` lokal atau `db/branch_profile.json` yang tidak di-commit.
Broker yang dipakai adalah **Solace (AMQP 0-9-1)**; nama variabel `RABBITMQ_*` dipertahankan
untuk kompatibilitas kode.

```bash
SITE_ID=WAJJ
MESSAGE_SERVICE_NAME=MONITORING_ARIFIN_BRANCH
CENTRAL_SERVICE_NAME=EMS
TARGET_SERVICE_NAME=EMS
RABBITMQ_HOST=CHANGE_ME_SOLACE_HOST
RABBITMQ_PORT=5672
RABBITMQ_USERNAME=CHANGE_ME_SOLACE_USERNAME
RABBITMQ_PASSWORD=CHANGE_ME_SOLACE_PASSWORD
RABBITMQ_VHOST=CHANGE_ME_SOLACE_VHOST
```

Jika `SITE_ID` tidak diisi, sistem akan memakai `UNKNOWN`.

Sebagai fallback lokal, aplikasi sekarang juga membaca:

- `db/branch_profile.json`
- `db/airport_config.json`

Jadi untuk deployment cabang baru, Anda bisa mulai dari mengganti `branch_profile.json` dan `airport_config.json`, lalu lanjut menyesuaikan equipment dan data source.

## Prioritas Implementasi

Implementasi tahap awal yang sudah disiapkan di kode:

- `equipment.telemetry.received`
- `configuration.threshold.apply`
- `configuration.threshold.applied`
- `configuration.threshold.failed`
- `equipment.snapshot.requested`
- `equipment.snapshot.responded`
- `equipment.activity.received`

## Queue Mapping

| Message Pattern | Message Name | Queue |
| --- | --- | --- |
| `EVENT` | `equipment.telemetry.received` | `Q.COM` / `Q.NAV` / `Q.SUR` / `Q.DAT` / `Q.SUP` |
| `EVENT` | `equipment.status.changed` | `Q.COM` / `Q.NAV` / `Q.SUR` / `Q.DAT` / `Q.SUP` |
| `EVENT` | `equipment.activity.received` | `Q.COM` / `Q.NAV` / `Q.SUR` / `Q.DAT` / `Q.SUP` |
| `EVENT` | `configuration.threshold.applied` | `EVT.CONFIG.RESULT` |
| `EVENT` | `configuration.threshold.failed` | `EVT.CONFIG.RESULT` |
| `COMMAND` | `configuration.threshold.apply` | `CMD.CONFIG.<SITE_ID>` |
| `REQUEST` | `equipment.snapshot.requested` | `REQ.EQUIPMENT.<SITE_ID>` |
| `RESPONSE` | `equipment.snapshot.responded` | `RSP.EQUIPMENT` |

## Activity Log (SNMP Trap & Syslog)

Event activity **baru** (bukan duplikat) dikirim dari cabang dengan message name
`equipment.activity.received` ke queue kategori alat.

Contoh payload:

```json
{
  "activity_id": "evt-123",
  "equipment_id": 1001,
  "equipment_name": "Switch ATS LT 2",
  "category": "Support",
  "airport_code": "WAJJ",
  "source_id": 1779000010053,
  "source_name": "Switch ATS LT 2",
  "source_ip": "172.20.0.53",
  "type": "trap",
  "severity": "warning",
  "activity_category": "linkDown",
  "message": "Link DOWN (ifIndex 5)",
  "count": 1,
  "first_seen": "2026-12-14T02:00:00.000Z",
  "occurred_at": "2026-12-14T02:00:00.000Z",
  "details": {
    "trap_oid": "1.3.6.1.6.3.1.1.5.3",
    "if_index": "5"
  }
}
```

Catatan:

- Event identik dalam 15 detik digabung di cabang (`count++`) dan **tidak dikirim ulang**.
- `ACTIVITY_PUBLISH_ENABLED=false` menonaktifkan publish activity ke pusat.
- Pusat disarankan menyimpan event ini dan menampilkan filter `type`, `severity`, dan `source_ip`.

## Data Switch Audit yang Sudah Dikirim

Data audit switch sudah ikut pada:

- `equipment.telemetry.received` → `data.audit_switch` dan `data.extra_metrics`
- `equipment.snapshot.responded` → `snapshot.sources[].latest_data.audit_switch`

Field utama:

- `health_score`, `total_interfaces`, `active_interfaces`, `down_interfaces`
- `total_in_bps`, `total_out_bps`
- `interfaces[]`: `inBps`/`outBps`, `inErrors`/`outErrors`,
  counter tambahan seperti `inUcastPkts_pps`, `crcErrors_delta`, dan `speedMbps`
- `findings[]`
- `extra_metrics.interface_oids` dan `extra_metrics.custom`

Pusat cukup menambahkan komponen UI yang membaca objek tersebut.

## Header Minimal

Semua message envelope baru memakai struktur:

```json
{
  "header": {
    "message_id": "uuid",
    "message_pattern": "EVENT|COMMAND|REQUEST|RESPONSE",
    "message_name": "equipment.telemetry.received",
    "producer_service": "MONITORING_ARIFIN_BRANCH",
    "producer_site_id": "WAJJ",
    "target_service": "MONITORING_ARIFIN_PUSAT",
    "target_site_id": "PUSAT",
    "occurred_at": "2026-05-29T00:00:00.000Z",
    "sent_at": "2026-05-29T00:00:00.000Z",
    "correlation_id": "uuid",
    "event_type": "telemetry",
    "domain": "equipment",
    "category": "Navigation",
    "category_code": "NAV",
    "equipment_id": 1001,
    "equipment_name": "DVOR Sentani",
    "source_name": "DVOR MAIN"
  },
  "body": {}
}
```

## Aturan Final Routing

- Event equipment ke EMS tetap memakai queue kategori:
  `Q.COM`, `Q.NAV`, `Q.SUR`, `Q.DAT`, `Q.SUP`
- Arti bisnis event dibaca dari header:
  `message_pattern`, `message_name`, `event_type`, `category_code`
- Command dari pusat ke cabang tetap memakai queue per-site:
  `CMD.CONFIG.<SITE_ID>`
- Request dari pusat ke cabang tetap memakai queue per-site:
  `REQ.EQUIPMENT.<SITE_ID>`
- Result dan response tetap memakai queue pusat:
  `EVT.CONFIG.RESULT`, `RSP.EQUIPMENT`

## Inbound Queue Yang Sudah Didukung Cabang

Consumer cabang sekarang listen ke queue berikut untuk site lokal:

- `CMD.CONFIG.<SITE_ID>`
- `CMD.COLLECTOR.<SITE_ID>`
- `CMD.SYSTEM.<SITE_ID>`
- `REQ.EQUIPMENT.<SITE_ID>`
- `REQ.CONFIG.<SITE_ID>`
- `REQ.BRANCH.<SITE_ID>`

Alias sederhana juga didukung:

- `Q.CMD.<SITE_ID>`
- `Q.REQ.<SITE_ID>`

## Inbound Message Yang Sudah Didukung

- `configuration.threshold.apply`
- `collector.refresh_source`
- `collector.reload_config`
- `equipment.snapshot.requested`
- `configuration.snapshot.requested`
- `branch.health.requested`
- `system.sync_clock_check`

Catatan:

- command berisiko tinggi seperti restart PM2 belum dibuka otomatis
- jika pusat ingin command seperti restart service, sebaiknya dibuat message khusus dan allowlist yang ketat

## Endpoint Uji Cepat

Endpoint berikut ditambahkan untuk tahap awal:

- `POST /api/messaging/threshold/apply`
- `POST /api/messaging/equipment-snapshot/request`

Contoh threshold command:

```json
{
  "equipmentId": 1001,
  "targetSiteId": "WAJJ",
  "requestedBy": "user_pusat",
  "applyLocally": true,
  "threshold": {
    "parameter_name": "RF_POWER",
    "warning_high": 90,
    "critical_high": 95
  }
}
```

Contoh snapshot request:

```json
{
  "equipmentId": 1001,
  "targetSiteId": "WAJJ",
  "requestedBy": "user_pusat",
  "respondInline": true
}
```

## Catatan

Dengan model ini:

- queue tetap mudah dipetakan per kategori alat
- header tidak ambigu saat audit atau tracing message
- EMS bisa mencari message berdasarkan queue, `message_name`, `equipment_id`, atau `correlation_id`
