import { Elysia, t } from 'elysia';
import { cors } from '@elysiajs/cors';
import { staticPlugin } from '@elysiajs/static';
import { serverTiming } from '@elysiajs/server-timing';
import dotenv from 'dotenv';
// Bun supports both import and require natively in .ts files
// const require = createRequire(import.meta.url);

dotenv.config();

import ping from 'ping';

// Global error handlers for better stability
const isNetworkError = (err: any) => {
    if (!err) return false;
    const msg = String(err.message || err).toLowerCase();
    const code = String(err.code || '').toLowerCase();
    return (
        msg.includes('econnrefused') || code.includes('econnrefused') ||
        msg.includes('etimedout') || code.includes('etimedout') ||
        msg.includes('ehostunreach') || code.includes('ehostunreach') ||
        msg.includes('timed out') || msg.includes('timeout') || msg.includes('socket hang up')
    );
};

process.on('unhandledRejection', (reason: any, promise) => {
    if (isNetworkError(reason)) {
        console.warn(`⚠️ [WARN] Unhandled Network Rejection: ${reason.message || reason} (Ignored)`);
    } else {
        console.error('❌ [FATAL] Unhandled Rejection at:', promise, 'reason:', reason);
    }
});

process.on('uncaughtException', (err: any) => {
    if (isNetworkError(err)) {
        console.warn(`⚠️ [WARN] Uncaught Network Exception: ${err.message || err} (Ignored)`);
    } else {
        console.error('❌ [FATAL] Uncaught Exception:', err);
    }
    // Let PM2 handle restarts for true fatal errors, but we don't exit for network errors.
});

process.on('SIGINT', () => {
    console.warn('⚠️ [SYSTEM] Received SIGINT. Graceful shutdown...');
    try { require('./services/activity_listener').stop(); } catch (_) { }
    process.exit(0);
});

process.on('SIGTERM', () => {
    console.warn('⚠️ [SYSTEM] Received SIGTERM. Graceful shutdown...');
    try { require('./services/activity_listener').stop(); } catch (_) { }
    process.exit(0);
});

// Authorization middleware
function authorize(allowedRoles: string[]) {
    return ({ user, set }: any) => {
        // Bypass otorisasi sepenuhnya
        return;
    };
}

function authenticate(app: any) {
    return app.derive(({ set, request, query }: any) => {
        // Otentikasi dinonaktifkan atas permintaan user
        return { user: { username: 'admin', role: 'superadmin' }, error: null, success: true };
    });
}

// Import services and managers
const db = require('../db/database');
const { SyncManager } = require('./utils/syncManager.js');
const syncManager = new SyncManager(db);

// Automatically push config changes when DB writes happen
db.setConfigUpdateHook((filePath: string, data: any) => {
    const configMap: Record<string, string> = {
        'equipment_config.json': 'equipment',
        'airport_config.json': 'airports',
        'equipment_parsing_config.json': 'parsers',
        'equipment_otentication_config.json': 'auth',
        'limitation_config.json': 'limitations',
        'templates_config.json': 'templates',
        'users_config.json': 'users',
        'sup_category.json': 'sup-category'
    };
    const baseName = require('path').basename(filePath);
    const configType = configMap[baseName];
    if (configType) {
        syncManager.pushConfigToBranches(configType, data).catch((err: any) => console.error(err));
        
        // INSTANT RELOAD: Tembak networkListener secara langsung tanpa fs.watchFile!
        if (configType === 'auth' || configType === 'parsers' || configType === 'equipment') {
            try {
                const networkListener = require('./services/network_listener');
                console.log(`[SYSTEM] Triggering networkListener.initialize() due to ${configType} config change...`);
                // Jeda 500ms agar file DB selesai ditulis sepenuhnya
                setTimeout(() => {
                    networkListener.initialize().catch((e: any) => console.error(e));
                }, 500);
            } catch (e) {
                console.error('[SYSTEM] Error reloading networkListener:', e);
            }
        }
    }
});

const EquipmentService = require('./services/equipment');
const equipmentService = new EquipmentService(db);
const DataCollectorScheduler = require('./scheduler/collector');
const connectionManager = require('./connection/manager');
const thresholdEvaluator = require('./utils/thresholdEvaluator');
const {
    getLocalSiteId,
    publishThresholdApplyCommand,
    publishThresholdResult,
    publishEquipmentSnapshotRequested,
    publishEquipmentSnapshotResponded,
    publishEquipmentConfigurationChanged,
    publishDataSourceConfigurationChanged,
    publishBatchEquipmentSync,
    buildEquipmentSnapshot
} = require('./services/message_bus');

// const websocketServer = require('./websocket/server'); // We'll handle WS separately in Elysia
const templateService = require('./services/template');
const { pushSyncToTOC } = require('./utils/syncTOC');



const PORT = process.env.PORT || 3100;
const SERVICE_ROLE = process.env.SERVICE_ROLE || 'all';
const PIPELINE_MODE = process.env.PIPELINE_MODE || 'inline';
const SHOULD_START_WEB = SERVICE_ROLE === 'all' || SERVICE_ROLE === 'web';
const SHOULD_START_COLLECTOR = SERVICE_ROLE === 'all' || SERVICE_ROLE === 'collector';
const SHOULD_START_PROCESSOR = SERVICE_ROLE === 'all' || SERVICE_ROLE === 'processor';
const SERVICE_STARTED_AT = Date.now();
const STARTUP_WATCHDOG_GRACE_MS = parseInt(process.env.STARTUP_WATCHDOG_GRACE_MS || '') || 3 * 60 * 1000;

/**
 * Status untuk data source / alat yang datanya basi:
 * - Offline    : ping Normal, tetapi data tidak masuk
 * - Disconnect : perangkat benar-benar tidak terjangkau
 *
 * Hasil ping dicatat ke ping_status_cache agar lapisan data (db/database.js)
 * memakai keputusan yang sama tanpa ping berulang di setiap refresh.
 */
async function resolveStaleStatus(ipToPing?: string | null): Promise<'Offline' | 'Disconnect'> {
    if (!ipToPing) return 'Disconnect';
    try {
        const { pingHost } = require('./utils/network');
        const { recordPingStatus } = require('./utils/ping_status_cache');
        const pingRes = await pingHost(ipToPing, 4);
        const alive = !!(pingRes && pingRes.alive);
        recordPingStatus(ipToPing, alive);
        return alive ? 'Offline' : 'Disconnect';
    } catch (e) {
        return 'Disconnect';
    }
}

const THALES_STREAMING_PARSERS = ['ils_llz_thales421', 'ils_gp_thales421'];

// Global State
export const state = {
    snmpTemplatesCache: null as any,
    snmpDataCache: {} as Record<string, any>,
    customSnmpData: {
        moxa_ioThinx_4150: null,
        radar_system: null,
        generic_snmp: null
    } as Record<string, any>,
    simulationMode: true,
    ping: {
        interval: null as any,
        results: [] as any[],
        currentIp: null as string | null,
        maxResults: 100
    }
};

// Garbage collection cleanup for cache (every 1 hour)
setInterval(() => {
    try {
        console.log('[SYSTEM] Performing memory cleanup for snmpDataCache...');
        const now = Date.now();
        let cleaned = 0;
        // Hapus cache yang usianya sudah lebih dari 10 menit
        for (const [key, value] of Object.entries(state.snmpDataCache)) {
            if (value && value._timestamp && (now - value._timestamp > 10 * 60 * 1000)) {
                delete state.snmpDataCache[key];
                cleaned++;
            }
        }
        if (cleaned > 0) {
            console.log(`[SYSTEM] Cleaned ${cleaned} stale items from snmpDataCache`);
        }
    } catch (e) {
        // ignore
    }
}, 60 * 60 * 1000);




// --- BACKGROUND TASKS ---
async function collectEquipmentData() {
    try {
        const networkUtils = require('./utils/network');
        const fetchAndParseData = networkUtils.fetchAndParseData;
        console.log('[SCHEDULER] Starting equipment data collection (direct connect)...');
        
        let page = 1;
        const limit = 200; // Chunking to save RAM
        let hasMore = true;

        while (hasMore) {
            const allEquipment = await db.getAllEquipment({ limit, page });
            const equipmentList = allEquipment.data || allEquipment;
            
            if (!equipmentList || equipmentList.length === 0) {
                hasMore = false;
                break;
            }

            for (const item of equipmentList) {
                // Only process active equipment
                const isActive = item.isActive === true || item.isActive === 'true' || item.is_active === 1 || item.is_active === '1' || item.is_active === true;
                if (!isActive) continue;

                const config = item.snmpConfig || item.snmp_config;

                try {
                    // Cek apakah equipment ini memiliki parsing_id khusus yang dipoll oleh network_listener
                    const auths = await db.getOtenticationByEquipment(item.id);
                    const isHandledByNetworkListener = auths.some((src: any) => 
                        src.is_active !== 0 && src.is_active !== false && src.is_active !== '0' &&
                        src.parsing_id && 
                        src.parsing_id !== 'ping_monitor' &&
                        src.parsing_id !== 'api_arifin'
                    );
                    
                    if (isHandledByNetworkListener) {
                        // Skip polling dari sini karena status & data sudah diurus oleh network_listener.js
                        continue;
                    }

                    const { parsedData, status, triggeredParameters, isProcessed } = await fetchAndParseData(item);

                    // Only update status and logs if we actually had sources to monitor
                    if (isProcessed) {
                        // Status is now handled by the watchdog consolidation
                        // await equipmentService.updateEquipmentStatus(item.id, status);
                        await equipmentService.saveToLogs(
                            item.id,
                            {
                                ...parsedData,
                                triggeredParameters: triggeredParameters || [],
                                _ip: parsedData._ip || (parsedData._sources && parsedData._sources[0]?.ip)
                            },
                            config?.templateId || 'ping_monitor',
                            status
                        );
                    }
                } catch (err: any) {
                    console.error(`[SCHEDULER] Error for ${item.name}:`, err.message);
                    // If it's a critical failure for a monitored device, mark as Disconnect
                    if (config?.enabled) {
                        await db.updateEquipmentStatus(item.id, 'Disconnect');
                    }
                }
            }
            
            // Allow garbage collection to breathe between chunks
            await new Promise(resolve => setTimeout(resolve, 50));
            page++;
        }

    } catch (error) {
        console.error('[SCHEDULER] Error:', error);
    }
}



async function seedUpsJakarta() {
    try {
        console.log('[SEED] Checking initial data...');
        const airports = await db.getAllAirports();
        let jakarta = airports.find((a: any) => a.city.toLowerCase().includes('jakarta'));
        if (!jakarta) {
            jakarta = await db.createAirport({ name: 'Bandara Soekarno-Hatta', city: 'Jakarta', lat: -6.1256, lng: 106.6558 });
            console.log('[SEED] Created Jakarta airport');
        }
    } catch (e: any) {
        console.error('[SEED] Failed:', e.message);
    }
}

/**
 * Watchdog to check if any equipment has timed out (no updates for 4 minutes)
 */
async function checkEquipmentWatchdog() {
    try {
        const uptimeMs = Date.now() - SERVICE_STARTED_AT;
        if (uptimeMs < STARTUP_WATCHDOG_GRACE_MS) {
            console.log(`[WATCHDOG] Startup grace active (${Math.ceil((STARTUP_WATCHDOG_GRACE_MS - uptimeMs) / 1000)}s remaining)`);
            return;
        }

        console.log('[WATCHDOG] Checking for timed-out equipment and partial failures (batched)...');
        
        let page = 1;
        const limit = 200; // Process in chunks to save memory
        let hasMore = true;
        const now = Date.now();
        const TIMEOUT_MS = 4 * 60 * 1000; // 4 minutes

        while (hasMore) {
            const result = await db.getAllEquipment({ includeData: true, isActive: true, limit, page });
            const equipmentList = result.data || [];
            
            if (equipmentList.length === 0) {
                hasMore = false;
                break;
            }

            for (const item of equipmentList) {
                let finalStatus = item.status || 'Normal';

                if (item.lastData) {
                    const sourceNames = Object.keys(item.lastData);
                    const sourceStatuses = await Promise.all(sourceNames.map(async name => {
                        const src = item.lastData[name];
                        const age = now - new Date(src._logged_at).getTime();
                        // Each source has its own age check
                        if (age > TIMEOUT_MS) {
                            const parserId = String(src._parser_id || item.parser_id || '').toLowerCase();
                            const category = String(item.category || item.sup_category || '').toLowerCase();
                            const ipToPing = src._ip || item.ip_address || null;

                            // Thales 421: status & stream dipelihara langsung oleh TCP persistent listener
                            if (THALES_STREAMING_PARSERS.some(p => parserId.includes(p))) {
                                return src._status || 'Normal';
                            }

                            // Bypass ping for Radar and ADSB
                            if (parserId.includes('radar') || parserId.includes('adsb') || category.includes('radar') || category.includes('adsb')) {
                                return 'Alarm';
                            }

                            // Ping Normal + data kosong -> Offline (merah)
                            // Ping gagal -> Disconnect (abu-abu)
                            return await resolveStaleStatus(ipToPing);
                        }
                        return src._status || 'Normal';
                    }));

                    // Rule-based consolidation sesuai spesifikasi:
                    // 1. Jika semua data source statusnya sama persis -> ikuti status tersebut
                    // 2. Jika semua normal -> Normal
                    // 3. Jika semua offline -> Offline
                    // 4. Jika kombinasi offline dan disconnect (misal 1 offline, 4 disconnect) -> Offline
                    // 5. Jika ada 1 dari N alat warning/alarm/disconnect tapi lainnya normal -> Warning
                    // 6. Jika 4 warning dan 1 alarm/disconnect -> Warning
                    if (sourceStatuses.length > 0) {
                        const normStatuses = sourceStatuses.map(s => {
                            const str = String(s || '').trim().toLowerCase();
                            if (str === 'offline' || str === 'mati') return 'Offline';
                            if (str === 'disconnect' || str === 'terputus') return 'Disconnect';
                            if (str === 'warning' || str === 'alert' || str === 'alarm' || str === 'fail' || str === 'critical') return 'Warning';
                            return 'Normal';
                        });

                        const uniqueStatuses = Array.from(new Set(normStatuses));
                        if (uniqueStatuses.length === 1) {
                            // Semua data source sama persis
                            finalStatus = uniqueStatuses[0];
                        } else {
                            const hasOffline = normStatuses.includes('Offline');
                            const hasDisconnect = normStatuses.includes('Disconnect');
                            const hasWarning = normStatuses.includes('Warning');
                            const hasNormal = normStatuses.includes('Normal');

                            // Jika semua data source hanya kombinasi Offline & Disconnect (tanpa Normal & tanpa Warning)
                            if ((hasOffline || hasDisconnect) && !hasNormal && !hasWarning) {
                                finalStatus = hasOffline ? 'Offline' : 'Disconnect';
                            } else {
                                // Jika ada Warning, atau ada sebagian Disconnect/Offline bercampur Normal/Warning
                                finalStatus = 'Warning';
                            }
                        }
                    }
                } else if (item.lastUpdate) {
                    // Fallback for equipment without grouped data
                    const lastUpdate = new Date(item.lastUpdate).getTime();
                    if (now - lastUpdate > TIMEOUT_MS) {
                        const category = String(item.category || item.sup_category || '').toLowerCase();
                        const parserId = String(item.parser_id || '').toLowerCase();
                        if (THALES_STREAMING_PARSERS.some(p => parserId.includes(p))) {
                            // Pertahankan status saat ini (Normal)
                            finalStatus = item.status || 'Normal';
                        } else if (category.includes('radar') || category.includes('adsb')) {
                            finalStatus = 'Offline';
                        } else {
                            finalStatus = await resolveStaleStatus(item.ip_address || null);
                        }
                    }
                } // Missing closing brace added here

                // Update only if status changed
                if (item.status !== finalStatus) {
                    console.log(`[WATCHDOG] Equipment ${item.name} status changed: ${item.status} -> ${finalStatus}`);
                    await equipmentService.updateEquipmentStatus(item.id, finalStatus);
                }
            }
            
            // Allow garbage collection to breathe between chunks
            await new Promise(resolve => setTimeout(resolve, 50));
            page++;
        }
    } catch (error) {
        console.error('[WATCHDOG] Error:', error);
    }
}

// --- HELPER FUNCTIONS ---
function getAirportStatus(airportId: number, equipmentList: any[]) {
    if (!equipmentList || equipmentList.length === 0) return 'Normal';
    if (equipmentList.some(e => e.status === 'Alert')) return 'Alert';
    // Offline = host hidup tapi data tidak masuk; perlakukan sebagai kondisi merah
    if (equipmentList.some(e => e.status === 'Offline')) return 'Alert';
    if (equipmentList.some(e => e.status === 'Warning')) return 'Warning';
    if (equipmentList.some(e => e.status === 'Disconnect')) return 'Disconnect';
    return 'Normal';
}

function getEquipmentCountByCategory(equipmentList: any[]) {
    return {
        Communication: equipmentList?.filter(e => e.category === 'Communication').length || 0,
        Navigation: equipmentList?.filter(e => e.category === 'Navigation').length || 0,
        Surveillance: equipmentList?.filter(e => e.category === 'Surveillance').length || 0,
        'Data Processing': equipmentList?.filter(e => e.category === 'Data Processing').length || 0,
        Support: equipmentList?.filter(e => e.category === 'Support').length || 0
    };
}

async function getRawQueueStats() {
    const fs = require('fs');
    const path = require('path');
    const baseDir = path.resolve(process.cwd(), 'data', 'raw-queue');
    const countJsonFiles = async (dirName: string) => {
        const dirPath = path.join(baseDir, dirName);
        const entries = await fs.promises.readdir(dirPath).catch(() => []);
        return entries.filter((name: string) => name.endsWith('.json')).length;
    };

    const [pending, processing, failed] = await Promise.all([
        countJsonFiles('pending'),
        countJsonFiles('processing'),
        countJsonFiles('failed')
    ]);

    return {
        pending,
        processing,
        failed,
        maxPending: parseInt(process.env.QUEUE_MAX_PENDING || '') || 5000,
        ttlMs: parseInt(process.env.QUEUE_TTL_MS || process.env.RAW_EVENT_QUEUE_TTL_MS || '') || 30 * 60 * 1000
    };
}



// Initialize Elysia
const app = new Elysia()
    .use(cors())
    .use(serverTiming())
    .derive(({ request, set }: any) => {
        // Otentikasi dinonaktifkan atas permintaan user (selalu bypass sebagai superadmin)
        return { user: { role: 'superadmin', username: 'admin' } };
    })

    // Web Application SEO & Aesthetics Implementation
    // This server serves the modern Bun/Elysia backend and the static TOC frontend

    // --- GLOBAL ERROR HANDLER ---
    .onError(({ code, error, set }) => {
        if (code === 'NOT_FOUND') {
            set.status = 404;
            return {
                success: false,
                message: 'Endpoint NOT_FOUND. Pastikan URL dan Method (GET/POST) sudah benar.',
                error: 'Route not found in Elysia'
            };
        }

        // Detailed logging for debugging
        const err = error as any;
        console.error(`[SERVER-ERROR] ${code} (${err.name || 'Unknown Error'}): ${err.message}`);
        if (err.stack) console.error(err.stack);

        if (!set.status || set.status === 200) set.status = 500;
        return {
            success: false,
            message: err.message || 'Internal Server Error',
            type: err.name || code
        };
    })

    .state('simulationMode', true)

    .post('/api/login', async ({ body, set }) => {
        const { username, password } = body as any;
        const user = await db.verifyUser(username, password);

        if (!user) {
            set.status = 401;
            return { success: false, message: 'Invalid username or password' };
        }

        // Secure session token format: session-{role}-{username}-{timestamp}
        const token = `session-${user.role}-${user.username}-${Date.now()}`;
        return {
            success: true,
            token,
            user: { username: user.username, role: user.role }
        };
    })

    .post('/api/register', async ({ body, set }) => {
        const { username, password, name } = body as any;

        // Check if user already exists
        const existingUser = await db.getUserByUsername(username);
        if (existingUser) {
            set.status = 400;
            return { success: false, message: 'Username sudah terdaftar' };
        }

        // Create user with role 'user' strictly
        const newUser = await db.createUser({
            username,
            password,
            name: name || username,
            role: 'user' // Hardcoded as requested
        });

        return {
            success: true,
            message: 'Registrasi berhasil! Silakan login.',
            user: { username: newUser.username, role: newUser.role }
        };
    })

    // --- HISTORY LOGS ROUTES (File-based) ---
    .group('/api/sync', app => app
        .post('/config', async ({ body, request, set }: any) => {
            const token = request.headers.get('x-sync-token');
            if (token !== 'ARIFIN-SYNC-2026') {
                set.status = 403;
                return { success: false, error: 'Forbidden: Invalid sync token' };
            }

            const { configType, payload } = body as any;
            if (!configType || !payload) {
                set.status = 400;
                return { success: false, error: 'Missing configType or payload' };
            }

            try {
                console.log(`[SYNC-RCV] Received sync for ${configType}`);
                const path = require('path');
                
                const FILE_MAP: Record<string, string> = {
                    'equipment': 'equipment_config.json',
                    'airports': 'airport_config.json',
                    'parsers': 'equipment_parsing_config.json',
                    'auth': 'equipment_otentication_config.json',
                    'limitations': 'limitation_config.json',
                    'templates': 'templates_config.json',
                    'users': 'users_config.json',
                    'sup-category': 'sup_category.json'
                };

                const fileName = FILE_MAP[configType];
                if (!fileName) {
                    set.status = 400;
                    return { success: false, error: 'Unknown configType' };
                }

                const filePath = path.join(__dirname, '../db', fileName);
                await db.writeJson(filePath, payload);

                // Restart PM2 to apply configs
                setTimeout(() => {
                    const { exec } = require('child_process');
                    console.log('[SYNC-RCV] Checking and restarting PM2 process...');
                    exec('pm2 restart monitoring-arifin monitoring-collector monitoring-processor || pm2 restart all', (err: any) => {
                        if (err) console.error('[SYNC-RCV] Restart warning/error:', err.message);
                    });
                }, 1000);

                return { success: true, message: `Sync applied for ${configType}` };
            } catch (err: any) {
                console.error('[SYNC-RCV] Error processing sync:', err);
                set.status = 500;
                return { success: false, error: err.message };
            }
        })
    )

    .group('/api/history-logs', app => app
        .use(authenticate)
        .get('', async ({ query }) => {
            const fileLogger = require('./utils/fileLogger');
            const page = parseInt(query.page as string) || 1;
            const limit = parseInt(query.limit as string) || 50;
            const search = (query.search as string) || '';
            const startDate = (query.startDate as string) || null;
            const endDate = (query.endDate as string) || null;

            return await fileLogger.getHistoryLogs({ page, limit, search, startDate, endDate });
        })
    )

    // --- USER MANAGEMENT ROUTES ---
    .group('/api/users', app => app
        .use(authenticate)
        .get('', async () => await db.getAllUsers(), { beforeHandle: authorize(['superadmin', 'admin']) })
        .post('', async ({ body, set }) => {
            const newUser = await db.createUser(body as any);
            set.status = 201;
            return newUser;
        }, { beforeHandle: authorize(['superadmin']) })
        .put('/:id', async ({ params, body, set }) => {
            const updated = await db.updateUser(params.id, body);
            if (!updated) { set.status = 404; return { message: 'User not found' }; }
            return updated;
        }, { beforeHandle: authorize(['superadmin']) })
        .delete('/:id', async ({ params, set }) => {
            const deleted = await db.deleteUser(params.id);
            if (!deleted) { set.status = 404; return { message: 'User not found' }; }
            return { message: 'User deleted' };
        }, { beforeHandle: authorize(['superadmin']) })
    )

    // --- SYSTEM COMMAND ROUTES ---
    .group('/api/system', app => app
        .use(authenticate)
        .post('/hard-reset', async ({ body, set }) => {
            const { password } = body as { password?: string };
            if (password !== 'smart1234') {
                set.status = 401;
                return { success: false, error: 'Password salah.' };
            }
            try {
                const { spawn } = require('child_process');
                const path = require('path');
                const batPath = path.resolve(process.cwd(), 'reset_aplikasi.bat');
                
                // Spawn the bat file detached so it survives the node/bun process termination
                const child = spawn('cmd.exe', ['/c', batPath], {
                    detached: true,
                    stdio: 'ignore',
                    windowsHide: false
                });
                child.unref();

                return { success: true, message: 'Hard reset sedang dijalankan...' };
            } catch (err: any) {
                set.status = 500;
                return { success: false, error: err.message };
            }
        })
        .post('/command', async ({ body, set }) => {
            const { command } = body as { command: string };
            if (!command) {
                set.status = 400;
                return { success: false, error: 'Command is required' };
            }

            // Security check: Only allow pm2 commands
            if (!command.trim().startsWith('pm2 ')) {
                set.status = 403;
                return { success: false, error: 'Only PM2 commands are allowed via this API for security reasons.' };
            }

            try {
                const { exec } = require('child_process');
                return new Promise((resolve) => {
                    exec(command, (error: any, stdout: string, stderr: string) => {
                        if (error) {
                            // resolve instead of reject so the client gets a clean JSON response instead of a 500 stack trace
                            resolve({ success: false, error: error.message, stderr, stdout });
                            return;
                        }
                        resolve({ success: true, stdout, stderr });
                    });
                });
            } catch (error: any) {
                set.status = 500;
                return { success: false, error: error.message };
            }
        }, { beforeHandle: authorize(['superadmin', 'admin']) })
    )

    // Public Equipment Stats
    .get('/api/equipment/stats', async () => {
        try {
            const stats = await db.getEquipmentStatsSummary();

            const response = {
                total: stats?.total || 0,
                normal: 0,
                warning: 0,
                alert: 0,
                offline: 0,
                disconnect: 0,
                byCategory: {
                    Communication: 0,
                    Navigation: 0,
                    Surveillance: 0,
                    'Data Processing': 0,
                    Support: 0
                }
            };

            // Map Statuses
            if (stats && Array.isArray(stats.statuses)) {
                stats.statuses.forEach((row: any) => {
                    const status = row.status.toLowerCase();
                    if (status === 'normal') response.normal = parseInt(row.count) || 0;
                    else if (status === 'warning') response.warning = parseInt(row.count) || 0;
                    else if (status === 'alert') response.alert = parseInt(row.count) || 0;
                    else if (status === 'offline') response.offline = parseInt(row.count) || 0;
                    else if (status === 'disconnect') response.disconnect = parseInt(row.count) || 0;
                });
            }

            // Map Categories
            if (stats && Array.isArray(stats.categories)) {
                stats.categories.forEach((row: any) => {
                    if (response.byCategory[row.category as keyof typeof response.byCategory] !== undefined) {
                        response.byCategory[row.category as keyof typeof response.byCategory] = parseInt(row.count) || 0;
                    }
                });
            }

            return response;
        } catch (error: any) {
            console.error('[API] Error fetching equipment stats:', error);
            return {
                total: 0, normal: 0, warning: 0, alert: 0, offline: 0, disconnect: 0,
                byCategory: { Communication: 0, Navigation: 0, Surveillance: 0, 'Data Processing': 0, Support: 0 }
            };
        }
    })

    // Public Airports Data (Required for Public Dashboard)
    .get('/api/airports', async ({ set }) => {
        const airports = await db.getAllAirports();
        const allEquipment = await db.getAllEquipment({ limit: 10000, isActive: 'all' });
        const equipmentData = allEquipment.data || allEquipment;
        
        set.headers = {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0'
        };

        return (airports || []).map((airport: any) => {
            const airportId = airport.id;
            const airportEquipment = (equipmentData || []).filter((e: any) =>
                e.airport_id === airportId || e.branch_id === airportId || e.airportId === airportId || e.branchId === airportId
            );

            // Only consider equipment that is active for calculations
            const activeEquipment = (airportEquipment || []).filter((e: any) =>
                e.isActive === true || e.isActive === 'true' || e.is_active === 1 || e.is_active === '1' || e.is_active === true
            );

            return {
                ...airport,
                status: getAirportStatus(airportId, activeEquipment),
                equipmentCount: getEquipmentCountByCategory(activeEquipment),
                activeEquipmentCount: getEquipmentCountByCategory(activeEquipment),
                totalEquipment: activeEquipment.length,
                totalActiveEquipment: activeEquipment.length
            };
        });
    })

    .get('/health', async () => {
        const { isEmsEnabled } = require('./connection/ems');
        const { getVersionInfo } = require('./utils/app_version');
        const versionInfo = getVersionInfo();
        const queue = await getRawQueueStats();
        const memory = process.memoryUsage();
        const uptimeMs = Date.now() - SERVICE_STARTED_AT;
        const queueNearLimit = queue.pending >= Math.floor(queue.maxPending * 0.9);

        return {
            status: queueNearLimit ? 'degraded' : 'ok',
            appVersion: versionInfo.app_version,
            app_version: versionInfo.app_version,
            app_version_number: versionInfo.app_version_number,
            version_changes: versionInfo.version_changes,
            runtime: 'Bun',
            framework: 'Elysia',
            serviceRole: SERVICE_ROLE,
            pipelineMode: PIPELINE_MODE,
            uptimeSeconds: Math.round(process.uptime()),
            startupGraceActive: uptimeMs < STARTUP_WATCHDOG_GRACE_MS,
            ems: {
                enabled: isEmsEnabled()
            },
            queue,
            memory: {
                rss: memory.rss,
                heapUsed: memory.heapUsed,
                heapTotal: memory.heapTotal,
                external: memory.external
            },
            checkedAt: new Date().toISOString()
        };
    })

    // --- PUBLIC PARSING CONFIG ROUTES ---
    .get('/api/parsing-configs', async () => await db.getAllParsingConfigs())
    .get('/api/parsing-configs/:id', async ({ params, set }) => {
        const config = await db.getParsingConfigById(params.id);
        if (!config) {
            set.status = 404;
            return { message: 'Config not found' };
        }
        return config;
    })
    // Legacy mapping
    .get('/api/snmp/templates', async () => await db.getAllParsingConfigs())

    // --- PUBLIC PING TOOL ---
    .group('/api/ping', (app) =>
        app
            .post('/start', async ({ body, set }) => {
                const { ip, interval } = body as any;

                if (!ip || !interval) {
                    set.status = 400;
                    return { error: 'IP dan interval wajib diisi' };
                }

                const ipRegex = /^(\d{1,3}\.){3}\d{1,3}$/;
                if (!ipRegex.test(ip)) {
                    set.status = 400;
                    return { error: 'Format IP tidak valid' };
                }

                if (interval < 1 || interval > 60) {
                    set.status = 400;
                    return { error: 'Interval harus antara 1-60 detik' };
                }

                // Clear existing
                if (state.ping.interval) {
                    clearInterval(state.ping.interval);
                    state.ping.results = [];
                }

                state.ping.currentIp = ip;
                const intervalMs = interval * 1000;

                try {
                    // Initial ping
                    const { ping } = require('./utils/network');
                    const result = await ping.promise.probe(ip, { timeout: 5 });

                    state.ping.results.push({
                        time: new Date().toISOString(),
                        alive: result.alive,
                        responseTime: result.time,
                        host: ip
                    });

                    // Start interval
                    state.ping.interval = setInterval(async () => {
                        try {
                            const pResult = await ping.promise.probe(ip, { timeout: 5 });
                            state.ping.results.push({
                                time: new Date().toISOString(),
                                alive: pResult.alive,
                                responseTime: pResult.time || 0,
                                host: ip
                            });

                            if (state.ping.results.length > state.ping.maxResults) {
                                state.ping.results = state.ping.results.slice(-state.ping.maxResults);
                            }
                        } catch (e: any) {
                            console.error('[Ping] Error:', e.message);
                        }
                    }, intervalMs);

                    return {
                        message: `Ping ke ${ip} setiap ${interval} detik dimulai`,
                        ip: ip,
                        interval: interval,
                        status: result.alive ? 'online' : 'offline',
                        responseTime: result.time
                    };
                } catch (error: any) {
                    set.status = 500;
                    return { error: error.message };
                }
            })
            .post('/stop', () => {
                if (state.ping.interval) {
                    clearInterval(state.ping.interval);
                    state.ping.interval = null;

                    const result = {
                        message: 'Ping dihentikan',
                        ip: state.ping.currentIp,
                        results: state.ping.results.length
                    };

                    state.ping.currentIp = null;
                    return result;
                }
                return { message: 'Tidak ada ping aktif' };
            })
            .get('/status', () => {
                return {
                    active: state.ping.interval !== null,
                    ip: state.ping.currentIp,
                    results: state.ping.results,
                    totalResults: state.ping.results.length
                };
            })
            .get('/results', () => {
                return {
                    ip: state.ping.currentIp,
                    active: state.ping.interval !== null,
                    results: state.ping.results
                };
            })
    )
    .group('/api/equipment', (app) =>
        app
            // Equipment List
            .get('/', async ({ query, set }) => {
                try {
                    const { airportId, branchId, category, isActive, page = 1, limit = 1000, includeData } = query;

                    const result = await db.getAllEquipment({
                        branchId: branchId ? parseInt(branchId as string) : undefined,
                        category: (category as string) || undefined,
                        isActive: isActive === 'all' ? 'all' : isActive === 'false' ? false : true,
                        page: parseInt(page as string),
                        limit: parseInt(limit as string),
                        includeData: includeData === 'true'
                    });
                    
                    set.headers = {
                        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
                        'Pragma': 'no-cache',
                        'Expires': '0'
                    };

                    return result;
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            })
            // Equipment Logs
            .get('/logs', async ({ query, set }) => {
                try {
                    const { equipmentId, source, from, to, page = 1, limit = 100 } = query;
                    const result = await db.getEquipmentLogs({
                        equipmentId: equipmentId ? parseInt(equipmentId as string) : undefined,
                        source: (source as string) || undefined,
                        from: (from as string) || undefined,
                        to: (to as string) || undefined,
                        page: parseInt(page as string),
                        limit: parseInt(limit as string)
                    });
                    return result;
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            })
            // Individual Equipment
            .get('/:id', async ({ params, set }) => {
                try {
                    const item = await equipmentService.getEquipmentWithConfig(params.id);
                    if (!item) {
                        set.status = 404;
                        return { message: 'Equipment not found' };
                    }
                    return item;
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            })
            // Create Equipment
            .post('/', async ({ body, set }) => {
                try {
                    const b = body as any;
                    const branchId = b.branchId || b.airportId;
                    const ipAddress = b.ipAddress || (b.snmpConfig && b.snmpConfig.ip);

                    const newEquipment = await db.createEquipment({
                        ...b,
                        branchId: branchId ? parseInt(branchId.toString()) : undefined,
                        airportId: b.airportId ? parseInt(b.airportId.toString()) : undefined,
                        ipAddress
                    });
                    set.status = 201;
                    pushSyncToTOC();
                    publishEquipmentConfigurationChanged('add', newEquipment).catch((e: any) => console.error('[EMS] Failed to publish config change:', e.message));
                    return newEquipment;
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat', 'teknisi_cabang']) })
            // Update Equipment
            .put('/:id', async ({ params, body, set }) => {
                try {
                    const b = body as any;
                    const branchId = b.branchId || b.airportId;
                    const ipAddress = b.ipAddress || (b.snmpConfig && b.snmpConfig.ip);

                    const updated = await db.updateEquipment(params.id, {
                        ...b,
                        branchId: branchId ? parseInt(branchId.toString()) : undefined,
                        airportId: b.airportId ? parseInt(b.airportId.toString()) : undefined,
                        ipAddress
                    });

                    if (!updated) {
                        set.status = 404;
                        return { message: 'Equipment not found' };
                    }
                    pushSyncToTOC();
                    publishEquipmentConfigurationChanged('update', updated).catch((e: any) => console.error('[EMS] Failed to publish config change:', e.message));
                    return updated;
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat', 'teknisi_cabang']) })
            // Delete Equipment
            .delete('/remove/:id', async ({ params, set }) => {
                try {
                    const equipmentIdStr = params.id.toString();

                    const authInfo = await db.getOtenticationByEquipment(equipmentIdStr);
                    if (authInfo && authInfo.length > 0) {
                        for (const ds of authInfo) {
                            publishDataSourceConfigurationChanged('delete', { 
                                id: ds.id, 
                                equipmentId: equipmentIdStr 
                            }).catch((e: any) => console.error('[EMS] Failed to publish datasource delete:', e.message));
                        }
                    }

                    await db.deleteOtenticationByEquipment(equipmentIdStr);
                    await db.deleteEquipment(equipmentIdStr);
                    pushSyncToTOC();
                    publishEquipmentConfigurationChanged('delete', { id: equipmentIdStr }).catch((e: any) => console.error('[EMS] Failed to publish config change:', e.message));
                    return { message: 'Equipment and its data sources deleted successfully (and synced to EMS)' };
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            // Discover MARC
            .get('/discover-marc', async ({ query, set }) => {
                const host = query.ip as string;
                const portStr = query.port as string;
                const rangeStr = query.rse_range as string;
                
                if (!host) {
                    set.status = 400;
                    return { success: false, message: 'IP address required' };
                }
                
                let port = 950;
                if (portStr) port = parseInt(portStr) || 950;
                
                let startRse = 1;
                let endRse = 100;
                if (rangeStr) {
                    const parts = rangeStr.split('-');
                    if (parts.length === 2) {
                        startRse = parseInt(parts[0]) || 1;
                        endRse = parseInt(parts[1]) || 100;
                    }
                }
                
                try {
                    const marcParser = require('./parsers/marc_pae');
                    const { discoverMarcRSEs } = marcParser._internal;
                    if (!discoverMarcRSEs) {
                        set.status = 500;
                        return { success: false, message: 'discoverMarcRSEs not found in marc_pae.js' };
                    }
                    const result = await discoverMarcRSEs(host, port, startRse, endRse, 1500);
                    return result;
                } catch (e: any) {
                    set.status = 500;
                    return { success: false, message: e.message };
                }
            })
            // Ping Equipment (Multi-tier)
            .get('/:id/ping', async ({ params, set }) => {
                const { pingTiered } = require('./utils/network');
                try {
                    const result = await pingTiered(params.id);
                    if (!result.success && result.tier === 0) { // Error
                        set.status = 500;
                        return result;
                    }
                    return result;
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            })
            // Manual Ping Test (Custom IP)
            .post('/ping', async ({ body, set }: { body: any; set: any }) => {
                const { pingHost, isValidIP } = require('./utils/network');
                try {
                    let rawIp = String(body?.ip || '').trim();
                    // Buang protokol (http://, https://) atau port (:502) jika terbawa
                    rawIp = rawIp.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].trim();

                    if (!rawIp || !isValidIP(rawIp)) {
                        set.status = 400;
                        return { success: false, message: `Invalid IP address format: "${body?.ip}"` };
                    }

                    const result = await pingHost(rawIp, 3);
                    return {
                        success: result.alive,
                        ip: rawIp,
                        status: result.alive ? 'online' : 'offline',
                        statistics: result.alive ? { avg: result.avg } : null,
                        timestamp: new Date().toISOString()
                    };
                } catch (error: any) {
                    set.status = 500;
                    return { success: false, message: error.message };
                }
            })
            // Aggregated Chart Data
            .get('/:id/chart/aggregated', async ({ params, query, set }) => {
                try {
                    const { tf = '24h' } = query;
                    const fileLogger = require('./utils/fileLogger');
                    const equipment = await db.getEquipmentById(params.id);
                    if (!equipment) {
                        set.status = 404;
                        return { message: 'Equipment not found' };
                    }
                    return await fileLogger.getAggregatedChartData(equipment.name, equipment.id, tf);
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            })
    )

    // --- SUP CATEGORY ROUTES ---
    .group('/api/sup-categories', (app) =>
        app.get('/', async () => await db.getAllSupCategories())
            .get('/:category', async ({ params }) => await db.getSupCategoriesByCategory(params.category))
            .put('/:category', async ({ params, body }) => {
                const result = await db.updateSupCategory(params.category, (body as any).sub_categories);
                pushSyncToTOC();
                return result;
            })
    )

    // --- PROXY ROUTE FOR UI (UNIVERSAL API SYNC) ---
    .post('/api/proxy', async ({ body, set }) => {
        try {
            const { url, method = 'GET', headers = {} } = body as any;
            if (!url) {
                set.status = 400;
                return { error: 'URL is required' };
            }
            const response = await fetch(url, {
                method: method.toUpperCase(),
                headers: { 'Accept': 'application/json', ...headers },
                signal: AbortSignal.timeout(10000)
            });
            
            const data = await response.json().catch(() => null);
            return {
                status: response.status,
                ok: response.ok,
                data: data
            };
        } catch (err: any) {
            set.status = 500;
            return { error: err.message };
        }
    })

    // --- EQUIPMENT OTENTICATION ROUTES ---
    .group('/api/otentication', (app) =>
        app.get('/:equipmentId', async ({ params }) => await db.getOtenticationByEquipment(params.equipmentId))
            .post('/', async ({ body }) => {
                const b = body as any;
                const result = await db.createOtentication(b);
                pushSyncToTOC();
                publishDataSourceConfigurationChanged('add', result || b).catch((e: any) => console.error('[EMS] Failed to publish datasource update:', e.message));
                return result;
            })
            .delete('/:equipmentId', async ({ params }) => {
                const result = await db.deleteOtenticationByEquipment(params.equipmentId);
                pushSyncToTOC();
                publishDataSourceConfigurationChanged('delete', { equipmentId: params.equipmentId }).catch((e: any) => console.error('[EMS] Failed to publish datasource delete:', e.message));
                return result;
            })
    )

    // --- LIMITATION CONFIG ROUTES ---
    .group('/api/limitations', (app) =>
        app.get('/:equipmentId', async ({ params }) => await db.getLimitationsByEquipment(params.equipmentId))
            .put('/', async ({ body }) => {
                const result = await db.updateLimitation(body as any);
                pushSyncToTOC();
                return result;
            })
            // Kirim ulang seluruh limitasi ke semua cabang (manual resync).
            // Pusat juga otomatis mengirim setiap kali limitation_config.json berubah.
            .post('/push-to-branches', async ({ set }) => {
                try {
                    const limitations = await db.getAllLimitations();
                    const results = await syncManager.pushConfigToBranches('limitations', limitations);

                    if (results.length === 0) {
                        return {
                            success: false,
                            message: 'Tidak ada cabang yang bisa dikirimi. Pastikan node ini IS_CENTRAL=true dan airport_config.json memiliki ipBranch.'
                        };
                    }

                    const okCount = results.filter((r: any) => r.success).length;
                    return {
                        success: okCount > 0,
                        message: `Limitasi dikirim ke ${okCount}/${results.length} cabang`,
                        results
                    };
                } catch (err: any) {
                    set.status = 500;
                    return { success: false, error: err.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
    )

    // --- AIRPORT ROUTES ---
    .group('/api/airports', (app) =>
        app
            .get('/:id', async ({ params, set }) => {
                const item = await db.getAirportById(params.id);
                if (!item) {
                    set.status = 404;
                    return { success: false, message: 'Airport not found' };
                }
                return item;
            })
            .post('/', async ({ body, set }) => {
                const item = await db.createAirport(body);
                set.status = 201;
                pushSyncToTOC();
                return item;
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .put('/:id', async ({ params, body, set }) => {
                const updated = await db.updateAirport(params.id, body);
                if (!updated) {
                    set.status = 404;
                    return { success: false, message: 'Airport not found' };
                }
                pushSyncToTOC();
                return updated;
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .delete('/:id', async ({ params }) => {
                await db.deleteAirport(params.id);
                pushSyncToTOC();
                return { success: true, message: 'Airport deleted' };
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .get('/gateway-status', async ({ query: { airportId }, set }) => {
                try {
                    if (!airportId) {
                        set.status = 400;
                        return { success: false, error: 'airportId query parameter required' };
                    }
                    const airportIdNum = parseInt(airportId as string);
                    const airport = await db.getAirportById(airportIdNum);

                    if (!airport) {
                        set.status = 404;
                        return {
                            success: false,
                            error: 'Airport not found',
                            gatewayHealthy: false
                        };
                    }

                    const gatewayIp = airport.ipBranch || airport.ip_branch;

                    if (!gatewayIp || gatewayIp.trim() === '') {
                        return {
                            success: true,
                            gatewayHealthy: false,
                            ip: null,
                            message: 'No gateway IP configured for this airport',
                            responseTime: null
                        };
                    }

                    // Ping gateway IP (timeout 3s)
                    const ping = require('ping');
                    const result = await ping.promise.probe(gatewayIp, { timeout: 3 });

                    const gatewayHealthy = result.alive;

                    return {
                        success: true,
                        gatewayHealthy,
                        ip: gatewayIp,
                        responseTime: gatewayHealthy ? result.time : null,
                    };
                } catch (error: any) {
                    if (!set.status || set.status === 200) set.status = 500;
                    return { success: false, error: error.message };
                }
            })
    )

    // --- BRANCH ROUTES ---
    .get('/api/branches', async () => await db.getAllAirports())

    // --- SNMP TEMPLATE ROUTES (MAIN) ---
    .group('/api/templates', (app) =>
        app
            .get('/', async () => await db.getAllSnmpTemplates())
            .get('/:id', async ({ params, set }) => {
                const item = await db.getSnmpTemplateById(params.id);
                if (!item) {
                    set.status = 404;
                    return { message: 'Template not found' };
                }
                return item;
            })
            .post('/', async ({ body, set }) => {
                try {
                    const id = 'custom_' + Date.now();
                    const newTemplate = await db.createSnmpTemplate({ ...(body as any), id, isDefault: false });
                    set.status = 201;
                    return newTemplate;
                } catch (error: any) {
                    set.status = 500;
                    return { message: error.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .put('/:id', async ({ params, body, set }) => {
                const updated = await db.updateSnmpTemplate(params.id, body);
                if (!updated) {
                    set.status = 404;
                    return { message: 'Template not found' };
                }
                return updated;
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .delete('/:id', async ({ params, set }) => {
                const deleted = await db.deleteSnmpTemplate(params.id);
                if (!deleted) {
                    set.status = 404;
                    return { message: 'Template not found' };
                }
                return { message: 'Template deleted' };
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
    )

    // --- SNMP TEST ROUTES (BACKWARD COMPATIBILITY) ---
    .group('/api/snmp', (app) =>
        app
            .post('/test', async ({ body, set }) => {
                const { snmpGet } = require('./utils/network');
                const { ip, port, community, oid } = body as any;
                try {
                    const result = await snmpGet(oid, ip, port, community);
                    return { success: true, ...result };
                } catch (error: any) {
                    set.status = 500;
                    return { success: false, message: error.message };
                }
            })
            .get('/data/:id', async ({ params, set }) => {
                const { fetchAndParseData } = require('./utils/network');
                try {
                    const item = await equipmentService.getEquipmentWithConfig(params.id);
                    if (!item) {
                        set.status = 404;
                        return { message: 'Equipment not found' };
                    }

                    const config = item.snmpConfig || item.snmp_config;
                    if (!config || !config.enabled) {
                        set.status = 404;
                        return { message: 'SNMP not configured for this equipment' };
                    }

                    const { parsedData: data, status, triggeredParameters } = await fetchAndParseData(item);
                    const enrichedData = { ...data, _status: status, _triggered: triggeredParameters || [] };
                    state.snmpDataCache[item.id] = enrichedData;
                    return enrichedData;
                } catch (error: any) {
                    console.error(`[SNMP] Error for ${params.id}:`, error.message);
                    if (state.snmpDataCache[params.id]) {
                        return { ...state.snmpDataCache[params.id], error: error.message, cached: true };
                    }
                    set.status = 500;
                    return { message: 'Failed to fetch SNMP data', error: error.message };
                }
            })
    )



    // --- USER MANAGEMENT ROUTES ---


    // --- THRESHOLD ROUTES ---
    .group('/api/equipment/:id/thresholds', (app) =>
        app
            .get('/', async ({ params }) => await db.getThresholdsByEquipment(params.id))
            .post('/', async ({ params, body, set, request }) => {
                const correlationId = request.headers.get('x-correlation-id') || undefined;
                try {
                    const threshold = await db.createThreshold({ ...(body as any), equipment_id: parseInt(params.id) });
                    await publishThresholdResult('configuration.threshold.applied', {
                        equipmentId: parseInt(params.id),
                        thresholdId: threshold.id,
                        threshold,
                        result: 'created',
                        correlationId
                    }).catch((e: any) => console.warn('[EMS] Failed to publish threshold.applied:', e.message));
                    set.status = 201;
                    return threshold;
                } catch (error: any) {
                    await publishThresholdResult('configuration.threshold.failed', {
                        equipmentId: parseInt(params.id),
                        threshold: body,
                        result: 'create_failed',
                        reason: error.message,
                        correlationId
                    }).catch((e: any) => console.warn('[EMS] Failed to publish threshold.failed:', e.message));
                    set.status = 500;
                    return { message: 'Failed to create threshold', error: error.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .put('/:thresholdId', async ({ params, body, set, request }) => {
                const correlationId = request.headers.get('x-correlation-id') || undefined;
                try {
                    const updated = await db.updateThreshold(params.thresholdId, body);
                    if (!updated) {
                        set.status = 404;
                        return { message: 'Threshold not found' };
                    }

                    await publishThresholdResult('configuration.threshold.applied', {
                        equipmentId: parseInt(params.id),
                        thresholdId: updated.id || params.thresholdId,
                        threshold: updated,
                        result: 'updated',
                        correlationId
                    }).catch((e: any) => console.warn('[EMS] Failed to publish threshold.applied:', e.message));

                    return updated;
                } catch (error: any) {
                    await publishThresholdResult('configuration.threshold.failed', {
                        equipmentId: parseInt(params.id),
                        thresholdId: params.thresholdId,
                        threshold: body,
                        result: 'update_failed',
                        reason: error.message,
                        correlationId
                    }).catch((e: any) => console.warn('[EMS] Failed to publish threshold.failed:', e.message));
                    set.status = 500;
                    return { message: 'Failed to update threshold', error: error.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .delete('/:thresholdId', async ({ params }) => {
                await db.deleteThreshold(params.thresholdId);
                return { message: 'Threshold deleted' };
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
    )

    .post('/api/messaging/threshold/apply', async ({ body, set, request }) => {
        try {
            const payload = body as any;
            const correlationId = payload.correlationId || request.headers.get('x-correlation-id') || undefined;
            const targetSiteId = payload.targetSiteId || getLocalSiteId();

            const command = await publishThresholdApplyCommand({
                equipmentId: payload.equipmentId,
                threshold: payload.threshold,
                requestedBy: payload.requestedBy || 'api',
                targetSiteId,
                correlationId
            });

            if (payload.applyLocally) {
                let thresholdResult;
                if (payload.threshold?.id) {
                    thresholdResult = await db.updateThreshold(payload.threshold.id, payload.threshold);
                } else {
                    thresholdResult = await db.createThreshold({
                        ...(payload.threshold || {}),
                        equipment_id: parseInt(payload.equipmentId)
                    });
                }

                await publishThresholdResult('configuration.threshold.applied', {
                    equipmentId: parseInt(payload.equipmentId),
                    thresholdId: thresholdResult?.id,
                    threshold: thresholdResult,
                    result: payload.threshold?.id ? 'updated' : 'created',
                    correlationId
                }).catch((e: any) => console.warn('[EMS] Failed to publish threshold.applied:', e.message));

                return {
                    success: true,
                    command_queue: command.queue,
                    applied_locally: true,
                    threshold: thresholdResult,
                    correlation_id: correlationId
                };
            }

            return {
                success: true,
                command_queue: command.queue,
                applied_locally: false,
                correlation_id: correlationId
            };
        } catch (error: any) {
            set.status = 500;
            return { success: false, message: 'Failed to publish threshold apply command', error: error.message };
        }
    }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })

    .post('/api/messaging/equipment-snapshot/request', async ({ body, set, request }) => {
        try {
            const payload = body as any;
            const equipmentId = parseInt(payload.equipmentId);
            const correlationId = payload.correlationId || request.headers.get('x-correlation-id') || undefined;
            const targetSiteId = payload.targetSiteId || getLocalSiteId();

            const requestResult = await publishEquipmentSnapshotRequested({
                equipmentId,
                sourceName: payload.sourceName,
                requestedBy: payload.requestedBy || 'api',
                targetSiteId,
                correlationId
            });

            let snapshot = null;
            if (payload.respondInline !== false) {
                snapshot = await buildEquipmentSnapshot(equipmentId);
                if (!snapshot) {
                    set.status = 404;
                    return { success: false, message: 'Equipment not found' };
                }

                await publishEquipmentSnapshotResponded({
                    equipmentId,
                    snapshot,
                    targetSiteId: payload.responseTargetSiteId || 'PUSAT',
                    correlationId
                }).catch((e: any) => console.warn('[EMS] Failed to publish snapshot response:', e.message));
            }

            return {
                success: true,
                request_queue: requestResult.queue,
                correlation_id: correlationId,
                snapshot
            };
        } catch (error: any) {
            set.status = 500;
            return { success: false, message: 'Failed to process equipment snapshot request', error: error.message };
        }
    }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })

    .post('/api/equipment/sync-to-pusat', async ({ body, set }) => {
        try {
            const payload = (body || {}) as any;
            const equipmentIds = Array.isArray(payload.equipmentIds) ? payload.equipmentIds : [];

            if (equipmentIds.length === 0) {
                set.status = 400;
                return { success: false, message: 'Daftar alat belum dipilih (equipmentIds kosong)' };
            }

            const results: any[] = [];
            const allAuths = await db.getAllOtentication();
            const allLimitations = await db.getAllLimitations ? await db.getAllLimitations() : [];

            for (const id of equipmentIds) {
                const equipment = await db.getEquipmentById(id);
                if (!equipment) continue;

                // Ambil data source / otentikasi terkait alat ini
                const datasources = allAuths.filter((a: any) => String(a.equipt_id) === String(id));

                // Ambil limitations / threshold terkait alat ini
                const limitations = allLimitations.filter((lim: any) => String(lim.equipment_id || lim.equipt_id) === String(id));

                const publishResult = await publishBatchEquipmentSync({
                    equipment,
                    datasources,
                    limitations
                }).catch((err: any) => {
                    console.error(`[EMS Sync] Error syncing equipment ${equipment.name} (${id}):`, err.message);
                    return { error: err.message };
                });

                results.push({
                    equipmentId: id,
                    name: equipment.name,
                    category: equipment.category,
                    sup_category: equipment.sup_category,
                    datasourcesCount: datasources.length,
                    limitationsCount: limitations.length,
                    queue: publishResult?.queue || (publishResult?.error ? 'FAILED' : 'PUBLISHED'),
                    status: publishResult?.error ? 'failed' : 'success',
                    error: publishResult?.error || null
                });
            }

            return {
                success: true,
                message: `Berhasil mengirim ${results.filter(r => r.status === 'success').length}/${results.length} konfigurasi alat ke Message Broker Pusat`,
                results
            };
        } catch (error: any) {
            set.status = 500;
            return { success: false, message: 'Gagal melakukan sinkronisasi ke pusat: ' + error.message };
        }
    }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })

    // --- PARSER ROUTES ---
    .post('/api/parser/test', async ({ body, set }) => {
        try {
            const ParserFactory = require('./parsers/factory');
            const { connectionType, parserConfig, sampleData } = body as any;
            const parser = ParserFactory.createParser(connectionType, { parser_config: parserConfig });
            if (!parser) {
                set.status = 400;
                return { message: `Unsupported connection type: ${connectionType}` };
            }
            const result = parser.parse(sampleData);
            return { success: true, parsed: result };
        } catch (error: any) {
            set.status = 500;
            return { success: false, error: error.message };
        }
    })

    // --- NETWORK MONITORING ROUTES ---
    // --- NETWORK MONITORING & SNIFFER ROUTES ---
    .group('/api/network', app => app
        .use(authenticate)
        .get('/interfaces', async () => ({ success: true, data: await require('./network/monitor').getNetworkInterfaces() }))
        .get('/ifstats', async () => ({ success: true, data: await require('./network/monitor').getInterfacesWithStats() }))
        .get('/stats', async () => ({ success: true, data: await require('./network/monitor').getNetworkStats() }))
        .get('/snmp-oid-catalog', async ({ query }) => {
            const { getCatalog } = require('./utils/snmp_oid_catalog');
            const profile = String((query.profile as string) || '').trim().toLowerCase();
            const catalog = await getCatalog();
            const filtered = profile
                ? catalog.filter((entry: any) => Array.isArray(entry.profiles) && entry.profiles.includes(profile))
                : catalog;

            return {
                success: true,
                data: {
                    total: filtered.length,
                    profile: profile || null,
                    items: filtered
                }
            };
        })
        .post('/ping', async ({ body }) => {
            const { host, count } = body as any;
            return { success: true, data: await require('./network/monitor').pingHost(host, count || 4) };
        })
        .get('/sniffer/packets', ({ query }) => {
            const sniffer = require('./network/sniffer');
            return { success: true, data: sniffer.getPackets(query) };
        })
        .get('/sniffer/stats', () => {
            const sniffer = require('./network/sniffer');
            return { success: true, data: sniffer.getStatistics() };
        })
        .post('/sniffer/start', async ({ body, set }) => {
            const sniffer = require('./network/sniffer');
            const { interface: iface } = body as any;
            await sniffer.start(iface);
            if (sniffer.captureMode === 'none') {
                set.status = 400;
                return { success: false, mode: sniffer.captureMode, error: sniffer.lastError || 'Capture failed to start' };
            }
            return { success: true, mode: sniffer.captureMode };
        })
        .post('/sniffer/stop', () => {
            const sniffer = require('./network/sniffer');
            sniffer.stop();
            return { success: true };
        })
        .post('/sniffer/clear', () => {
            const sniffer = require('./network/sniffer');
            sniffer.clear();
            return { success: true };
        })
        .get('/local-info', async () => ({ success: true, data: await require('./network/monitor').getLocalNetworkInfo() }))
        .get('/system-info', async () => ({ success: true, data: await require('./network/monitor').getSystemNetworkInfo() }))
        .get('/arp-table', async () => ({ success: true, data: await require('./network/monitor').getArpTable() }))
        .get('/discover-devices', async () => ({ success: true, data: await require('./network/monitor').discoverNetworkDevices() }))
        .get('/discover-snmp', async ({ query }) => ({ success: true, data: await require('./network/monitor').discoverSnmpDevices((query.community as string) || 'public') }))
        .post('/tcp-test', async ({ body }) => {
            const { testTcpConnection } = require('./network/tcp-tester');
            const { gatewayIp, deviceIp, port, syncMarker } = body as any;
            const result = await testTcpConnection(gatewayIp, deviceIp, parseInt(port), syncMarker);
            return { success: true, data: result };
        })
        .post('/tcp-scan', async ({ body }) => {
            const { scanPorts } = require('./network/tcp-tester');
            const { deviceIp, startPort, endPort } = body as any;
            const openPorts = await scanPorts(deviceIp, parseInt(startPort), parseInt(endPort));
            return { success: true, data: { openPorts } };
        })
        .post('/snmp-get', async ({ body }) => {
            const { ip, port, community, version, oid } = body as any;
            const snmp = require('snmp-native');
            const { getCatalog, enrichVarBind, formatBindingLine } = require('./utils/snmp_oid_catalog');
            let session: any = null;

            try {
                const safeIp = String(ip || '').trim().replace(/[^a-zA-Z0-9.:-]/g, '');
                const safeCommunity = community ? String(community).replace(/[^a-zA-Z0-9_-]/g, '') : 'public';
                const safeOid = oid ? String(oid).replace(/[^0-9.]/g, '') : '';
                const portNum = Number.parseInt(String(port || '161'), 10);
                const safePort = Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 ? portNum : 161;
                const versionMap: Record<string, number> = {
                    '1': snmp.Versions.SNMPv1,
                    '2c': snmp.Versions.SNMPv2c,
                };
                const safeVersion = versionMap[String(version || '2c')] ?? snmp.Versions.SNMPv2c;

                if (!safeIp) throw new Error('Device IP is required');
                if (!safeOid) throw new Error('OID is required for SNMP GET');

                console.log(`[SNMP Terminal] GET ${safeIp}:${safePort} v${version || '2c'} with community ${safeCommunity} and OID ${safeOid}`);

                session = new snmp.Session({
                    host: safeIp,
                    port: safePort,
                    community: safeCommunity,
                    version: safeVersion,
                    timeouts: [4000, 4000, 4000],
                });

                const cleanOid = safeOid.startsWith('.') ? safeOid.substring(1) : safeOid;
                const targetOid = cleanOid.split('.').map(Number);

                const vb = await new Promise<any>((resolve, reject) => {
                    session.get({ oid: targetOid }, (err: any, bindings: any[]) => {
                        if (err) reject(err);
                        else resolve(bindings?.[0] || null);
                    });
                });
                const catalog = await getCatalog();
                const binding = vb ? enrichVarBind(vb, catalog) : null;

                return {
                    success: true,
                    data: {
                        output: binding ? formatBindingLine(binding) : 'No data returned.',
                        binding
                    }
                };
            } catch (error: any) {
                console.error('[SNMP Terminal] GET Error:', error);
                const message = error?.message === 'Timeout'
                    ? 'Timeout: target did not respond. Check IP/port, SNMP version, community string, UDP/161 access, and whether the device exposes that OID.'
                    : error.message;
                return {
                    success: true,
                    data: {
                        output: `Error: ${message}`
                    }
                };
            } finally {
                if (session && typeof session.close === 'function') {
                    try {
                        session.close();
                    } catch {}
                }
            }
        })
        .post('/snmp-walk', async ({ body }) => {
            const { ip, port, community, version, oid } = body as any;
            const snmp = require('snmp-native');
            const { getCatalog, enrichVarBind, formatBindingLine } = require('./utils/snmp_oid_catalog');
            let session: any = null;

            try {
                // Security: sanitize inputs
                const safeIp = String(ip || '').trim().replace(/[^a-zA-Z0-9.:-]/g, '');
                const safeCommunity = community ? String(community).replace(/[^a-zA-Z0-9_-]/g, '') : 'public';
                const safeOid = oid ? oid.replace(/[^0-9.]/g, '') : '';
                const portNum = Number.parseInt(String(port || '161'), 10);
                const safePort = Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 ? portNum : 161;
                const versionMap: Record<string, number> = {
                    '1': snmp.Versions.SNMPv1,
                    '2c': snmp.Versions.SNMPv2c,
                };
                const safeVersion = versionMap[String(version || '2c')] ?? snmp.Versions.SNMPv2c;

                if (!safeIp) {
                    throw new Error('Device IP is required');
                }

                console.log(`[SNMP Terminal] Walking ${safeIp}:${safePort} v${version || '2c'} with community ${safeCommunity} and OID ${safeOid || '(default)'}`);

                session = new snmp.Session({
                    host: safeIp,
                    port: safePort,
                    community: safeCommunity,
                    version: safeVersion,
                    timeouts: [4000, 4000, 4000],
                });

                const cleanOid = safeOid.startsWith('.') ? safeOid.substring(1) : safeOid;
                const fallbackRoots = cleanOid
                    ? [cleanOid.split('.').map(Number)]
                    : [
                        [1, 3, 6, 1, 2, 1], // mib-2: closer to practical snmpwalk defaults
                        [1, 3, 6, 1, 4, 1], // enterprises
                    ];

                let vbs: any[] = [];
                let lastError: any = null;

                for (const targetOid of fallbackRoots) {
                    try {
                        const result = await new Promise<any[]>((resolve, reject) => {
                            session.getSubtree({ oid: targetOid, combinedTimeout: 12000 }, (err: any, bindings: any[]) => {
                                if (err) reject(err);
                                else resolve(bindings || []);
                            });
                        });

                        if (result.length > 0) {
                            vbs = result;
                            break;
                        }
                    } catch (err: any) {
                        lastError = err;
                    }
                }

                if (vbs.length === 0 && lastError) {
                    throw lastError;
                }

                let output = '';
                if (vbs.length === 0) {
                    output = 'No data returned from default SNMP walk roots.';
                } else {
                    const catalog = await getCatalog();
                    const bindings = vbs.map((vb: any) => enrichVarBind(vb, catalog));
                    output = bindings.map((binding: any) => formatBindingLine(binding)).join('\n');
                    return {
                        success: true,
                        data: {
                            output,
                            bindings
                        }
                    };
                }

                return {
                    success: true,
                    data: {
                        output: output
                    }
                };
            } catch (error: any) {
                console.error('[SNMP Terminal] Error:', error);
                const message = error?.message === 'Timeout'
                    ? 'Timeout: target did not respond. Check IP/port, SNMP version, community string, UDP/161 access, and whether the device allows SNMP walk for that OID.'
                    : error.message;
                return {
                    success: true,
                    data: {
                        output: `Error: ${message}`
                    }
                };
            } finally {
                if (session && typeof session.close === 'function') {
                    try {
                        session.close();
                    } catch {}
                }
            }
        })
    )

    // --- SERVER AUDIT WATCHLIST ROUTES ---
    .group('/api/server-audit', app => app
        .use(authenticate)
        .get('/watchlist', async ({ query }) => {
            const fs = require('fs');
            const path = require('path');
            const filePath = path.resolve(process.cwd(), 'db/server_watchlist_config.json');
            try {
                if (fs.existsSync(filePath)) {
                    const raw = fs.readFileSync(filePath, 'utf8');
                    const parsed = JSON.parse(raw);
                    const host = (query.host as string) || '';
                    if (host) {
                        if (parsed[host] && Array.isArray(parsed[host].apps)) {
                            return { success: true, host, apps: parsed[host].apps };
                        }
                        if (Array.isArray(parsed.watchlist)) {
                            const found = parsed.watchlist.find((w: any) => w.device === host);
                            if (found && Array.isArray(found.apps)) {
                                return { success: true, host, apps: found.apps };
                            }
                        }
                        return { success: true, host, apps: [] };
                    }
                    return { success: true, config: parsed };
                }
            } catch (err: any) {
                console.error('[SERVER AUDIT] Error reading watchlist:', err);
            }
            return { success: true, config: {} };
        })
        .post('/watchlist', async ({ body, set }) => {
            const fs = require('fs');
            const path = require('path');
            const filePath = path.resolve(process.cwd(), 'db/server_watchlist_config.json');
            try {
                const { host, apps } = body as any;
                if (!host || !Array.isArray(apps)) {
                    set.status = 400;
                    return { success: false, error: 'host (string) dan apps (array) diperlukan' };
                }
                let config: any = {};
                if (fs.existsSync(filePath)) {
                    try {
                        config = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                    } catch {}
                }
                config[host] = {
                    device: host,
                    description: `Watchlist target ${host}`,
                    updated_at: new Date().toISOString(),
                    apps
                };
                fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf8');
                return { success: true, message: `Watchlist untuk ${host} berhasil diperbarui`, host, appsCount: apps.length };
            } catch (err: any) {
                set.status = 500;
                return { success: false, error: err.message };
            }
        })
    )

    // --- PACKET EXPORT ROUTE ---
    .group('/api/sniffer', app => app
        .use(authenticate)
        .get('/export', async ({ query, set }) => {
            const sniffer = require('./network/sniffer');
            const format = (query.format as string) || 'json';
            const data = sniffer.export(format);

            if (format === 'csv') {
                set.headers['Content-Type'] = 'text/csv';
                set.headers['Content-Disposition'] = `attachment; filename=packets_${Date.now()}.csv`;
            }
            return data;
        })
    )

    // --- CONFIGURATION MANAGEMENT ROUTES (Issue #12) ---
    .group('/api/config', (app) =>
        app
            // Public read-only access for lookups (required for UI initialization)
            .get('/limitations', async () => await db.getAllLimitations())
            .get('/authentications', async () => await db.getAllOtentication())
            .get('/parsings', async () => await db.getAllParsingConfigs())
            .get('/categories', async () => await db.getAllCategories())
            .get('/sup-categories', async () => await db.getAllSupCategories())
            .get('/branch-profile', async () => await db.getBranchProfile())
            .put('/branch-profile', async ({ body, set }) => {
                try {
                    const updated = await db.updateBranchProfile(body as any);
                    return { success: true, message: 'Branch profile updated successfully', data: updated };
                } catch (err: any) {
                    set.status = 500;
                    return { success: false, message: 'Failed to update branch profile: ' + err.message };
                }
            })

            // Require authentication for modifications
            .use(authenticate)
            // Limitations
            .post('/limitations', async ({ body, set }) => {
                const item = await db.createLimitation(body as any);
                set.status = 201;
                pushSyncToTOC();
                return item;
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .put('/limitations/:id', async ({ params, body, set }) => {
                const updated = await db.updateLimitation(params.id, body);
                if (!updated) { set.status = 404; return { message: 'Not found' }; }
                pushSyncToTOC();
                return updated;
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .delete('/limitations/:id', async ({ params }) => {
                await db.deleteLimitation(params.id);
                pushSyncToTOC();
                return { message: 'Deleted' };
            }, { beforeHandle: authorize(['superadmin', 'admin']) })

            // Authentications (IP Components)
            .post('/authentications', async ({ body, set }) => {
                const item = await db.createOtentication(body as any);
                set.status = 201;
                pushSyncToTOC();
                publishDataSourceConfigurationChanged('add', item).catch((e: any) => console.error('[EMS] Failed to publish datasource add:', e.message));
                return item;
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .put('/authentications/:id', async ({ params, body, set }) => {
                const updated = await db.updateOtentication(params.id, body);
                if (!updated) { set.status = 404; return { message: 'Not found' }; }
                pushSyncToTOC();
                publishDataSourceConfigurationChanged('update', updated).catch((e: any) => console.error('[EMS] Failed to publish datasource update:', e.message));
                return updated;
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .delete('/authentications/:id', async ({ params }) => {
                await db.deleteOtentication(params.id);
                pushSyncToTOC();
                // We use 'delete' and pass equipmentId as null because we only have authentication id here. The payload processor should handle it or it's just a purge event.
                publishDataSourceConfigurationChanged('delete', { equipt_id: null, id: params.id }).catch((e: any) => console.error('[EMS] Failed to publish datasource delete:', e.message));
                return { message: 'Deleted' };
            }, { beforeHandle: authorize(['superadmin', 'admin']) })

            // Parsing Templates
            .post('/parsings', async ({ body, set }) => {
                const item = await db.createParsingConfig(body as any);
                set.status = 201;
                pushSyncToTOC();
                return item;
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .put('/parsings/:id', async ({ params, body, set }) => {
                const updated = await db.updateParsingConfig(params.id, body);
                if (!updated) { set.status = 404; return { message: 'Not found' }; }
                pushSyncToTOC();
                return updated;
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .delete('/parsings/:id', async ({ params }) => {
                await db.deleteParsingConfig(params.id);
                pushSyncToTOC();
                return { message: 'Deleted' };
            }, { beforeHandle: authorize(['superadmin', 'admin']) })

            // Categories & Sup Categories
            .post('/sup-categories', async ({ body, set }) => {
                const item = await db.createSupCategory(body as any);
                set.status = 201;
                return item;
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .delete('/sup-categories/:id', async ({ params }) => {
                await db.deleteSupCategory(params.id);
                return { message: 'Deleted' };
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
    )

    // --- SWITCH AUDIT OID CONFIG ROUTES ---
    .group('/api/switch-audit', (app) =>
        app
            .get('/config', async () => {
                const { getSwitchAuditConfig, getDefaultSwitchAuditConfig } = require('./config/switch_audit_oids');
                return {
                    success: true,
                    effective: await getSwitchAuditConfig(),
                    defaults: getDefaultSwitchAuditConfig()
                };
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .put('/config', async ({ body, set }) => {
                try {
                    const { saveSwitchAuditConfig } = require('./config/switch_audit_oids');
                    const saved = await saveSwitchAuditConfig(body as any);
                    return { success: true, message: 'Konfigurasi OID Switch Audit disimpan', data: saved };
                } catch (err: any) {
                    set.status = 400;
                    return { success: false, error: err.message };
                }
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .delete('/config', async () => {
                const { resetSwitchAuditConfig } = require('./config/switch_audit_oids');
                return { success: true, message: 'Konfigurasi OID dikembalikan ke default', data: await resetSwitchAuditConfig() };
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .post('/test-oid', async ({ body, set }) => {
                const { source_id, oid } = (body || {}) as any;
                const allAuths = await db.getAllOtentication();
                const src = (allAuths || []).find((s: any) => String(s.id) === String(source_id));
                if (!src) {
                    set.status = 404;
                    return { success: false, error: 'Data source tidak ditemukan' };
                }

                const cleanOid = String(oid || '').replace(/^\./, '');
                if (!/^\d+(\.\d+)+$/.test(cleanOid)) {
                    set.status = 400;
                    return { success: false, error: 'OID tidak valid (harus angka bertitik)' };
                }

                const snmp = require('snmp-native');
                const snmpVersion = String(src.snmp_version || '2c').toLowerCase().replace(/^v/, '') === '1'
                    ? snmp.Versions.SNMPv1
                    : snmp.Versions.SNMPv2c;

                return new Promise((resolve) => {
                    const session = new snmp.Session({
                        host: src.ip_address,
                        port: parseInt(src.snmp_port, 10) || 161,
                        community: src.community || 'public',
                        version: snmpVersion,
                        timeouts: [4000]
                    });

                    session.getSubtree({
                        oid: cleanOid.split('.').map(Number),
                        combinedTimeout: 5000
                    }, (err: any, vbs: any[]) => {
                        try { session.close(); } catch (_) { }

                        if (err) {
                            set.status = 502;
                            resolve({ success: false, error: err.message });
                            return;
                        }

                        resolve({
                            success: true,
                            count: vbs ? vbs.length : 0,
                            values: (vbs || []).slice(0, 20).map((vb: any) => ({
                                oid: Array.isArray(vb.oid) ? vb.oid.join('.') : String(vb.oid),
                                value: String(vb.value),
                                type: vb.type
                            }))
                        });
                    });
                });
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .get('/events', async ({ query }) => {
                const activityStore = require('./services/activity_store');
                const activityListener = require('./services/activity_listener');
                const q = query as any;
                const result = await activityStore.query({
                    limit: q.limit,
                    offset: q.offset,
                    type: q.type,
                    severity: q.severity,
                    source_ip: q.source_ip,
                    since: q.since,
                    q: q.q
                });
                return { success: true, ...result, listener: activityListener.getStatus() };
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
            .delete('/events', async () => {
                const activityStore = require('./services/activity_store');
                await activityStore.clearEvents();
                return { success: true, message: 'Activity log dibersihkan' };
            }, { beforeHandle: authorize(['superadmin', 'admin']) })
            .get('/events/status', async () => {
                const activityListener = require('./services/activity_listener');
                return { success: true, ...activityListener.getStatus() };
            }, { beforeHandle: authorize(['superadmin', 'admin', 'user_pusat']) })
    )

    // --- UTILS ROUTES ---

    .group('/api/utils', (app) => {
        return app.use(authenticate)
            .get('/ping', () => ({ success: true, message: 'Utils API is active' }))
            .get('/list-files', async ({ query, set }) => {
                const { readdir } = require('node:fs/promises');
                const { join, normalize, resolve, sep } = require('node:path');

                try {
                    const requestedPath = (query.path as string) || '.';
                    const rootDir = process.cwd();

                    // Normalize requested path to remove .. etc
                    let safePath = normalize(requestedPath).replace(/^(\.\.(\/|\\|$))+/, '');
                    if (safePath === '.' || safePath === './' || safePath === '/') safePath = '';

                    const targetDir = resolve(rootDir, safePath);

                    // Security: ensure targetDir is within rootDir
                    if (!targetDir.startsWith(rootDir)) {
                        set.status = 403;
                        return { error: 'Access denied: Path is outside project directory' };
                    }

                    const entries = await readdir(targetDir, { withFileTypes: true });
                    const contents = entries.map((entry: any) => {
                        const relativeEntryPath = join(safePath, entry.name);
                        const webPath = '/' + relativeEntryPath.split(sep).join('/');

                        return {
                            name: entry.name,
                            isDir: entry.isDirectory(),
                            path: webPath
                        };
                    });

                    // Filtering for security and relevance
                    const filteredContents = contents.filter((c: any) =>
                        !c.name.startsWith('.') &&
                        !c.name.includes('node_modules')
                    );

                    return {
                        success: true,
                        currentPath: '/' + safePath.split(sep).join('/'),
                        parentPath: (safePath === '' || safePath === '.') ? null : '/' + normalize(join(safePath, '..')).split(sep).join('/'),
                        contents: filteredContents.sort((a: any, b: any) => (b.isDir ? 1 : 0) - (a.isDir ? 1 : 0) || a.name.localeCompare(b.name))
                    };
                } catch (error: any) {
                    set.status = 500;
                    return { success: false, error: error.message };
                }
            });
    })
    // Root Dashboard Serving (Explicit direct serving with Node fallback BEFORE staticPlugin)
    .get('/', () => {
        try {
            const fs = require('fs');
            const path = require('path');
            const filePath = path.resolve(process.cwd(), 'public/index.html');
            if (fs.existsSync(filePath)) {
                return new Response(fs.readFileSync(filePath), {
                    headers: { 'Content-Type': 'text/html; charset=utf-8' }
                });
            }
        } catch (e) {
            console.error('[ROUTER] Error serving index.html:', e);
        }
        return new Response('Monitoring ARIFIN', { headers: { 'Content-Type': 'text/plain' } });
    })
    .get('/index.html', () => {
        try {
            const fs = require('fs');
            const path = require('path');
            const filePath = path.resolve(process.cwd(), 'public/index.html');
            if (fs.existsSync(filePath)) {
                return new Response(fs.readFileSync(filePath), {
                    headers: { 'Content-Type': 'text/html; charset=utf-8' }
                });
            }
        } catch (e) {
            console.error('[ROUTER] Error serving index.html:', e);
        }
        return new Response('Monitoring ARIFIN', { headers: { 'Content-Type': 'text/plain' } });
    })
    .get('/favicon.ico', ({ set }) => {
        try {
            const fs = require('fs');
            const path = require('path');
            const icoPath = path.resolve(process.cwd(), 'public/favicon.ico');
            const pngPath = path.resolve(process.cwd(), 'public/icon.png');
            const targetPath = fs.existsSync(icoPath) ? icoPath : (fs.existsSync(pngPath) ? pngPath : null);

            if (targetPath) {
                const isPng = targetPath.endsWith('.png');
                return new Response(fs.readFileSync(targetPath), {
                    headers: { 'Content-Type': isPng ? 'image/png' : 'image/x-icon' }
                });
            }
        } catch (e) {
            console.error('[ROUTER] Error serving favicon.ico:', e);
        }
        set.status = 204;
        return '';
    })

    // Move Static Plugin to the END to serve other static assets
    .use(staticPlugin({ assets: 'public', prefix: '' }))

    .get('/api/test-chain', () => {
        console.log('[DEBUG-ROUTER] Hit /api/test-chain');
        return { chain: 'complete', timestamp: new Date().toISOString() };
    });

if (SHOULD_START_WEB) {
    app.listen({ port: PORT, hostname: '0.0.0.0' });
    console.log(`🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`);
} else {
    console.log(`[SYSTEM] SERVICE_ROLE=${SERVICE_ROLE} running without web server`);
}

// Initialize Services (similar to server.js)
let isInitializing = false;
async function startServices() {
    if (isInitializing) return;
    isInitializing = true;

    try {
        console.log(`[SYSTEM] Initializing core services... role=${SERVICE_ROLE} pipeline=${PIPELINE_MODE}`);

        // 1. Sync Data Sources with Equipment Categories (NEW)
        try {
            await db.syncOtenticationSupCategory();
        } catch (e) {
            console.error('[SYSTEM] Error syncing categories:', e);
        }

        // 2. Load SNMP Templates into cache
        try {
            state.snmpTemplatesCache = await templateService.getAllTemplates();
            console.log(`[SNMP] ${state.snmpTemplatesCache?.length || 0} templates loaded from JSON`);
        } catch (e) {
            console.error('[SYSTEM] Error loading templates:', e);
        }

        // 3. Start Background Schedulers
        if (SHOULD_START_COLLECTOR) {
            const collector = new DataCollectorScheduler(new EquipmentService(db));

            // Run testing every 60 seconds as requested
            setInterval(async () => {
                try {
                    await collectEquipmentData();
                } catch (e) {
                    console.error('[SCHEDULER] collectEquipmentData error:', e);
                }
            }, 60000);

            // Initial run after a short delay
            setTimeout(async () => {
                try {
                    await collectEquipmentData();
                } catch (e) {
                    console.error('[SCHEDULER] Initial collectEquipmentData error:', e);
                }
            }, 5000);

            // Start Branch Heartbeat
            try {
                const { startHeartbeat } = require('./services/heartbeat');
                startHeartbeat();
            } catch (e) {
                console.error('[SYSTEM] heartbeat init error:', e);
            }

            // Periodic EMS Telemetry Keepalive (Semua alat termasuk Disconnect dikirim ke Pusat tiap 30 detik)
            const runPeriodicTelemetrySync = async () => {
                let intervalSec = 30;
                try {
                    const profile = await db.getBranchProfile();
                    if (profile && profile.emsTelemetryIntervalSeconds) {
                        intervalSec = Math.max(5, Number(profile.emsTelemetryIntervalSeconds));
                    }
                } catch (_) {}

                setInterval(async () => {
                    try {
                        await equipmentService.publishAllEquipmentTelemetrySnapshot();
                    } catch (e) {
                        console.error('[EMS-SYNC] Periodic telemetry broadcast error:', e);
                    }
                }, intervalSec * 1000);
            };

            setTimeout(runPeriodicTelemetrySync, 10000); // Mulai setelah startup 10 detik
        }

        if (SHOULD_START_PROCESSOR) {
            setInterval(async () => {
                try {
                    await checkEquipmentWatchdog();
                } catch (e) {
                    console.error('[WATCHDOG] Error:', e);
                }
            }, 60000);
        }

        // 5. Start History Log Cleanup (Scheduled at 00:00 UTC)
        const fileLogger = require('./utils/fileLogger');

        const scheduleCleanup = () => {
            try {
                const now = new Date();
                const nextRun = new Date(now);
                nextRun.setUTCHours(24, 0, 0, 0); // Next day 00:00 UTC

                const delay = nextRun.getTime() - now.getTime();
                if (delay < 0) return; // Prevent negative delay

                console.log(`[SYSTEM] Next log cleanup scheduled in ${Math.round(delay / 3600000)} hours (at 00:00 UTC)`);

                setTimeout(async () => {
                    try {
                        await fileLogger.cleanupOldLogs();
                    } catch (e) {
                        console.error('[CLEANUP] Error:', e);
                    }
                    scheduleCleanup(); // Schedule for next day
                }, delay);
            } catch (e) {
                console.error('[SYSTEM] scheduleCleanup setup error:', e);
            }
        };

        // Initial check on startup
        setTimeout(async () => {
            try {
                await fileLogger.cleanupOldLogs();
            } catch (e) {
                console.error('[CLEANUP] Initial cleanup error:', e);
            }
        }, 5000);

        // Start scheduler
        if (SHOULD_START_PROCESSOR) {
            scheduleCleanup();
        }

        // Memory Usage Monitor
        setInterval(() => {
            const memoryUsage = process.memoryUsage();
            const formatMemory = (bytes: number) => (bytes / 1024 / 1024).toFixed(2) + ' MB';
            console.log(`[SYS-MEM] RSS: ${formatMemory(memoryUsage.rss)}, HeapTotal: ${formatMemory(memoryUsage.heapTotal)}, HeapUsed: ${formatMemory(memoryUsage.heapUsed)}`);
        }, 300000); // 5 minutes

        if (PIPELINE_MODE === 'split' && SHOULD_START_PROCESSOR) {
            try {
                const QueuedDataProcessor = require('./services/queued_data_processor');
                const queuedProcessor = new QueuedDataProcessor();
                queuedProcessor.start();
            } catch (e) {
                console.error('[SYSTEM] queued processor init error:', e);
            }
        }

        // 6. Start Network Listener for modular parsers (UDP/TCP)
        if (SHOULD_START_COLLECTOR) {
            try {
                const networkListener = require('./services/network_listener');
                networkListener.initialize();
            } catch (e) {
                console.error('[SYSTEM] networkListener init error:', e);
            }
        }

        // 6b. Start Activity Listener (SNMP Trap + Syslog)
        if (SHOULD_START_WEB) {
            try {
                const activityListener = require('./services/activity_listener');
                activityListener.start().catch((e: any) => console.error('[Activity] start error:', e.message));
            } catch (e) {
                console.error('[SYSTEM] activity listener init error:', e);
            }
        }

        if (SHOULD_START_WEB) {
            try {
                const CommandConsumer = require('./services/command_consumer');
                const commandConsumer = new CommandConsumer({
                    equipmentService,
                    templateService,
                    state,
                    serviceRole: SERVICE_ROLE,
                    pipelineMode: PIPELINE_MODE
                });
                await commandConsumer.start();
            } catch (e) {
                console.error('[SYSTEM] commandConsumer init error:', e);
            }
        }

        console.log('[SYSTEM] Core services initialized (30s polling & 4min watchdog active)');
    } catch (err) {
        console.error('[SYSTEM] Critical error during service initialization:', err);
    } finally {
        isInitializing = false;
    }
}

try {
    startServices();
} catch (e) {
    console.error('[SYSTEM] Failed to invoke startServices:', e);
}
