/**
 * Equipment Service
 * Handles equipment data collection, parsing, and JSON database operations
 */

const ParserFactory = require('../parsers/factory');
const connectionManager = require('../connection/manager');
const { produceInternalMessage } = require('../connection/ems');
const {
    publishEquipmentTelemetry,
    publishEquipmentStatusChanged
} = require('./message_bus');
const { SourceStatusGate } = require('./source_status_gate');

/**
 * Helper function untuk melakukan Deep Merge pada object
 * Agar nested object (seperti parameter per port) tidak hilang saat tertimpa update parsial.
 */
function isObject(item) {
    return (item && typeof item === 'object' && !Array.isArray(item));
}

function deepMerge(target, ...sources) {
    if (!sources.length) return target;
    const source = sources.shift();

    if (isObject(target) && isObject(source)) {
        for (const key in source) {
            if (isObject(source[key])) {
                // Jika target sebelumnya berupa nilai skalar (mis. "—" setelah status
                // Disconnect), ganti dengan objek baru agar data nested bisa pulih.
                if (!isObject(target[key])) Object.assign(target, { [key]: {} });
                deepMerge(target[key], source[key]);
            } else {
                Object.assign(target, { [key]: source[key] });
            }
        }
    }
    return deepMerge(target, ...sources);
}

/**
 * Ubah nilai telemetri menjadi "—" saat perangkat disconnect TANPA merusak
 * struktur objek nested (mis. `audit_switch`). Jika objek nested ikut dijadikan
 * string, deepMerge tidak bisa memulihkannya saat perangkat kembali online.
 */
function dashifyTelemetry(obj) {
    if (!isObject(obj)) return obj;
    for (const key of Object.keys(obj)) {
        if (key === 'connectivity' || key === 'source_name' || key.startsWith('_')) continue;
        if (isObject(obj[key])) {
            dashifyTelemetry(obj[key]);
        } else {
            obj[key] = '—';
        }
    }
    return obj;
}

const globalTelemetryCache = new Map();

class EquipmentService {
    constructor(db) {
        this.db = db;
        this.activeCollectors = new Map(); // equipment_id -> collector interval
        this.parsers = new Map(); // equipment_id -> parser instance
        this.statusGate = new SourceStatusGate();
    }

    _publishAsync(label, producer) {
        Promise.resolve()
            .then(producer)
            .catch(error => {
                const key = `ems-publish:${label}:${error.code || error.message}`;
                if (this.statusGate.shouldLog(key)) {
                    console.warn(`[EMS] ${label} publish skipped/failed: ${error.message}`);
                }
            });
    }

    /**
     * Get equipment with connection config and resolved template
     * @param {number} equipmentId - Equipment ID
     * @returns {Promise<Object|null>} Equipment data
     */
    async getEquipmentWithConfig(equipmentId) {
        try {
            const equipment = await this.db.getEquipmentById(equipmentId);
            if (!equipment || !equipment.isActive) return null;

            // Resolve Airport
            const airport = await this.db.getAirportById(equipment.airportId);
            equipment.airport = airport;

            // Resolve Components (IPs) - NEW
            equipment.components = await this.db.getOtenticationByEquipment(equipmentId);

            // Resolve Limitations - NEW
            equipment.limitations = await this.db.getLimitationsByEquipment(equipmentId);

            // Resolve Connection & Template
            if (equipment.templateId) {
                const config = await this.db.getParsingConfigById(equipment.templateId);
                if (config) {
                    equipment.template_name = config.name;
                    equipment.parser_file = config.files;
                }
            }


            // Legacy field mapping for compatibility
            equipment.host = equipment.ip || equipment.snmpIP || equipment.host || (equipment.components && equipment.components.length > 0 ? equipment.components[0].ip_address : null);
            equipment.port = equipment.port || 161;

            return equipment;
        } catch (error) {
            console.error('[EquipmentService] Error getting equipment:', error);
            return null;
        }
    }

    /**
     * Get all active equipment with connection config
     * @returns {Promise<Array>} Equipment list
     */
    async getAllActiveEquipment() {
        try {
            const equipmentResult = await this.db.getAllEquipment();

            // Defensif: Pastikan equipmentResult tidak null/undefined
            if (!equipmentResult) {
                console.warn('[EquipmentService] No result from getAllEquipment');
                return [];
            }

            // Ambil data array (handle paginated object atau array langsung)
            const equipmentList = equipmentResult.data || (Array.isArray(equipmentResult) ? equipmentResult : []);

            if (!Array.isArray(equipmentList)) {
                console.error('[EquipmentService] Equipment list is not an array:', typeof equipmentList);
                return [];
            }

            const activeList = equipmentList.filter(e => e.isActive);

            // Resolve config for each
            const resolvedList = [];
            for (const e of activeList) {
                const resolved = await this.getEquipmentWithConfig(e.id);
                if (resolved) resolvedList.push(resolved);
            }

            return resolvedList;
        } catch (error) {
            console.error('[EquipmentService] Error getting active equipment:', error);
            return [];
        }
    }

    /**
     * Get equipment templates
     * @param {string} equipmentType - Equipment type filter
     * @returns {Promise<Array>} Template list
     */
    async getTemplates(equipmentType = null) {
        try {
            const templates = await this.db.getAllParsingConfigs();
            if (equipmentType) {
                return templates.filter(t => t.category === equipmentType);
            }
            return templates;
        } catch (error) {
            console.error('[EquipmentService] Error getting templates:', error);
            return [];
        }
    }

    /**
     * Get sub categories
     */
    async getSubCategories(category) {
        return await this.db.getSupCategoriesByCategory(category);
    }

    /**
     * Create parser for equipment
     * @param {Object} equipment - Equipment with connection config
     * @returns {Object|null} Parser instance
     */
    createParser(equipment) {
        if (!equipment.connection_type && !equipment.protocol) {
            console.warn(`[EquipmentService] No connection type for equipment ${equipment.id}`);
            return null;
        }

        try {
            const config = {
                ...equipment,
                parser_config: equipment.parser_config || []
            };

            return ParserFactory.createParser(equipment.connection_type || equipment.protocol, config);
        } catch (error) {
            console.error(`[EquipmentService] Error creating parser:`, error);
            return null;
        }
    }

    /**
     * Collect data from single equipment
     */
    async collectFromEquipment(equipmentId) {
        const equipment = await this.getEquipmentWithConfig(equipmentId);

        if (!equipment) {
            return { success: false, error: 'Equipment not found or inactive' };
        }

        const host = equipment.ip || equipment.host;
        const port = equipment.port || 161;

        if (!host) {
            return { success: false, error: 'No IP/Host configured' };
        }

        try {
            // Gateway-First Authentication
            if (equipment.airport && equipment.airport.ipBranch && !equipment.bypassGateway) {
                const gwTest = await connectionManager.testConnection(equipment.airport.ipBranch, 80, 2000);
                if (!gwTest.success) {
                    await this.updateEquipmentStatus(equipmentId, 'Disconnect', `Gateway ${equipment.airport.ipBranch} unreachable`);
                    return { success: false, error: `Gateway unreachable`, tier: 'gateway' };
                }
            }

            // Test direct equipment connection (Ping/Port test)
            const connTest = await connectionManager.testConnection(host, port);

            if (!connTest.success) {
                // DO NOT update status here, let network_listener.js handle it to respect the 2-minute rule
                return { success: false, error: connTest.message, connectionStatus: 'Disconnect' };
            }

            // DO NOT update status to connected here, because Ping success doesn't guarantee Parser success.
            // Let network_listener.js update the status upon actual successful data collection.
            
            // TODO: Actual SNMP polling would happen here using the resolved template
            return {
                success: true,
                connectionStatus: 'Connected',
                responseTime: connTest.responseTime,
                equipmentId
            };

        } catch (error) {
            console.error(`[EquipmentService] Collection error:`, error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Update equipment status and publish to EMS
     */
    async updateEquipmentStatus(equipmentId, status, error = null, connectionStatus = 'Disconnect') {
        try {
            await this.db.updateEquipmentStatus(equipmentId, status);

            const equipment = await this.db.getEquipmentById(equipmentId);
            if (equipment) {
                this._publishAsync('equipment.status.changed', () => publishEquipmentStatusChanged(
                    equipment,
                    status,
                    error,
                    { changedAt: new Date().toISOString() }
                ));

                // Pastikan Pusat juga menerima telemetry snapshot untuk status baru (misal Disconnect/Offline)
                this._publishAsync('equipment.telemetry.received', () => this.publishEquipmentSnapshot(equipmentId, status));
            }
        } catch (error) {
            console.error('[EquipmentService] Error updating status:', error);
        }
    }

    /**
     * Save parsed data to logs
     */
    async saveToLogs(equipmentId, parsedData, connectionType = 'system', status = 'Normal') {
        try {
            const equipment = await this.db.getEquipmentById(equipmentId);
            if (!equipment) {
                console.warn(`[EquipmentService] Skipping log save: equipment ${equipmentId} not found`);
                return;
            }

            const airport = equipment ? await this.db.getAirportById(equipment.airportId) : null;
            const equipName = equipment.name;
            const sourceName = parsedData.source || (parsedData._sources && parsedData._sources.length > 0 ? parsedData._sources[0].name : 'default');
            const sourceId = parsedData.source_id || sourceName; // Gunakan ID sebagai penanda utama jika ada

            // Status dipertahankan dari evaluasi sebelumnya (tidak di-override secara paksa)

            const gateDecision = this.statusGate.evaluate(
                {
                    id: `${equipmentId}:${sourceName}`,
                    equipt_id: equipmentId,
                    name: sourceName
                },
                status,
                {
                    confirmDisconnect: false,
                    connectionType
                }
            );

            if (!gateDecision.shouldEmit) {
                return;
            }

            const finalStatus = gateDecision.status;

            // --- GLOBAL TELEMETRY MERGER & DEBOUNCER ---
            const cacheKey = `${equipmentId}:${sourceName}`;
            let cache = globalTelemetryCache.get(cacheKey);
            if (!cache) {
                cache = {
                    mergedData: {},
                    timer: null,
                    lastPublishedString: null
                };
                globalTelemetryCache.set(cacheKey, cache);
            }

            // Karena LKGV (Last Known Good Value) dan konversi garis putus-putus (-) 
            // sekarang ditangani secara terpusat di network_listener.js (_handleLogOutput),
            // kita harus selalu melakukan merge agar EMS/DB menerima garis putus-putus tersebut
            // setelah threshold 2 menit terlewati.
            cache.mergedData = deepMerge({}, cache.mergedData, (parsedData.data || {}));
            
            // BUGFIX: Jika statusnya Offline/Disconnect tapi network_listener gagal mengirimkan dashData 
            // (misal karena _lkgvCache kosong saat baru restart), paksa ubah cache.mergedData menjadi '-'
            const isDead = String(finalStatus || '').toLowerCase() === 'disconnect' || String(finalStatus || '').toLowerCase() === 'offline' || String(finalStatus || '').toLowerCase() === 'error';
            const parsingId = parsedData.parsing_id
                || parsedData.source_parsing_id
                || (connectionType && connectionType !== 'system' ? connectionType : '')
                || '';
            const isPersistentStreamOrMeter = parsingId.includes('ils_') || parsingId.includes('pm5560') || parsingId.includes('diris') || parsingId.includes('dse7320');
            if (isDead && !isPersistentStreamOrMeter) {
                // Dashify rekursif: struktur objek nested tetap utuh sehingga bisa
                // dipulihkan oleh deepMerge saat perangkat kembali online.
                dashifyTelemetry(cache.mergedData);
                cache.mergedData.connectivity = 'Disconnected';
                if (cache.mergedData.status_label) {
                    cache.mergedData.status_label = finalStatus || 'Disconnect';
                }
            }

            // Injeksi source_name selalu, meskipun statusnya Disconnect, agar nama baru tetap terkirim ke EMS
            if (parsedData.source_name) {
                cache.mergedData.source_name = parsedData.source_name;
            }

            // Sertakan juga _parsing_id ke dalam cache.mergedData jika ada
            if (parsingId) {
                cache.mergedData._parsing_id = parsingId;
            }

            // Real-time Local Update: Segera perbarui snapshot in-memory di database agar UI (dashboard & detail modal)
            // langsung menampilkan data terbaru tanpa menunggu 30 detik interval EMS!
            const datalog = {
                equipmentId,
                equipment_name: equipName,
                status: finalStatus,
                source_status: status,
                data: { ...cache.mergedData, ...(parsingId ? { _parsing_id: parsingId } : {}) },
                source: sourceName,
                source_id: sourceId,
                source_name: parsedData.source_name || sourceName,
                source_parsing_id: parsingId,
                parsing_id: parsingId,
                connection_type: connectionType,
                airport_name: airport ? airport.name : 'Unknown',
                airport_city: airport ? airport.city : 'Unknown',
                logged_at: new Date().toISOString()
            };
            await this.db.createEquipmentLog(datalog);

            // EMS Publish Throttle (Dinamis dari Pengaturan Profile / Setting Web, default 30 detik)
            // EMS hanya butuh snapshot data terakhir yang sudah matang
            const buildEmsDatalog = () => ({
                equipmentId,
                equipment_name: equipName,
                status: finalStatus,
                source_status: status, // Status spesifik dari source ini
                data: { ...cache.mergedData, ...(parsingId ? { _parsing_id: parsingId } : {}) },
                source: sourceName,
                source_id: sourceId,
                source_name: parsedData.source_name || sourceName,
                source_parsing_id: parsingId,
                parsing_id: parsingId,
                connection_type: connectionType,
                airport_name: airport ? airport.name : 'Unknown',
                airport_city: airport ? airport.city : 'Unknown',
                logged_at: new Date().toISOString()
            });

            const publishToEms = (bypassThrottle = false) => {
                const emsDatalog = buildEmsDatalog();
                this._publishAsync('equipment.telemetry.received', async () => {
                    // Ambil ulang equipment agar agregasi status alat (equipment_status)
                    // menghitung kondisi terbaru SEMUA data source, bukan snapshot lama.
                    const freshEquipment = (await this.db.getEquipmentById(equipmentId)) || equipment;
                    return publishEquipmentTelemetry(emsDatalog, freshEquipment, { bypassThrottle });
                });
            };

            // Transisi status (misal Normal -> Disconnect) dikirim SEKARANG juga,
            // supaya Pusat langsung bisa menaikkan status alat menjadi Warning/Disconnect.
            if (cache.lastEmsStatus && cache.lastEmsStatus !== finalStatus) {
                if (cache.emsTimer) {
                    clearTimeout(cache.emsTimer);
                    cache.emsTimer = null;
                }
                publishToEms(true);
            }
            cache.lastEmsStatus = finalStatus;

            if (!cache.emsTimer) {
                let intervalSec = 30;
                try {
                    const profile = await this.db.getBranchProfile();
                    if (profile && profile.emsTelemetryIntervalSeconds) {
                        intervalSec = Number(profile.emsTelemetryIntervalSeconds);
                    }
                } catch (e) { }

                const envIntervalMs = parseInt(process.env.EMS_TELEMETRY_INTERVAL_MS || '', 10);
                const emsInterval = !isNaN(envIntervalMs) && envIntervalMs > 0 ? envIntervalMs : (intervalSec * 1000);

                cache.emsTimer = setTimeout(() => {
                    cache.emsTimer = null;
                    publishToEms(false);
                }, emsInterval);
            }

        } catch (error) {
            console.error('[EquipmentService] Error saving to logs:', error);
        }
    }

    /**
     * Publish telemetry snapshot for a specific equipment
     * Hanya mengirimkan status Disconnect jika source memang benar-benar mati/timed out.
     */
    async publishEquipmentSnapshot(equipmentId, forcedStatus = null) {
        try {
            // Ambil equipment lengkap beserta lastData in-memory
            const equipment = await this.db.getEquipmentById(equipmentId);
            if (!equipment || equipment.isActive === false || equipment.isActive === 0) return;

            const airport = await this.db.getAirportById(equipment.airportId);
            const authSources = await this.db.getOtenticationByEquipment(equipmentId);
            const activeSources = (authSources || []).filter(s => s.is_active !== 0 && s.is_active !== false && s.is_active !== '0');

            if (activeSources.length === 0) {
                const status = forcedStatus || equipment.status || 'Normal';
                const emsDatalog = {
                    equipmentId: equipment.id,
                    equipment_name: equipment.name,
                    status,
                    source_status: status,
                    data: { connectivity: status === 'Normal' ? 'Connected' : 'Disconnected' },
                    source: 'default',
                    source_id: 'default',
                    source_name: 'default',
                    source_parsing_id: '',
                    parsing_id: '',
                    connection_type: 'system',
                    airport_name: airport ? airport.name : 'Unknown',
                    airport_city: airport ? airport.city : 'Unknown',
                    logged_at: new Date().toISOString()
                };
                this._publishAsync('equipment.telemetry.received', () => publishEquipmentTelemetry(emsDatalog, equipment));
                return;
            }

            for (const src of activeSources) {
                const sourceName = src.name || 'default';
                const cacheKey = `${equipment.id}:${sourceName}`;
                const cache = globalTelemetryCache.get(cacheKey);

                // Cek data source aktual dari memory / lastData
                const lastSourceData = (equipment.lastData && equipment.lastData[sourceName]) || {};
                const sourceStatus = lastSourceData._status || (cache && cache.mergedData && cache.mergedData.connectivity === 'Connected' ? 'Normal' : null) || forcedStatus || equipment.status || 'Normal';
                const sourceParsingId = src.parsing_id || lastSourceData._parsing_id || (cache && cache.mergedData && cache.mergedData._parsing_id) || '';

                let sourceData = {};
                if (cache && cache.mergedData && Object.keys(cache.mergedData).length > 0) {
                    sourceData = { ...cache.mergedData };
                } else if (lastSourceData && Object.keys(lastSourceData).length > 0) {
                    sourceData = { ...lastSourceData };
                }

                if (sourceParsingId && !sourceData._parsing_id) {
                    sourceData._parsing_id = sourceParsingId;
                }

                // Jangan timpa status data source yang normal
                const emsDatalog = {
                    equipmentId: equipment.id,
                    equipment_name: equipment.name,
                    status: sourceStatus,
                    source_status: sourceStatus,
                    data: sourceData,
                    source: sourceName,
                    source_id: src.id || sourceName,
                    source_name: sourceName,
                    source_parsing_id: sourceParsingId,
                    parsing_id: sourceParsingId,
                    connection_type: src.connection_type || 'network',
                    airport_name: airport ? airport.name : 'Unknown',
                    airport_city: airport ? airport.city : 'Unknown',
                    logged_at: new Date().toISOString()
                };

                this._publishAsync('equipment.telemetry.received', () => publishEquipmentTelemetry(emsDatalog, equipment));
            }
        } catch (err) {
            console.error(`[EquipmentService] Error publishing snapshot for ${equipmentId}:`, err.message);
        }
    }

    /**
     * Publish periodic telemetry snapshots for all active equipment
     */
    async publishAllEquipmentTelemetrySnapshot() {
        try {
            const result = await this.db.getAllEquipment({ isActive: true, includeData: true, limit: 1000 });
            const equipmentList = result.data || (Array.isArray(result) ? result : []);
            if (!equipmentList || equipmentList.length === 0) return;

            for (const item of equipmentList) {
                await this.publishEquipmentSnapshot(item.id, item.status);
            }
        } catch (error) {
            console.error('[EquipmentService] Error publishing periodic equipment telemetry snapshots:', error.message);
        }
    }


    // --- REUSE OLD HELPERS ---
    computeParsedChanges(previous = {}, current = {}) {
        const changes = {};
        const keys = new Set([...Object.keys(previous || {}), ...Object.keys(current || {})]);
        for (const key of keys) {
            if (JSON.stringify(previous[key]) !== JSON.stringify(current[key])) {
                changes[key] = { old: previous[key], new: current[key] };
            }
        }
        return changes;
    }

    startCollector(equipmentId, intervalMs = 60000) {
        this.stopCollector(equipmentId);
        const intervalId = setInterval(async () => {
            await this.collectFromEquipment(equipmentId);
        }, intervalMs);
        this.activeCollectors.set(equipmentId, intervalId);
    }

    stopCollector(equipmentId) {
        const intervalId = this.activeCollectors.get(equipmentId);
        if (intervalId) {
            clearInterval(intervalId);
            this.activeCollectors.delete(equipmentId);
        }
    }
}

module.exports = EquipmentService;
// Diekspor untuk pengujian unit (tanpa efek samping runtime).
module.exports.deepMerge = deepMerge;
module.exports.dashifyTelemetry = dashifyTelemetry;
