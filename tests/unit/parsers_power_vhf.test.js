import { describe, test, expect } from 'bun:test';

const Pm5560 = require('../../src/parsers/pm5560_modbus');
const DirisA20 = require('../../src/parsers/diris_a20');
const OteDtr100 = require('../../src/parsers/ote_dtr100');
const smartlink = require('../../src/parsers/smartlink_modbus');
const VhfT6tv = require('../../src/parsers/vhf_t6tv');
const VhfT6tvSnmp = require('../../src/parsers/vhf_t6tv_snmp');
const marc = require('../../src/parsers/vhf_marc_rse');
const marcInternal = marc._internal;

describe('PM5560 Modbus parser', () => {
    function frame(tid, value) {
        const b = Buffer.alloc(13);
        b.writeUInt16BE(tid, 0);
        b.writeUInt16BE(0, 2);
        b.writeUInt16BE(7, 4);
        b[6] = 1; // unit
        b[7] = 0x03;
        b[8] = 0x04;
        b.writeFloatBE(value, 9);
        return b;
    }

    test('parse beberapa frame float, hitung PF & rata-rata tegangan', () => {
        const parser = new Pm5560({});
        const data = Buffer.concat([
            frame(4, 230), frame(5, 231), frame(6, 229),
            frame(7, 10.5), frame(8, 11), frame(9, 12),
            frame(10, 100), frame(11, 75), frame(13, 0.5),
            frame(14, 50), frame(15, 12345)
        ]);
        const first = parser.parse(data.subarray(0, 7));
        expect(first.success).toBe(false);
        const res = parser.parse(data.subarray(7));
        expect(res.success).toBe(true);
        expect(res.status).toBe('Normal');
        expect(res.data.VL1N).toBe(230);
        expect(res.data.VLN_avg).toBe(230);
        expect(res.data.IL1).toBe(10.5);
        expect(res.data.KW).toBe(100);
        expect(res.data.KVAR).toBe(75);
        expect(res.data.PF_Raw).toBe(0.5);
        expect(res.data.PF).toBeCloseTo(0.8, 3);
        expect(res.data.HZ).toBe(50);
        expect(res.data.KWH).toBe(12345);
        expect(res.data._mode).toBe('ACTIVE');

        const reqs = parser.getPollRequests();
        expect(reqs.length).toBe(24);
        const req = Pm5560.buildPollRequests(2).find(r => r.key === 'VL12');
        expect(req.bytes.length).toBe(12);
        expect(req.bytes[6]).toBe(2);
        expect(req.bytes[7]).toBe(3);
        expect(req.bytes.readUInt16BE(8)).toBe(3019);
        expect(req.bytes.readUInt16BE(10)).toBe(2);
        expect(Pm5560.POLL_INTERVAL).toBe(60000);
    });

    test('sanity bound menolak nilai tidak wajar dan menunggu data', () => {
        const parser = new Pm5560({});
        const res = parser.parse(frame(14, 999)); // Hz di luar 45..65
        expect(res.success).toBe(false);
        expect(res.status).toBe('Waiting');
        parser.reset();
        expect(parser.getMode()).toBe('ACTIVE');
    });
});

describe('Diris A20 parser', () => {
    function crc16Modbus(buffer) {
        let crc = 0xFFFF;
        for (let i = 0; i < buffer.length; i++) {
            crc ^= buffer[i];
            for (let j = 0; j < 8; j++) {
                crc = (crc & 1) ? ((crc >> 1) ^ 0xA001) : (crc >> 1);
            }
        }
        return Buffer.from([crc & 0xFF, (crc >> 8) & 0xFF]);
    }

    function buildFrame() {
        const payload = Buffer.alloc(64);
        const values = [40000, 40100, 39900, 23000, 23100, 22900, 5000, 10000, 10100, 10200, 0, 10000, 7500, 12500, 500, 0];
        values.forEach((v, i) => payload.writeInt32BE(v, i * 4));
        const body = Buffer.concat([Buffer.from([1, 0x03, 0x40]), payload]);
        return Buffer.concat([body, crc16Modbus(body)]);
    }

    test('decode frame int32 BE, CRC valid, PF terhitung, rata-rata tegangan', () => {
        const parser = new DirisA20({});
        const frame = buildFrame();
        expect(parser.parse(frame.subarray(0, 30)).success).toBe(false);
        const res = parser.parse(frame.subarray(30));
        expect(res.success).toBe(true);
        expect(res.status).toBe('Normal');
        expect(res.data._stale).toBe(false);
        expect(res.data.VL12).toBe(400);
        expect(res.data.VL1N).toBe(230);
        expect(res.data.VLN_avg).toBe(230);
        expect(res.data.VLL_avg).toBe(400);
        expect(res.data.HZ).toBe(50);
        expect(res.data.IL1).toBe(10);
        expect(res.data.KW).toBe(100);
        expect(res.data.KVAR).toBe(75);
        expect(res.data.PF).toBeCloseTo(0.8, 3);
        expect(res.data.PF_Meter).toBe(0.5);
        expect(res.data.Phase1_PF).toBe(0);

        const reqs = parser.getPollRequests();
        expect(reqs.length).toBe(1);
        expect(reqs[0].bytes.toString('hex').toUpperCase()).toBe('0103C5520020D90F');

        const bad = new DirisA20({});
        const corrupted = Buffer.from(frame);
        corrupted[corrupted.length - 1] ^= 0xFF;
        const badRes = bad.parse(corrupted);
        expect(badRes.success).toBe(false);
        expect(badRes.status).toBe('Waiting');
        parser.reset();
    });
});

describe('OTE DTR100 parser', () => {
    function makeFrame(id, dataBytes) {
        const payload = Buffer.alloc(10 + dataBytes.length);
        payload[6] = dataBytes.length + 3;
        payload[9] = id;
        dataBytes.copy(payload, 10);
        return Buffer.concat([Buffer.from([0x02, 0x02, payload.length]), payload, Buffer.from([0, 0])]);
    }

    test('decode supply voltage, TX power/VSWR, frequency, RSSI, unknown raw', () => {
        const parser = new OteDtr100({ name: 'VHF TX' });
        expect(parser.getPollRequests().length).toBe(26);
        expect(parser.getMode()).toBe('ACTIVE');
        expect(parser.parse(null).success).toBe(false);

        const frames = Buffer.concat([
            makeFrame(4, Buffer.from([0x00, 0x00, 0x04, 0xD4])), // 12.36 V BE
            makeFrame(7, Buffer.from([0x00, 100, 0x00, 4])),    // fwd 100W, refl 4W
            makeFrame(29, Buffer.from([0xE4, 0xCE, 0x01, 0x00])), // 118500 -> 118.5 MHz
            makeFrame(104, Buffer.from([0x30, 0x00, 0x00, 0x00])) // RSSI 48
        ]);
        expect(parser.parse(frames.subarray(0, 5)).success).toBe(false);
        const res = parser.parse(frames.subarray(5));
        expect(res.success).toBe(true);
        expect(res.data.supply_voltage_v).toBe(12.36);
        expect(res.data.forward_power_w).toBe(100);
        expect(res.data.reverse_power_w).toBe(4);
        expect(res.data.vswr).toBe(1.5);
        expect(res.data.frequency_mhz).toBe(118.5);
        expect(res.data.rssi_dbm).toBe(48);
        expect(res.data._mode).toBe('ACTIVE');

        const rx = new OteDtr100({ name: 'VHF RX' });
        const rxRes = rx.parse(Buffer.concat([
            makeFrame(7, Buffer.from([0x80, 0x00, 0x00, 0x00])), // valueLE 128 -> 17 dBm
            makeFrame(45, Buffer.from([0xCE, 0x00, 0x00, 0x00])), // squelch 206
            makeFrame(48, Buffer.from([0x64, 0x00, 0x00, 0x00])), // sensitivity 100
            makeFrame(99, Buffer.from([0xDE, 0xAD, 0xBE, 0xEF]))
        ]));
        expect(rxRes.success).toBe(true);
        expect(rxRes.data.rf_input_power_dbm).toBe(17);
        expect(rxRes.data.squelch_dbm).toBe(206);
        expect(rxRes.data.sensitivity_dbm).toBe(100);
        expect(rxRes.data.Raw_Data_ID_99).toBe('DEADBEEF');

        parser.reset();
        expect(parser.getMode()).toBe('ACTIVE');
    });
});

describe('SmartLink Acti9 Modbus', () => {
    test('parseChannelStatus bitmask', () => {
        expect(smartlink.parseChannelStatus(0x03)).toMatchObject({ isClosed: true, isConnected: true, isTripped: false, isAlarm: false, status: 'NORMAL' });
        expect(smartlink.parseChannelStatus(0x02)).toMatchObject({ isClosed: false, isConnected: true, status: 'OPEN' });
        expect(smartlink.parseChannelStatus(0x06)).toMatchObject({ isClosed: false, isConnected: true, isTripped: true, status: 'TRIP' });
        expect(smartlink.parseChannelStatus(0x0B)).toMatchObject({ isClosed: true, isConnected: true, isAlarm: true, status: 'ALARM' });
        expect(smartlink.parseChannelStatus(0x00)).toMatchObject({ isClosed: false, isConnected: false, status: 'DISCONNECTED' });
        expect(smartlink.DEFAULT_CHANNELS.length).toBe(8);
        expect(smartlink.DEFAULT_CHANNELS[0]).toEqual({ ch: 1, name: 'CH 1' });
    });
});

// ── VHF Park Air T6TV (WebSocket HTML) ───────────────────────────────────────
function t6msg(pane, html) {
    return '#+RSP+# TABLE ' + pane.padEnd(7) + ' ' + html;
}

describe('VHF T6TV WebSocket parser', () => {
    const bitStsHtml = `
        <h2>Overall Service Status</h2><table><tbody><tr><td> Full Service </td></tr></tbody></table>
        <h3>Status Messages:</h3><table><tr><td>No Messages</td></tr></table>
        <table>
            <tr><td>AC</td><td>Connected</td></tr>
            <tr><td>DC</td><td>Connected</td></tr>
            <tr><td>DC Supply (V)</td><td>24.5</td></tr>
            <tr><td>Ambient Temperature (&deg;C)</td><td>28</td></tr>
            <tr><td>Internal Temperature (&deg;C)</td><td>35</td></tr>
            <tr><td>Elapsed Time Indication</td><td>10h</td></tr>
        </table>`;
    const radioHtml = '<table><tr><td>Channel</td><td>CH 1</td></tr></table>';
    const sysInfoHtml = `<table>
        <tr><td>Model</td><td>T6TV</td></tr>
        <tr><td>Equipment</td><td>EQ-1</td></tr>
        <tr><td>Serial Number</td><td>SN-123</td></tr>
        <tr><td>Boot Installed</td><td>1.0</td></tr>
        <tr><td>Firmware Installed</td><td>2.0</td></tr>
    </table>`;
    const amvTxsHtml = `<table>
        <tr><td>RF Power</td><td>50 W</td></tr>
        <tr><td>Modulation Depth</td><td>85</td></tr>
        <tr><td>PTT</td><td>Off</td></tr>
        <tr><td>ALC</td><td>Enabled</td></tr>
        <tr><td>Audio Line In</td><td>-10 dB</td></tr>
        <tr><td>Transmit Timeout</td><td>30 s</td></tr>
        <tr><td>Tone Keying</td><td>2040 Hz</td></tr>
    </table>`;
    const amvRxsHtml = `<table>
        <tr><td>RX Frequency</td><td>118.100</td></tr>
        <tr><td>Receive Level</td><td>-70 dB</td></tr>
        <tr><td>Squelch Level</td><td>-100</td></tr>
        <tr><td>SINAD</td><td>20</td></tr>
        <tr><td>Audio Level</td><td>-10</td></tr>
        <tr><td>Squelch</td><td>Closed</td></tr>
    </table>`;
    const bitEscHtml = `<table>
        <tr><td>Forward Power</td><td>45 W</td><td>Update</td></tr>
        <tr><td>ALC</td><td><input type="radio" checked> Normal <input type="radio"> Escalated</td><td>Update</td></tr>
    </table>`;
    const snmpHtml = `<table>
        <tr><td>Name</td><td>T6-SW1</td></tr>
        <tr><td>Location</td><td>Tower</td></tr>
        <tr><td>Description</td><td>Main VHF</td></tr>
    </table>`;

    test('parse semua pane HTML, status Normal, prioritas BIT_ESC', () => {
        const parser = new VhfT6tv({});
        const res = parser.parse(Buffer.from(
            t6msg('RADIO_C', radioHtml) +
            t6msg('SYS_SET', sysInfoHtml) +
            t6msg('S_N_M_P', snmpHtml) +
            t6msg('BIT_STS', bitStsHtml) +
            t6msg('AMV_TXS', amvTxsHtml) +
            t6msg('AMV_RXS', amvRxsHtml) +
            t6msg('BIT_ESC', bitEscHtml)
        ));
        expect(res.success).toBe(true);
        expect(res.status).toBe('Normal');
        expect(res.alarms).toEqual([]);
        expect(res.data.overall_status).toBe('Full Service');
        expect(res.data.ac_power).toBe('Connected');
        expect(res.data.dc_supply_v).toBe('24.5');
        expect(res.data.ambient_temp).toBe('28');
        expect(res.data.internal_temp).toBe('35');
        expect(res.data.elapsed_time).toBe('10h');
        expect(res.data.channel).toBe('CH 1');
        expect(res.data.model).toBe('T6TV');
        expect(res.data.serial_number).toBe('SN-123');
        expect(res.data.firmware).toBe('2.0');
        expect(res.data.snmp_name).toBe('T6-SW1');
        expect(res.data.rf_power_watts).toBe('50 W');
        expect(res.data.modulation_depth).toBe('85');
        expect(res.data.ptt_state).toBe('Off');
        expect(res.data.alc_enabled).toBe('Enabled');
        expect(res.data.tone_keying_freq).toBe('2040 Hz');
        expect(res.data.rx_freq).toBe('118.100');
        expect(res.data.rx_level).toBe('-70 dB');
        expect(res.data.audio_level).toBe('-10');
        expect(res.data.squelch_level).toBe('-100');
        expect(res.data.sinad).toBe('20');
        expect(res.data.fwd_power).toBe('45 W'); // BIT_ESC prioritas
        expect(res.data._amv_txs_rows.length).toBe(7);
        expect(res.data._bit_esc_rows.length).toBe(2);
    });

    test('status Reduced -> Warning, abnormal -> Alarm, merge state, invalid message', () => {
        const reduced = new VhfT6tv({});
        const htmlReduced = '<h2>Overall Service Status</h2><table><tbody><tr><td> Reduced Service </td></tr></tbody></table>';
        let res = reduced.parse(t6msg('BIT_STS', htmlReduced));
        expect(res.status).toBe('Warning');
        expect(res.alarms.length).toBe(1);

        const alarm = new VhfT6tv({});
        const htmlAlarm = '<h2>Overall Service Status</h2><table><tbody><tr><td> Off Air </td></tr></tbody></table>';
        res = alarm.parse(t6msg('BIT_STS', htmlAlarm));
        expect(res.status).toBe('Alarm');

        const merged = new VhfT6tv({});
        res = merged.parse(t6msg('RADIO_C', radioHtml) + t6msg('SYS_SET', sysInfoHtml));
        expect(res.success).toBe(true);
        expect(res.data.channel).toBe('CH 1');
        expect(res.data.model).toBe('T6TV');
        res = merged.parse(t6msg('BIT_STS', bitStsHtml));
        expect(res.data.channel).toBe('CH 1');
        expect(res.data.model).toBe('T6TV');
        expect(res.data.overall_status).toBe('Full Service');

        expect(merged.parse('bukan pesan').success).toBe(false);
        expect(merged.parse('bukan pesan').status).toBe('Waiting');
    });
});

describe('VHF T6TV SNMP collector', () => {
    test('_buildOidList dan _buildFlatResult', () => {
        const collector = new VhfT6tvSnmp({ host: '127.0.0.1' });
        const oids = collector._buildOidList();
        expect(oids.length).toBeGreaterThan(30);
        expect(oids).toContain('1.3.6.1.2.1.1.5.0');

        let res = collector._buildFlatResult({});
        expect(res.success).toBe(true);
        expect(res.status).toBe('Normal');
        expect(res.data.overall_status).toBe('Normal');
        expect(res.data.model).toBe('—');
        expect(res.data.tx_frequency_mhz).toBe('—');

        res = collector._buildFlatResult({
            '1.3.6.1.2.1.1.5.0': 'T6-SW1',
            '1.3.6.1.4.1.4969.4.4.3.1.0': 0,
            '1.3.6.1.4.1.4969.4.4.3.3.0': 118100,
            '1.3.6.1.4.1.4969.4.4.3.14.0': 1,
            '1.3.6.1.4.1.4969.4.4.3.21.0': 1,
            '1.3.6.1.4.1.4969.4.4.3.17.0': 1,
            '1.3.6.1.4.1.4969.4.4.3.19.0': 0,
            '1.3.6.1.4.1.4969.4.4.3.20.0': 0,
            '1.3.6.1.4.1.4969.4.4.3.22.0': 0,
            '1.3.6.1.4.1.4969.4.4.7.2.1.0': 50,
            '1.3.6.1.4.1.4969.4.4.7.2.2.0': 85,
            '1.3.6.1.4.1.4969.4.4.7.2.3.0': 14,
            '1.3.6.1.4.1.4969.4.4.7.2.13.0': 2040,
            '1.3.6.1.4.1.4969.4.4.5.1.1.2.1': 'PA Fault',
            '1.3.6.1.4.1.4969.4.4.5.1.1.3.1': 0
        });
        expect(res.status).toBe('Normal');
        expect(res.data.snmp_name).toBe('T6-SW1');
        expect(res.data.tx_frequency_mhz).toBe('118.100');
        expect(res.data.tx_enabled).toBe(true);
        expect(res.data.tx_active).toBe(true);
        expect(res.data.pa_status).toBe('OK');
        expect(res.data.antenna_status).toBe('OK');
        expect(res.data.vswr_alarm).toBe('Normal');
        expect(res.data.rf_power_watts).toBe('50');
        expect(res.data._bit_esc_rows).toEqual([['PA Fault', 'Normal']]);
        expect(res.data['AM VOICE PARAMETERS'].tone_keying_freq).toBe('2040');

        // bit escalated / tx fault -> Alarm
        res = collector._buildFlatResult({
            '1.3.6.1.4.1.4969.4.4.5.1.1.2.1': 'PA Fault',
            '1.3.6.1.4.1.4969.4.4.5.1.1.3.1': 1
        });
        expect(res.status).toBe('Alarm');
        expect(res.alarms).toEqual(['PA Fault']);
        res = collector._buildFlatResult({ '1.3.6.1.4.1.4969.4.4.3.1.0': 2 });
        expect(res.status).toBe('Alarm');
    });
});

describe('VHF MARC RSE internal helpers', () => {
    test('CRC16, SLIP roundtrip, PacketBuilder, FrameExtractor, decodeFrame', () => {
        expect(marcInternal.crc16(Buffer.from('123456789'))).toBe(0x31C3);
        const raw = Buffer.from([0xC0, 0xDB, 0x01, 0xDC, 0xDD]);
        const encoded = marcInternal.slipEncode(raw);
        expect(encoded.includes(0xC0)).toBe(false);
        expect(marcInternal.slipDecode(encoded)).toEqual(raw);

        const builder = new marcInternal.PacketBuilder();
        const frame1 = builder.buildT6Cmd(4, 0xEF);
        const frame2 = builder.buildT6Cmd(2, 0xED);
        expect(frame1[0]).toBe(0xC0);
        expect(frame1[frame1.length - 1]).toBe(0xC0);

        const extractor = new marcInternal.FrameExtractor();
        const frames = extractor.feed(Buffer.concat([frame1, frame2]));
        expect(frames.length).toBe(2);
        const decoded = marcInternal.decodeFrame(frames[0]);
        expect(decoded).not.toBeNull();
        expect(decoded.dest).toBe(0x005A);
        expect(decoded.src).toBe(0x1000);
        expect(decoded.payload).toEqual(Buffer.from([0x53, 4, 0xEF]));
        expect(decoded.seq).toBe(1);

        expect(marcInternal.decodeFrame(Buffer.from([0x30, 0, 0, 0, 0, 0, 0, 1]))).toBeNull();
        expect(marcInternal.decodeFrame(Buffer.from([0x31, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
        expect(marcInternal.decodeFrame(Buffer.alloc(3))).toBeNull();
    });

    test('decodeT6Reply: settings1, TX BITE, RX BITE, settings2', () => {
        const states = {
            2: { is_rx: true, status: '—', frequency_mhz: '—' },
            4: { is_rx: false, status: '—', frequency_mhz: '—' }
        };
        const payloadSettings = (port, cmd, data) => Buffer.from([0x53, port, cmd, ...data]);

        // Settings1: BCD 118.100
        expect(marcInternal.decodeT6Reply(
            payloadSettings(4, 0xEA, [0x11, 0x81, 0x00, 0, 0, 0, 0, 0]),
            states
        )).toBe(true);
        expect(states[4].frequency_mhz).toBe('118.100');
        expect(states[4].status).toBe('READY');
        expect(states[4].connected).toBe(true);

        // TX BITE: status 0x20 main, supply 24, temp 60, fwd 50, refl 2, mod 85
        expect(marcInternal.decodeT6Reply(
            payloadSettings(4, 0xEE, [0x20, 0, 0, 0, 24, 60, 50, 2, 85]),
            states
        )).toBe(true);
        expect(states[4].mode).toBe('Main');
        expect(states[4].supply_voltage).toBe('24');
        expect(states[4].pa_temp_c).toBe('60');
        expect(states[4].fwd_power_w).toBe('50');
        expect(states[4].refl_power_w).toBe('2');
        expect(states[4].modulation_pct).toBe('85');
        expect(states[4].status).toBe('READY');

        // TX BITE standby + suhu negatif
        marcInternal.decodeT6Reply(payloadSettings(4, 0xEE, [0x40, 0, 0, 0, 12, 200, 10, 1, 50]), states);
        expect(states[4].mode).toBe('Standby');
        expect(states[4].pa_temp_c).toBe('-56');

        // RX BITE
        expect(marcInternal.decodeT6Reply(
            payloadSettings(2, 0xEC, [0x40, 0, 24, 0, 0, 73]),
            states
        )).toBe(true);
        expect(states[2].mode).toBe('Main');
        expect(states[2].rx_supply_voltage).toBe('24');
        expect(states[2].sensitivity_dbm).toBe('-30');

        // Settings2: squelch signed -50 hanya untuk RX
        marcInternal.decodeT6Reply(payloadSettings(2, 0xE8, [0, 0, 0, 0, 0, 0, 0, 0, 0xCE]), states);
        expect(states[2].squelch_dbm).toBe('-50');
        marcInternal.decodeT6Reply(payloadSettings(4, 0xE8, [0, 0, 0, 0, 0, 0, 0, 0, 0xCE]), states);
        expect(states[4].squelch_dbm).toBeUndefined();

        expect(marcInternal.decodeT6Reply(Buffer.from([0x53, 99, 0xEA]), states)).toBe(false);
        expect(marcInternal.decodeT6Reply(Buffer.from([0x00, 2, 0xEA]), states)).toBe(false);
        expect(marcInternal.decodeT6Reply(Buffer.from([0x53, 2]), states)).toBe(false);
    });
});
