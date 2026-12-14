const fs = require('fs');
const path = require('path');

// This utility pushes configuration payloads to all branch nodes when changes are made at the central node.
class SyncManager {
    constructor(db) {
        this.db = db;
    }

    /**
     * Pushes a specific configuration update to all registered branches.
     * @param {string} configType The type of config (e.g., 'equipment', 'parsers', 'limitations')
     * @param {any} payload The full JSON payload to overwrite at the branch
     * @returns {Promise<Array<{name, ip, success, status?, error?}>>} Hasil per cabang
     */
    async pushConfigToBranches(configType, payload) {
        const results = [];

        try {
            // Check if this node is configured to push (only Central should push)
            if (process.env.IS_CENTRAL !== 'true' && process.env.IS_PUSAT !== 'true') {
                return results;
            }

            const airports = await this.db.getAllAirports();
            if (!airports || airports.length === 0) return results;

            console.log(`[SyncManager] Pushing ${configType} config to branches...`);

            for (const airport of airports) {
                // Skip if no IP is defined
                if (!airport.ipBranch || airport.ipBranch === '127.0.0.1' || airport.ipBranch === 'localhost') {
                    continue;
                }

                const targetUrl = `http://${airport.ipBranch}:3100/api/sync/config`;
                try {
                    const response = await fetch(targetUrl, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Sync-Token': 'ARIFIN-SYNC-2026' // simple shared secret
                        },
                        body: JSON.stringify({
                            configType,
                            payload
                        }),
                    });

                    if (response.ok) {
                        console.log(`[SyncManager] Successfully pushed ${configType} to ${airport.name}.`);
                        results.push({ name: airport.name, ip: airport.ipBranch, success: true, status: response.status });
                    } else {
                        console.error(`[SyncManager] Failed to push to ${airport.name}: HTTP ${response.status}`);
                        results.push({ name: airport.name, ip: airport.ipBranch, success: false, status: response.status });
                    }
                } catch (err) {
                    console.error(`[SyncManager] Error pushing to ${airport.name} (${airport.ipBranch}):`, err.message);
                    results.push({ name: airport.name, ip: airport.ipBranch, success: false, error: err.message });
                }
            }
        } catch (err) {
            console.error('[SyncManager] Global error in pushConfigToBranches:', err);
            results.push({ name: 'ALL', success: false, error: err.message });
        }

        return results;
    }
}

module.exports = { SyncManager };
