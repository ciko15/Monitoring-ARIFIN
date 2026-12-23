const db = require('../../db/database');
const { publishMessage, publishCategorizedEvent, normalizeSiteId } = require('../connection/ems');

async function getBranchProfile() {
    try {
        return await db.readBranchProfile();
    } catch (_) {
        return {};
    }
}

async function getLocalSiteId() {
    const profile = await getBranchProfile();
    return normalizeSiteId(process.env.SITE_ID || process.env.AIRPORT_SITE_ID || profile.siteId || profile.airportCode || 'UNKNOWN');
}

async function getAirportCode() {
    try {
        const airportConfig = await db.readAirportConfig();
        const airport = Array.isArray(airportConfig) && airportConfig.length > 0 ? airportConfig[0] : airportConfig;
        return airport?.code || airport?.siteId || await getLocalSiteId();
    } catch (_) {
        return await getLocalSiteId();
    }
}

async function getBranchServiceName() {
    const profile = await getBranchProfile();
    return process.env.MESSAGE_SERVICE_NAME || profile.services?.producer || 'MONITORING_ARIFIN_BRANCH';
}

async function getCentralServiceName() {
    const profile = await getBranchProfile();
    return process.env.CENTRAL_SERVICE_NAME || process.env.TARGET_SERVICE_NAME || profile.services?.target || 'EMS';
}

const telemetryThrottleCache = new Map();
const THROTTLE_INTERVAL_MS = 60 * 1000; // 60 seconds (Delta sync)
const HARD_THROTTLE_INTERVAL_MS = 5 * 1000; // 5 seconds (Hard limit)

async function publishEquipmentTelemetry(datalog, equipment = {}, options = {}) {
    const cacheKey = `${datalog.equipmentId || ''}-${datalog.source || ''}`;
    const sourceStatus = datalog.source_status || datalog.status || 'Normal';
    // Status alat gabungan dari SEMUA data source (contoh: 1 Normal + 1 Disconnect => Warning)
    const equipmentStatus = datalog.equipment_status
        || (typeof db.computeEquipmentStatusFromLastData === 'function'
            ? db.computeEquipmentStatusFromLastData(equipment.lastData, null)
            : null)
        || equipment.status
        || datalog.status
        || 'Normal';

    const payloadHash = JSON.stringify(datalog.data || {}) + '|' + (datalog.status || '') + '|' + equipmentStatus;
    const now = Date.now();
    const lastSent = telemetryThrottleCache.get(cacheKey);
    // Transisi status (source maupun alat) harus segera sampai ke Pusat, jangan ditahan throttle.
    const isStatusTransition = !!lastSent && (
        lastSent.sourceStatus !== sourceStatus || lastSent.equipmentStatus !== equipmentStatus
    );

    if (lastSent && !options.bypassThrottle && !isStatusTransition) {
        const timeSinceLastSent = now - lastSent.time;
        const parsingId = datalog.source_parsing_id
            || datalog.parsing_id
            || (datalog.data && datalog.data._parsing_id)
            || (datalog.connection_type && datalog.connection_type !== 'system' ? datalog.connection_type : '')
            || '';
        const isAsterix = parsingId === 'asterix_radar' || parsingId === 'asterix_adsb';
        let hardLimitMs = isAsterix ? 1000 : HARD_THROTTLE_INTERVAL_MS;
        let maxThrottleMs = THROTTLE_INTERVAL_MS;
        try {
            const profile = await getBranchProfile();
            if (isAsterix && profile && profile.emsAsterixIntervalMs) {
                hardLimitMs = Math.max(500, Number(profile.emsAsterixIntervalMs));
            } else if (profile && profile.emsTelemetryIntervalSeconds) {
                maxThrottleMs = Math.max(5000, Number(profile.emsTelemetryIntervalSeconds) * 1000);
            }
        } catch (_) {}

        // Hard throttle: Never publish more often than hardLimitMs, even if data changes
        if (timeSinceLastSent < hardLimitMs) {
            return Promise.resolve(null);
        }

        // Delta-sync: skip if data is identical and interval hasn't passed
        if (lastSent.hash === payloadHash && timeSinceLastSent < maxThrottleMs) {
            return Promise.resolve(null);
        }
    }

    telemetryThrottleCache.set(cacheKey, {
        hash: payloadHash,
        time: now,
        sourceStatus,
        equipmentStatus
    });
    const airportCode = await getAirportCode();
    
    const parsingId = datalog.source_parsing_id
        || datalog.parsing_id
        || (datalog.data && datalog.data._parsing_id)
        || (datalog.connection_type && datalog.connection_type !== 'system' ? datalog.connection_type : '')
        || '';
    const isDead = String(datalog.status || '').toLowerCase() === 'disconnect' || String(datalog.status || '').toLowerCase() === 'offline' || String(datalog.status || '').toLowerCase() === 'error';
    const finalData = {
        ...(datalog.data || {}),
        ...(parsingId ? { _parsing_id: parsingId } : {})
    };
    if (isDead) {
        finalData.connectivity = 'Disconnected';
        if (finalData.status_label) {
            finalData.status_label = datalog.status || 'Disconnect';
        }
    }

    const sourceType = (finalData && finalData.source_type)
        || (parsingId === 'asterix_adsb' ? 'adsb' : null)
        || (datalog.source_type || null);

    const payload = {
        equipment_id: datalog.equipmentId,
        equipment_name: datalog.equipment_name,
        category: equipment.category || null,
        airport_code: airportCode,
        airport_name: datalog.airport_name || null,
        source: datalog.source,
        source_id: datalog.source_id || datalog.source,
        source_name: datalog.source_name || datalog.source,
        source_parsing_id: parsingId,
        parsing_id: parsingId,
        connection_type: datalog.connection_type,
        ...(sourceType ? { source_type: sourceType } : {}),
        status: datalog.status,
        source_status: sourceStatus,
        equipment_status: equipmentStatus,
        logged_at: datalog.logged_at,
        data: finalData
    };

    // console.log("[EMS-PAYLOAD]", JSON.stringify(payload)); /* FIXED BUG */
    return publishCategorizedEvent(
        equipment.category || 'Support',
        'equipment.telemetry.received',
        payload,
        {
            producerService: options.producerService || await getBranchServiceName(),
            producerSiteId: options.producerSiteId || await getLocalSiteId(),
            targetService: options.targetService || await getCentralServiceName(),
            targetSiteId: options.targetSiteId || 'PUSAT',
            occurredAt: datalog.logged_at,
            correlationId: options.correlationId,
            eventType: 'telemetry',
            domain: 'equipment',
            equipmentId: datalog.equipmentId,
            equipmentName: datalog.equipment_name,
            sourceName: datalog.source
        }
    );
}

async function publishEquipmentStatusChanged(equipment = {}, status, error = null, options = {}) {
    const airportCode = await getAirportCode();
    
    // console.log("[EMS-PAYLOAD]", JSON.stringify(payload)); /* FIXED BUG */
    return publishCategorizedEvent(
        equipment.category || 'Support',
        'equipment.status.changed',
        {
            equipment_id: equipment.id,
            equipment_name: equipment.name,
            category: equipment.category || null,
            airport_code: airportCode,
            status,
            message: error || null,
            changed_at: options.changedAt || new Date().toISOString()
        },
        {
            producerService: options.producerService || await getBranchServiceName(),
            producerSiteId: options.producerSiteId || await getLocalSiteId(),
            targetService: options.targetService || await getCentralServiceName(),
            targetSiteId: options.targetSiteId || 'PUSAT',
            occurredAt: options.changedAt,
            correlationId: options.correlationId,
            eventType: 'status',
            domain: 'equipment',
            equipmentId: equipment.id,
            equipmentName: equipment.name
        }
    );
}

async function publishThresholdApplyCommand(command = {}) {
    const targetSiteId = command.targetSiteId || await getLocalSiteId();

    return publishMessage(
        'COMMAND',
        'configuration.threshold.apply',
        {
            equipment_id: command.equipmentId,
            threshold: command.threshold || {},
            requested_by: command.requestedBy || 'api',
            notes: command.notes || null
        },
        {
            producerService: command.producerService || await getCentralServiceName(),
            producerSiteId: command.producerSiteId || 'PUSAT',
            targetService: command.targetService || await getBranchServiceName(),
            targetSiteId,
            correlationId: command.correlationId
        }
    );
}

async function publishThresholdResult(messageName, result = {}) {
    return publishMessage(
        'EVENT',
        messageName,
        {
            equipment_id: result.equipmentId,
            threshold_id: result.thresholdId || null,
            threshold: result.threshold || null,
            result: result.result || 'processed',
            reason: result.reason || null,
            processed_at: result.processedAt || new Date().toISOString()
        },
        {
            producerService: result.producerService || await getBranchServiceName(),
            producerSiteId: result.producerSiteId || await getLocalSiteId(),
            targetService: result.targetService || await getCentralServiceName(),
            targetSiteId: result.targetSiteId || 'PUSAT',
            occurredAt: result.processedAt,
            correlationId: result.correlationId
        }
    );
}

async function publishEquipmentSnapshotRequested(request = {}) {
    const targetSiteId = request.targetSiteId || await getLocalSiteId();

    return publishMessage(
        'REQUEST',
        'equipment.snapshot.requested',
        {
            equipment_id: request.equipmentId,
            source_name: request.sourceName || null,
            requested_by: request.requestedBy || 'api'
        },
        {
            producerService: request.producerService || await getCentralServiceName(),
            producerSiteId: request.producerSiteId || 'PUSAT',
            targetService: request.targetService || await getBranchServiceName(),
            targetSiteId,
            correlationId: request.correlationId
        }
    );
}

async function buildEquipmentSnapshot(equipmentId) {
    const equipment = await db.getEquipmentById(equipmentId);
    if (!equipment) return null;

    const airport = await db.getAirportById(equipment.airportId);
    const sources = await db.getOtenticationByEquipment(equipmentId);
    const thresholds = await db.getThresholdsByEquipment(equipmentId);
    const recentLogs = await db.getEquipmentLogs({ equipmentId, limit: 20 });

    return {
        snapshot_at: new Date().toISOString(),
        equipment: {
            id: equipment.id,
            code: equipment.code || null,
            name: equipment.name,
            category: equipment.category || null,
            status: equipment.status || null,
            airport_id: equipment.airportId || null,
            airport_name: airport?.name || null,
            is_active: equipment.isActive
        },
        sources: sources.map(source => ({
            id: source.id,
            name: source.name,
            ip_address: source.ip_address || null,
            tcp_port: source.tcp_port || null,
            udp_port: source.udp_port || null,
            parsing_id: source.parsing_id || null,
            latest_data: equipment.lastData?.[source.name] || null
        })),
        thresholds,
        recent_logs: recentLogs.data || []
    };
}

async function buildConfigurationSnapshot() {
    const { getVersionInfo } = require('../utils/app_version');
    const versionInfo = getVersionInfo();
    const [branchProfile, airport, equipmentResult, sources, parsers, limitations] = await Promise.all([
        db.readBranchProfile(),
        db.readAirportConfig(),
        db.getAllEquipment({ limit: 10000, isActive: 'all' }),
        db.getAllOtentication(),
        db.getAllParsingConfigs(),
        db.getAllLimitations()
    ]);

    return {
        snapshot_at: new Date().toISOString(),
        app_version: versionInfo.app_version,
        app_version_number: versionInfo.app_version_number,
        version_changes: versionInfo.version_changes,
        version_history: versionInfo.version_history,
        branch_profile: branchProfile,
        airport,
        equipment: equipmentResult.data || equipmentResult || [],
        sources,
        parsers,
        limitations
    };
}

async function publishEquipmentSnapshotResponded(response = {}) {
    return publishMessage(
        'RESPONSE',
        'equipment.snapshot.responded',
        {
            equipment_id: response.equipmentId,
            snapshot: response.snapshot
        },
        {
            producerService: response.producerService || await getBranchServiceName(),
            producerSiteId: response.producerSiteId || await getLocalSiteId(),
            targetService: response.targetService || await getCentralServiceName(),
            targetSiteId: response.targetSiteId || 'PUSAT',
            occurredAt: response.snapshot?.snapshot_at,
            correlationId: response.correlationId
        }
    );
}

async function publishConfigurationSnapshotResponded(response = {}) {
    return publishMessage(
        'RESPONSE',
        'configuration.snapshot.responded',
        {
            snapshot: response.snapshot
        },
        {
            producerService: response.producerService || await getBranchServiceName(),
            producerSiteId: response.producerSiteId || await getLocalSiteId(),
            targetService: response.targetService || await getCentralServiceName(),
            targetSiteId: response.targetSiteId || 'PUSAT',
            occurredAt: response.snapshot?.snapshot_at,
            correlationId: response.correlationId
        }
    );
}

async function publishBranchHealthResponded(response = {}) {
    return publishMessage(
        'RESPONSE',
        'branch.health.responded',
        {
            health: response.health
        },
        {
            producerService: response.producerService || await getBranchServiceName(),
            producerSiteId: response.producerSiteId || await getLocalSiteId(),
            targetService: response.targetService || await getCentralServiceName(),
            targetSiteId: response.targetSiteId || 'PUSAT',
            occurredAt: response.health?.responded_at,
            correlationId: response.correlationId
        }
    );
}

async function publishCollectorRefreshResult(success, result = {}) {
    return publishMessage(
        'EVENT',
        success ? 'collector.refresh.completed' : 'collector.refresh.failed',
        {
            equipment_id: result.equipmentId || null,
            source_id: result.sourceId || null,
            source_name: result.sourceName || null,
            result: result.result || (success ? 'completed' : 'failed'),
            reason: result.reason || null,
            processed_at: result.processedAt || new Date().toISOString()
        },
        {
            producerService: result.producerService || await getBranchServiceName(),
            producerSiteId: result.producerSiteId || await getLocalSiteId(),
            targetService: result.targetService || await getCentralServiceName(),
            targetSiteId: result.targetSiteId || 'PUSAT',
            occurredAt: result.processedAt,
            correlationId: result.correlationId
        }
    );
}

async function publishEquipmentConfigurationChanged(action, equipment = {}) {
    const airportCode = await getAirportCode();
    
    // console.log("[EMS-PAYLOAD]", JSON.stringify(payload)); /* FIXED BUG */
    return publishCategorizedEvent(
        equipment.category || 'Support',
        'equipment.configuration.changed',
        {
            action, // 'add', 'update', 'delete'
            equipment_id: equipment.id || null,
            airport_code: airportCode,
            equipment_data: action === 'delete' ? null : equipment,
            changed_at: new Date().toISOString()
        },
        {
            producerService: await getBranchServiceName(),
            producerSiteId: await getLocalSiteId(),
            targetService: await getCentralServiceName(),
            targetSiteId: 'PUSAT',
            occurredAt: new Date().toISOString(),
            eventType: 'configuration',
            domain: 'equipment',
            equipmentId: equipment.id,
        }
    );
}

async function publishDataSourceConfigurationChanged(action, datasource = {}) {
    const airportCode = await getAirportCode();
    
    // console.log("[EMS-PAYLOAD]", JSON.stringify(payload)); /* FIXED BUG */
    return publishCategorizedEvent(
        'Support',
        'datasource.configuration.changed',
        {
            action, // 'add', 'update', 'delete'
            equipment_id: datasource.equipt_id || datasource.equipmentId || null,
            datasource_id: datasource.id || null,
            airport_code: airportCode,
            datasource_data: action === 'delete' ? null : datasource,
            changed_at: new Date().toISOString()
        },
        {
            producerService: await getBranchServiceName(),
            producerSiteId: await getLocalSiteId(),
            targetService: await getCentralServiceName(),
            targetSiteId: 'PUSAT',
            occurredAt: new Date().toISOString(),
            eventType: 'configuration',
            domain: 'datasource'
        }
    );
}

async function publishBatchEquipmentSync(syncData = {}) {
    const airportCode = await getAirportCode();
    const branchServiceName = await getBranchServiceName();
    const localSiteId = await getLocalSiteId();
    const centralServiceName = await getCentralServiceName();

    const category = syncData.equipment?.category || 'Support';

    return publishCategorizedEvent(
        category,
        'equipment.configuration.sync',
        {
            action: 'sync',
            airport_code: airportCode,
            equipment: syncData.equipment || null,
            datasources: syncData.datasources || [],
            limitations: syncData.limitations || [],
            synced_at: new Date().toISOString()
        },
        {
            producerService: branchServiceName,
            producerSiteId: localSiteId,
            targetService: centralServiceName,
            targetSiteId: 'PUSAT',
            occurredAt: new Date().toISOString(),
            eventType: 'configuration',
            domain: 'equipment',
            equipmentId: syncData.equipment?.id || null,
        }
    );
}

async function publishActivityEvent(event = {}, options = {}) {
    // Dapat dinonaktifkan per site bila pusat belum siap menerima event activity.
    const publishEnabled = String(process.env.ACTIVITY_PUBLISH_ENABLED || 'true').toLowerCase();
    if (publishEnabled === 'false' || publishEnabled === '0') return null;
    if (String(process.env.EMS_ENABLED || 'true').toLowerCase() === 'false') return null;

    const occurredAt = event.last_seen || event.timestamp || new Date().toISOString();
    const airportCode = await getAirportCode();
    const equipmentCategory = event.equipment_category || 'Support';

    const payload = {
        activity_id: event.id || null,
        equipment_id: event.equipment_id || null,
        equipment_name: event.equipment_name || null,
        category: equipmentCategory,
        airport_code: airportCode,
        source_id: event.source_id || null,
        source_name: event.source_name || null,
        source_ip: event.source_ip || null,
        type: event.type || 'syslog',
        severity: event.severity || 'info',
        activity_category: event.category || null,
        message: event.message || '',
        count: Number(event.count) || 1,
        first_seen: event.first_seen || occurredAt,
        occurred_at: occurredAt,
        details: event.details || null
    };

    return publishCategorizedEvent(
        equipmentCategory,
        'equipment.activity.received',
        payload,
        {
            producerService: options.producerService || await getBranchServiceName(),
            producerSiteId: options.producerSiteId || await getLocalSiteId(),
            targetService: options.targetService || await getCentralServiceName(),
            targetSiteId: options.targetSiteId || 'PUSAT',
            occurredAt,
            correlationId: options.correlationId,
            eventType: 'activity',
            domain: 'equipment',
            equipmentId: event.equipment_id || null,
            equipmentName: event.equipment_name || null,
            sourceName: event.source_name || event.source_ip || null
        }
    );
}

module.exports = {
    getLocalSiteId,
    publishEquipmentTelemetry,
    publishEquipmentStatusChanged,
    publishThresholdApplyCommand,
    publishThresholdResult,
    publishEquipmentSnapshotRequested,
    publishEquipmentSnapshotResponded,
    publishConfigurationSnapshotResponded,
    publishBranchHealthResponded,
    publishCollectorRefreshResult,
    publishEquipmentConfigurationChanged,
    publishDataSourceConfigurationChanged,
    publishBatchEquipmentSync,
    publishActivityEvent,
    buildEquipmentSnapshot,
    buildConfigurationSnapshot
};
