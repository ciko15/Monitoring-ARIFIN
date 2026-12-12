'use strict';

const { executeModbus } = require('../utils/modbus_wrapper');

/**
 * Schneider Electric Acti9 SmartLink OFSD24 Modbus TCP Parser
 * FC03 (Read Holding Registers), default Port 502, Unit ID 255
 * Register per channel: 14200 + 40 * (ch - 1)
 *
 * Bitmask regs[0]:
 *   Bit 0 (0x01): Contact status   — 1=CLOSED, 0=OPEN
 *   Bit 1 (0x02): Device connected — 1=Connected, 0=Not connected
 *   Bit 2 (0x04): Trip / SD        — 1=TRIP, 0=Normal
 *   Bit 3 (0x08): Alarm            — 1=ALARM, 0=Normal
 */

const BASE_REG = 14200;
const STEP = 40;

const DEFAULT_CHANNELS = [
    { ch: 1, name: 'CH 1' },
    { ch: 2, name: 'CH 2' },
    { ch: 3, name: 'CH 3' },
    { ch: 4, name: 'CH 4' },
    { ch: 5, name: 'CH 5' },
    { ch: 6, name: 'CH 6' },
    { ch: 7, name: 'CH 7' },
    { ch: 8, name: 'CH 8' }
];

function parseChannelStatus(regVal) {
    const isClosed = (regVal & 0x01) !== 0;
    const isConnected = (regVal & 0x02) !== 0;
    const isTripped = (regVal & 0x04) !== 0;
    const isAlarm = (regVal & 0x08) !== 0;

    let status = 'NORMAL';
    if (!isConnected) status = 'DISCONNECTED';
    else if (isTripped) status = 'TRIP';
    else if (!isClosed) status = 'OPEN';
    else if (isAlarm) status = 'ALARM';

    return { isClosed, isConnected, isTripped, isAlarm, status };
}

function makeParamKey(chObj) {
    const chNum = chObj.ch;
    const customName = String(chObj.name || '').trim();
    if (!customName || /^ch\s*\d+$/i.test(customName)) {
        return `ch${chNum}_status`;
    }
    const slug = customName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return `ch${chNum}_${slug || 'status'}`;
}

async function pollSmartLink(host, port = 502, slaveId = 255, options = {}) {
    const timeoutMs = parseInt(options.timeoutMs, 10) || 4000;
    const warnOnOpen = options.warnOnOpen === true;
    const channels = Array.isArray(options.channels) && options.channels.length > 0
        ? options.channels
        : DEFAULT_CHANNELS;

    try {
        const result = await executeModbus(
            { host, port, type: 'tcp', slaveId, timeout: timeoutMs },
            async (client) => {
                const channelData = [];

                for (const chObj of channels) {
                    const chNum = parseInt(chObj.ch, 10);
                    if (!Number.isFinite(chNum) || chNum < 1) continue;
                    const chName = chObj.name || `CH ${chNum}`;
                    const baseAddr = BASE_REG + (chNum - 1) * STEP;

                    try {
                        const res = await client.readHoldingRegisters(baseAddr, 10);
                        const statusReg = (res && Array.isArray(res.data) && res.data.length > 0) ? res.data[0] : 0;
                        const parsed = parseChannelStatus(statusReg);
                        channelData.push({
                            ch: chNum,
                            name: chName,
                            key: makeParamKey({ ch: chNum, name: chName }),
                            ...parsed,
                            rawReg: `0x${statusReg.toString(16).padStart(4, '0').toUpperCase()}`
                        });
                    } catch (chErr) {
                        channelData.push({
                            ch: chNum,
                            name: chName,
                            key: makeParamKey({ ch: chNum, name: chName }),
                            isClosed: false,
                            isConnected: false,
                            isTripped: false,
                            isAlarm: false,
                            status: 'NO_RESPONSE',
                            rawReg: null
                        });
                    }
                }

                const totalChannels = channelData.length;
                const noRespCount = channelData.filter(c => c.status === 'NO_RESPONSE').length;

                if (totalChannels === 0 || noRespCount === totalChannels) {
                    throw new Error('All SmartLink channels returned NO_RESPONSE');
                }

                const tripCount = channelData.filter(c => c.isTripped).length;
                const alarmCount = channelData.filter(c => c.isAlarm).length;
                const openCount = channelData.filter(c => c.isConnected && !c.isClosed && !c.isTripped).length;
                const closedCount = channelData.filter(c => c.isClosed && !c.isTripped).length;
                const disconnectedCount = channelData.filter(c => c.status === 'DISCONNECTED').length;

                const alarms = [];
                const warnings = [];
                const triggeredParams = [];

                const data = {
                    connectivity: 'Connected',
                    overall_status: tripCount > 0 ? 'TRIP' : alarmCount > 0 ? 'ALARM' : 'NORMAL',
                    total_channels: totalChannels,
                    closed_count: closedCount,
                    open_count: openCount,
                    trip_count: tripCount,
                    alarm_count: alarmCount,
                    disconnected_count: disconnectedCount
                };

                for (const c of channelData) {
                    data[c.key] = c.status;
                    if (c.isTripped) {
                        alarms.push(`${c.name}: TRIP`);
                        triggeredParams.push(c.key);
                    } else if (c.isAlarm) {
                        alarms.push(`${c.name}: ALARM`);
                        triggeredParams.push(c.key);
                    } else if (warnOnOpen && c.status === 'OPEN') {
                        warnings.push(`${c.name}: OPEN`);
                        triggeredParams.push(c.key);
                    }
                }

                const status = (alarms.length > 0 || warnings.length > 0) ? 'Warning' : 'Normal';

                return {
                    success: true,
                    status,
                    data,
                    alarms,
                    warnings,
                    triggeredParams,
                    timestamp: new Date().toISOString()
                };
            }
        );

        return result;
    } catch (err) {
        return {
            success: false,
            status: 'Disconnect',
            data: {
                connectivity: 'Disconnected',
                error: err.message
            },
            alarms: [],
            warnings: [],
            triggeredParams: [],
            timestamp: new Date().toISOString()
        };
    }
}

module.exports = {
    pollSmartLink,
    parseChannelStatus,
    DEFAULT_CHANNELS
};
