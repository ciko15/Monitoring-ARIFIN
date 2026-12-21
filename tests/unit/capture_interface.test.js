import { describe, test, expect } from 'bun:test';

const cap = require('../../src/network/capture-interface');

function buildEthernetIpv4Tcp(payload, { vlan = false, ipVersion = 4, proto = 6 } = {}) {
    const eth = Buffer.alloc(14);
    eth.writeUInt16BE(0x0800, 12);
    if (vlan) {
        const v = Buffer.alloc(6);
        v.writeUInt16BE(0x8100, 0); // TPID
        v.writeUInt16BE(0x0000, 2); // TCI
        v.writeUInt16BE(0x0800, 4); // inner etherType
        return Buffer.concat([eth.subarray(0, 12), v, buildIpv4Tcp(payload, { proto })]);
    }
    return Buffer.concat([eth, buildIpv4Tcp(payload, { proto })]);
}

function buildIpv4Tcp(payload, { proto = 6 } = {}) {
    const ip = Buffer.alloc(20);
    ip[0] = 0x45;
    ip.writeUInt16BE(20 + 20 + payload.length, 2);
    ip[9] = proto;
    const tcp = Buffer.alloc(20);
    tcp[12] = 0x50; // data offset 5 (20 bytes)
    return Buffer.concat([ip, tcp, payload]);
}

function buildIpv6Tcp(payload) {
    const eth = Buffer.alloc(14);
    eth.writeUInt16BE(0x86dd, 12);
    const ip6 = Buffer.alloc(40);
    ip6[0] = 0x60;
    ip6.writeUInt16BE(20 + payload.length, 4);
    ip6[6] = 6;
    const tcp = Buffer.alloc(20);
    tcp[12] = 0x50;
    return Buffer.concat([eth, ip6, tcp, payload]);
}

describe('capture_interface', () => {
    test('extractTcpPayload Ethernet IPv4, VLAN, IPv6, non-TCP, ACK kosong', () => {
        const payload = Buffer.from('hello-frame');
        expect(cap.extractTcpPayload(buildEthernetIpv4Tcp(payload)).toString()).toBe('hello-frame');
        expect(cap.extractTcpPayload(buildEthernetIpv4Tcp(payload, { vlan: true })).toString()).toBe('hello-frame');
        expect(cap.extractTcpPayload(buildIpv6Tcp(payload)).toString()).toBe('hello-frame');
        expect(cap.extractTcpPayload(buildEthernetIpv4Tcp(payload, { proto: 17 }))).toBeNull();
        expect(cap.extractTcpPayload(buildEthernetIpv4Tcp(Buffer.alloc(0)))).toBeNull();
        expect(cap.extractTcpPayload(Buffer.alloc(10))).toBeNull();
        expect(cap.extractTcpPayload('not a buffer')).toBeNull();
    });

    test('TcpdumpHexStream merakit hex per paket dan menahan baris terpotong', () => {
        const stream = new cap.TcpdumpHexStream();
        const hex = '00112233445566778899aabbccddeeff00112233';
        const part1 = `10:00:00.000 IP 1 > 2\n\t0x0000:  ${hex.slice(0, 20)}\n\t0x0014: ${hex.slice(20, 40)}\n10:00:01.000 IP 3 > 4\n`;
        const packets1 = stream.push(part1);
        expect(packets1.length).toBe(1);
        expect(packets1[0].toString('hex')).toBe(hex);

        // chunk terpotong di tengah baris
        stream.push(`\t0x0000: ${hex.slice(0, 10)}`);
        const packets2 = stream.push(`${hex.slice(10)}\n10:00:02.000 IP 5 > 6\n`);
        expect(packets2.length).toBe(1);
        expect(packets2[0].toString('hex')).toBe(hex);
        expect(stream.push('')).toEqual([]);
        expect(stream.push('no hex yet\n')).toEqual([]);
    });

    test('listSystemInterfaces mengembalikan struktur IPv4 dan helper IP lokal', () => {
        const ifaces = cap.listSystemInterfaces();
        expect(Array.isArray(ifaces)).toBe(true);
        for (const i of ifaces) {
            expect(typeof i.name).toBe('string');
            expect(typeof i.address).toBe('string');
            expect(typeof i.netmask).toBe('string');
        }
        expect(cap.findInterfaceForIp('not-an-ip')).toBeNull();
        expect(cap.findInterfaceForIp('')).toBeNull();
    });
});
