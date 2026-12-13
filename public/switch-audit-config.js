/**
 * switch-audit-config.js
 * UI konfigurasi OID Switch Audit (tanpa koding).
 *
 * Endpoint:
 *   GET    /api/switch-audit/config
 *   PUT    /api/switch-audit/config
 *   DELETE /api/switch-audit/config
 *   POST   /api/switch-audit/test-oid
 */
(function () {
    'use strict';

    const INPUT_STYLE = 'width:100%;min-width:90px;padding:6px;border-radius:4px;border:1px solid var(--border-color);background:var(--bg-primary);color:var(--text-primary);font-size:0.82rem;';

    let loaded = false;
    let loading = false;

    function headers() {
        return typeof window.getAuthHeaders === 'function' ? window.getAuthHeaders() : {};
    }

    function toast(message, type) {
        if (typeof window.showToast === 'function') window.showToast(message, type || 'info');
        else console.log(`[SwitchAuditOID] ${message}`);
    }

    function esc(value) {
        return String(value === null || value === undefined ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escAttr(value) {
        return esc(value).replace(/`/g, '&#96;');
    }

    function rowHtml(entry) {
        const e = entry || {};
        const type = e.type === 'gauge' || e.type === 'string' ? e.type : 'counter';
        return `
            <tr>
                <td style="text-align:center;"><input type="checkbox" data-field="enabled" ${e.enabled === false ? '' : 'checked'}></td>
                <td><input data-field="key" value="${escAttr(e.key || '')}" placeholder="key_unik" style="${INPUT_STYLE}"></td>
                <td><input data-field="label" value="${escAttr(e.label || '')}" placeholder="Label" style="${INPUT_STYLE}"></td>
                <td><input data-field="oid" value="${escAttr(e.oid || '')}" placeholder="1.3.6.1..." style="${INPUT_STYLE}font-family:monospace;"></td>
                <td>
                    <select data-field="type" style="${INPUT_STYLE}">
                        <option value="counter" ${type === 'counter' ? 'selected' : ''}>counter</option>
                        <option value="gauge" ${type === 'gauge' ? 'selected' : ''}>gauge</option>
                        <option value="string" ${type === 'string' ? 'selected' : ''}>string</option>
                    </select>
                </td>
                <td><input data-field="unit" value="${escAttr(e.unit || '')}" placeholder="pkt" style="${INPUT_STYLE}"></td>
                <td><input type="number" data-field="warning" value="${e.warning === null || e.warning === undefined ? '' : escAttr(e.warning)}" placeholder="-" style="${INPUT_STYLE}"></td>
                <td><input type="number" data-field="critical" value="${e.critical === null || e.critical === undefined ? '' : escAttr(e.critical)}" placeholder="-" style="${INPUT_STYLE}"></td>
                <td style="text-align:center;">
                    <button type="button" class="btn btn-danger btn-sm" onclick="this.closest('tr').remove()" title="Hapus OID">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            </tr>
        `;
    }

    function renderRows(tbodyId, entries) {
        const tbody = document.getElementById(tbodyId);
        if (!tbody) return;
        const list = Array.isArray(entries) ? entries : [];
        tbody.innerHTML = list.length > 0
            ? list.map(rowHtml).join('')
            : '<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:18px;">Belum ada OID. Klik “Tambah”.</td></tr>';
    }

    function readRows(tbodyId) {
        const tbody = document.getElementById(tbodyId);
        if (!tbody) return [];
        return Array.from(tbody.querySelectorAll('tr'))
            .map(tr => {
                const get = field => tr.querySelector(`[data-field="${field}"]`);
                const keyEl = get('key');
                const oidEl = get('oid');
                if (!keyEl || !oidEl) return null;

                const warnEl = get('warning');
                const critEl = get('critical');
                const enabledEl = get('enabled');

                return {
                    enabled: enabledEl ? enabledEl.checked : true,
                    key: keyEl.value.trim(),
                    label: get('label') ? get('label').value.trim() : '',
                    oid: oidEl.value.trim(),
                    type: get('type') ? get('type').value : 'counter',
                    unit: get('unit') ? get('unit').value.trim() : '',
                    warning: warnEl && warnEl.value !== '' ? Number(warnEl.value) : null,
                    critical: critEl && critEl.value !== '' ? Number(critEl.value) : null
                };
            })
            .filter(entry => entry && (entry.key || entry.oid));
    }

    function renderAll(config) {
        renderRows('switchAuditInterfaceOidRows', config.interfaceOids || []);
        renderRows('switchAuditCustomOidRows', config.customOids || []);
    }

    async function loadConfig(force) {
        if (loading) return;
        if (loaded && !force) return;
        loading = true;
        try {
            const res = await fetch('/api/switch-audit/config', { headers: headers() });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
            renderAll(json.effective || {});
            loaded = true;
        } catch (err) {
            toast(`Gagal memuat konfigurasi OID: ${err.message}`, 'error');
        } finally {
            loading = false;
        }
    }

    async function loadSources() {
        const select = document.getElementById('switchAuditTestSource');
        if (!select) return;
        try {
            const res = await fetch('/api/config/authentications', { headers: headers() });
            const data = await res.json();
            const sources = (Array.isArray(data) ? data : [])
                .filter(src => src.parsing_id === 'snmp_network_basic');

            select.innerHTML = sources.length > 0
                ? sources.map(src => `<option value="${escAttr(src.id)}">${esc(src.name)} (${esc(src.ip_address)})</option>`).join('')
                : '<option value="">(Tidak ada data source SNMP Network)</option>';
        } catch (err) {
            select.innerHTML = '<option value="">(Gagal memuat data source)</option>';
        }
    }

    window.addSwitchAuditOidRow = function (target) {
        const tbodyId = target === 'custom' ? 'switchAuditCustomOidRows' : 'switchAuditInterfaceOidRows';
        const tbody = document.getElementById(tbodyId);
        if (!tbody) return;

        if (!tbody.querySelector('[data-field="key"]')) tbody.innerHTML = '';
        tbody.insertAdjacentHTML('beforeend', rowHtml({ enabled: true, type: target === 'custom' ? 'gauge' : 'counter' }));
    };

    window.saveSwitchAuditOidConfig = async function () {
        const interfaceOids = readRows('switchAuditInterfaceOidRows');
        const customOids = readRows('switchAuditCustomOidRows');

        if (interfaceOids.length === 0 && customOids.length === 0) {
            toast('Minimal satu OID harus diisi.', 'error');
            return;
        }

        try {
            const res = await fetch('/api/switch-audit/config', {
                method: 'PUT',
                headers: { ...headers(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ interfaceOids, customOids })
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
            renderAll(json.data || {});
            toast('Konfigurasi OID Switch Audit disimpan.', 'success');
        } catch (err) {
            toast(`Gagal menyimpan: ${err.message}`, 'error');
        }
    };

    window.resetSwitchAuditOidConfig = async function () {
        if (!confirm('Kembalikan konfigurasi OID ke default? Perubahan lokal akan dihapus.')) return;
        try {
            const res = await fetch('/api/switch-audit/config', { method: 'DELETE', headers: headers() });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
            renderAll(json.data || {});
            toast('Konfigurasi OID dikembalikan ke default.', 'success');
        } catch (err) {
            toast(`Gagal reset: ${err.message}`, 'error');
        }
    };

    window.testSwitchAuditOid = async function () {
        const sourceEl = document.getElementById('switchAuditTestSource');
        const oidEl = document.getElementById('switchAuditTestOid');
        const resultEl = document.getElementById('switchAuditTestResult');
        if (!sourceEl || !oidEl || !resultEl) return;

        const sourceId = sourceEl.value;
        const oid = oidEl.value.trim();
        if (!sourceId) { toast('Pilih data source terlebih dahulu.', 'error'); return; }
        if (!oid) { toast('Isi OID yang ingin diuji.', 'error'); return; }

        resultEl.textContent = 'Menguji OID...';
        try {
            const res = await fetch('/api/switch-audit/test-oid', {
                method: 'POST',
                headers: { ...headers(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ source_id: sourceId, oid })
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);

            resultEl.textContent = json.values.length > 0
                ? `Ditemukan ${json.count} nilai:\n\n` + json.values
                    .map(v => `${v.oid} = ${v.value} (${v.type})`)
                    .join('\n')
                : 'Tidak ada nilai yang dikembalikan untuk OID tersebut.';
        } catch (err) {
            resultEl.textContent = `Gagal: ${err.message}`;
        }
    };

    window.loadSwitchAuditOidConfig = function () {
        loadConfig(true);
        loadSources();
    };

    document.addEventListener('DOMContentLoaded', function () {
        const navItem = document.querySelector('#configureSection .config-nav-item[data-config="switch-audit-oid"]');
        if (navItem) {
            navItem.addEventListener('click', () => {
                loadConfig(false);
                loadSources();
            });
        }
    });
})();
