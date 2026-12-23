// API Base URL
const API_URL = '/api';

// State
let authToken = localStorage.getItem('authToken') || null;
let currentUser = null;
try {
  const storedUser = localStorage.getItem('currentUser');
  if (storedUser) currentUser = JSON.parse(storedUser);
} catch (e) {
  console.warn('Failed to parse currentUser from cache');
}
let equipmentData = [];
let airportsData = [];
let supCategoriesData = [];
let authenticationsData = [];
let configLimitationCache = [];
let configAuthenticationCache = [];
// Map Picker state
let pickerMap = null;
let pickerMarker = null;
window.activeMapPicker = null;
window.equipmentMarkersLayer = null;
window.mapViewportInitialized = false;

const pollState = {
  stats: false,
  equipment: false,
  airports: false,
  markers: false
};

function getCurrentSection() {
  return localStorage.getItem('currentSection') || 'dashboard';
}

function isSectionVisible(sectionId) {
  const section = document.getElementById(`${sectionId}Section`);
  return !!section && !section.classList.contains('hidden');
}

function isPageActive() {
  return document.visibilityState !== 'hidden';
}

// Global configuration helper
const pluralMap = {
  'limitation': 'limitations',
  'authentication': 'authentications',
  'parsing': 'parsings',
  'sup-category': 'sup-categories',
  'category': 'categories'
};

// Helper to get auth headers
function getAuthHeaders() {
  const headers = { 'Content-Type': 'application/json' };

  // Refresh token from URL if needed (in case of dynamic navigation)
  if (!authToken) {
    const urlToken = new URLSearchParams(window.location.search).get('token');
    if (urlToken) authToken = urlToken;
  }

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  return headers;
}
window.getAuthHeaders = getAuthHeaders;


// Global Toast Notification System
function showToast(message, type = 'info') {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  let icon = 'info-circle';
  if (type === 'success') icon = 'check-circle';
  if (type === 'error') icon = 'exclamation-circle';
  if (type === 'warning') icon = 'exclamation-triangle';

  toast.innerHTML = `
    <i class="fas fa-${icon} toast-icon"></i>
    <div class="toast-message">${message}</div>
  `;

  container.appendChild(toast);

  // Remove toast after animation
  setTimeout(() => {
    if (toast.parentNode) {
      toast.remove();
      if (container.childNodes.length === 0) container.remove();
    }
  }, 4000);
}
window.showToast = showToast;
window.showNotification = showToast;


// Global Custom Confirmation Modal
function showConfirm(title, message, options = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-modal-overlay';

    const icon = options.type === 'warning' ? 'exclamation-triangle' : 'trash-alt';
    const confirmText = options.confirmText || 'Hapus';
    const cancelText = options.cancelText || 'Batal';

    overlay.innerHTML = `
      <div class="confirm-modal-container">
        <div class="confirm-modal-icon">
          <i class="fas fa-${icon}"></i>
        </div>
        <div class="confirm-modal-title">${title}</div>
        <div class="confirm-modal-message">${message}</div>
        <div class="confirm-modal-footer">
          <button class="confirm-modal-btn confirm-modal-btn-cancel">${cancelText}</button>
          <button class="confirm-modal-btn confirm-modal-btn-confirm">${confirmText}</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const cleanup = (result) => {
      overlay.style.opacity = '0';
      overlay.querySelector('.confirm-modal-container').style.transform = 'scale(0.9)';
      setTimeout(() => {
        overlay.remove();
        resolve(result);
      }, 200);
    };

    overlay.querySelector('.confirm-modal-btn-confirm').onclick = () => cleanup(true);
    overlay.querySelector('.confirm-modal-btn-cancel').onclick = () => cleanup(false);
    overlay.onclick = (e) => { if (e.target === overlay) cleanup(false); };
  });
}
window.showConfirm = showConfirm;


// Theme init
function initTheme() {
  localStorage.setItem('theme', 'dark');
  document.documentElement.setAttribute('data-theme', 'dark');
  const themeToggle = document.getElementById('themeToggle');
  if (themeToggle) {
    themeToggle.style.display = 'none'; // Hide if still in HTML
  }
}

// Map init with Bandara Sentani as default (approx 250NM view)
function initMap() {
  const mapContainer = document.getElementById('mapContainer');
  if (!mapContainer) return;
  mapContainer.style.height = '450px';

  const sentaniCoords = [-2.5768, 140.5163];

  // Define Base Layers
  const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 22,
    detectRetina: true,
    attribution: '© OpenStreetMap contributors'
  });

  const sentinelSatellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 22,
    maxNativeZoom: 19,
    detectRetina: true,
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
  });

  const googleSatellite = L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
    maxZoom: 22,
    maxNativeZoom: 20,
    detectRetina: true,
    attribution: 'Map data &copy; Google'
  });

  const darkMap = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    subdomains: 'abcd',
    detectRetina: true,
    maxZoom: 22
  });

  window.map = L.map('mapContainer', {
    center: sentaniCoords,
    zoom: 7,
    maxZoom: 22,
    zoomControl: false,
    layers: [googleSatellite] // Default Layer: Google Satellite for better res
  });

  const baseMaps = {
    "Street View": osm,
    "Satellite View": sentinelSatellite,
    "High-Res Satellite": googleSatellite,
    "Dark Mode Map": darkMap
  };

  L.control.layers(baseMaps, null, { position: 'bottomright' }).addTo(window.map);
  L.control.zoom({ position: 'bottomleft' }).addTo(window.map);

  window.map.on('click', function (e) {
    const { lat, lng } = e.latlng;
    console.log(`[MAP] Clicked at: ${lat.toFixed(6)}, ${lng.toFixed(6)}`);

    if (window.activeMapPicker) {
      const type = window.activeMapPicker;
      const latInput = document.getElementById(type === 'equipment' ? 'equipmentLat' : 'airportLat');
      const lngInput = document.getElementById(type === 'equipment' ? 'equipmentLng' : 'airportLng');

      if (latInput && lngInput) {
        latInput.value = lat.toFixed(6);
        lngInput.value = lng.toFixed(6);
      }

      // Restore modal transparency and interaction
      const modalId = type === 'equipment' ? 'equipmentModal' : 'airportModal';
      const modal = document.getElementById(modalId);
      if (modal) {
        modal.style.background = 'rgba(0, 0, 0, 0.7)'; // Restore backdrop
        modal.style.pointerEvents = 'auto'; // Restore interaction
        const container = modal.querySelector('.modal-container');
        if (container) {
          container.style.opacity = '1';
          container.style.border = 'none';
        }
      }

      window.activeMapPicker = null;
      console.log(`[MAP] Location populated for ${type}`);
    } else {
      // Default (original logic)
      const latInput = document.getElementById('equipmentLat');
      const lngInput = document.getElementById('equipmentLng');
      if (latInput && lngInput && !document.getElementById('equipmentModal').classList.contains('hidden')) {
        latInput.value = lat.toFixed(6);
        lngInput.value = lng.toFixed(6);
      }
    }

    if (window.pickMarker) {
      window.pickMarker.setLatLng(e.latlng);
    } else {
      window.pickMarker = L.marker(e.latlng, { draggable: true }).addTo(window.map)
        .bindPopup("Lokasi Terpilih").openPopup();
    }
  });

  loadEquipmentMarkers();
}

function generateUniqueCode(length = 8) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function getAirportPrefix(airportId = null) {
  let code = 'wajj';
  if (typeof airportsData !== 'undefined' && airportsData.length > 0) {
    let airport = airportId ? airportsData.find(a => String(a.id) === String(airportId)) : airportsData[0];
    if (!airport) airport = airportsData[0];
    if (airport && airport.code) {
      code = airport.code.toLowerCase();
    } else if (airport && airport.siteId) {
      code = airport.siteId.toLowerCase();
    }
  }
  return code + '_';
}

// Global "Pick Location" logic
window.getCurrentLocation = function (type) {
  if (navigator.geolocation) {
    showToast('Mengambil lokasi saat ini...', 'info');
    navigator.geolocation.getCurrentPosition(
      function (position) {
        let prefix = 'equipment';
        if (type === 'airport') prefix = 'airport';
        if (type === 'dataSource') prefix = 'dataSource';

        const latInput = document.getElementById(prefix + (type === 'dataSource' ? 'Latitude' : 'Lat'));
        const lngInput = document.getElementById(prefix + (type === 'dataSource' ? 'Longitude' : 'Lng'));

        if (latInput && lngInput) {
          latInput.value = position.coords.latitude.toFixed(6);
          lngInput.value = position.coords.longitude.toFixed(6);
          showToast('Lokasi berhasil didapatkan!', 'success');
        }
      },
      function (error) {
        console.error('Error fetching location:', error);
        let errorMessage = 'Gagal mendapatkan lokasi.';
        if (error.code === error.PERMISSION_DENIED) {
          errorMessage = 'Izin akses lokasi ditolak oleh pengguna.';
        }
        showToast(errorMessage, 'error');
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0
      }
    );
  } else {
    showToast('Geolocation tidak didukung di browser ini.', 'error');
  }
};

window.enableMapPick = function (type) {
  window.activeMapPicker = type;
  const modal = document.getElementById('mapPickerModal');
  if (!modal) return;

  modal.classList.remove('hidden');

  // Base coords (Sentani)
  let currentLat = -2.5768;
  let currentLng = 140.5163;

  // Try to get current values from the form to center map
  let prefix = 'equipment';
  if (type === 'airport') prefix = 'airport';
  if (type === 'dataSource') prefix = 'dataSource';

  const valLat = document.getElementById(prefix + (type === 'dataSource' ? 'Latitude' : 'Lat'))?.value;
  const valLng = document.getElementById(prefix + (type === 'dataSource' ? 'Longitude' : 'Lng'))?.value;

  if (valLat && !isNaN(parseFloat(valLat))) {
    currentLat = parseFloat(valLat);
  } else if (type === 'equipment') {
    // If equipment location is empty, fallback to the selected airport's location
    const selectedAirportId = document.getElementById('equipmentAirport')?.value;
    if (selectedAirportId) {
      const apt = (window.airportsData || []).find(a => String(a.id) === String(selectedAirportId));
      if (apt && apt.lat !== undefined) {
        currentLat = apt.lat;
      }
    }
  }

  if (valLng && !isNaN(parseFloat(valLng))) {
    currentLng = parseFloat(valLng);
  } else if (type === 'equipment') {
    // If equipment location is empty, fallback to the selected airport's location
    const selectedAirportId = document.getElementById('equipmentAirport')?.value;
    if (selectedAirportId) {
      const apt = (window.airportsData || []).find(a => String(a.id) === String(selectedAirportId));
      if (apt && apt.lng !== undefined) {
        currentLng = apt.lng;
      }
    }
  }

  // Initialize Map in Picker if needed
  if (!window.pickerMap) {
    window.pickerMap = L.map('mapPickerContainer', {
      maxZoom: 22
    }).setView([currentLat, currentLng], 15);

    L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
      maxZoom: 22,
      maxNativeZoom: 20,
      detectRetina: true,
      attribution: 'Map data &copy; Google'
    }).addTo(window.pickerMap);

    window.pickerMap.on('click', function (e) {
      const { lat, lng } = e.latlng;
      if (window.pickerMarker) {
        window.pickerMarker.setLatLng(e.latlng);
      } else {
        window.pickerMarker = L.marker(e.latlng, { draggable: true }).addTo(window.pickerMap);
      }

      document.getElementById('pickedCoordsText').textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      document.getElementById('confirmLocationBtn').disabled = false;
    });
  } else {
    setTimeout(() => {
      window.pickerMap.invalidateSize();
      window.pickerMap.setView([currentLat, currentLng], 15);
      if (window.pickerMarker) {
        window.pickerMarker.setLatLng([currentLat, currentLng]);
      }
    }, 200);
  }

  // Set initial marker and status
  if (!window.pickerMarker && window.pickerMap) {
    window.pickerMarker = L.marker([currentLat, currentLng], { draggable: true }).addTo(window.pickerMap);
  } else if (window.pickerMarker) {
    window.pickerMarker.setLatLng([currentLat, currentLng]);
  }

  document.getElementById('pickedCoordsText').textContent = `${currentLat.toFixed(6)}, ${currentLng.toFixed(6)}`;
  document.getElementById('confirmLocationBtn').disabled = false;
};

// Confirm Location Logic
document.getElementById('confirmLocationBtn')?.addEventListener('click', () => {
  if (window.pickerMarker) {
    const pos = window.pickerMarker.getLatLng();
    const type = window.activeMapPicker;

    if (type === 'equipment') {
      document.getElementById('equipmentLat').value = pos.lat.toFixed(6);
      document.getElementById('equipmentLng').value = pos.lng.toFixed(6);
    } else if (type === 'airport') {
      document.getElementById('airportLat').value = pos.lat.toFixed(6);
      document.getElementById('airportLng').value = pos.lng.toFixed(6);
    } else if (type === 'dataSource') {
      document.getElementById('dataSourceLatitude').value = pos.lat.toFixed(6);
      document.getElementById('dataSourceLongitude').value = pos.lng.toFixed(6);
    }

    document.getElementById('mapPickerModal').classList.add('hidden');
  }
});

// Close Map Picker Modal
document.getElementById('closeMapPickerModal')?.addEventListener('click', () => {
  document.getElementById('mapPickerModal').classList.add('hidden');
});

// --- NEW ISSUE #10 FUNCTIONS ---
async function loadAuthentications() {
  try {
    const res = await fetch(`${API_URL}/config/authentications`, { headers: getAuthHeaders() });
    const data = await res.json();
    authenticationsData = Array.isArray(data) ? data : (data.data || []);
    window.authenticationsDataCache = authenticationsData;
    localStorage.setItem('authentications_cache', JSON.stringify(authenticationsData));
  } catch (err) {
    console.error('Error loading authentications:', err);
    const cached = localStorage.getItem('authentications_cache');
    if (cached) {
      try {
        authenticationsData = JSON.parse(cached);
        window.authenticationsDataCache = authenticationsData;
        return;
      } catch (parseErr) {
        console.warn('Failed to parse authentications cache:', parseErr);
      }
    }
    authenticationsData = [];
    window.authenticationsDataCache = [];
  }
}

async function loadAuthenticationsFromConfig() {
  try {
    const res = await fetch('/db/equipment_otentication_config.json');
    const data = await res.json();
    authenticationsData = Array.isArray(data) ? data : [];
    window.authenticationsDataCache = authenticationsData;
    localStorage.setItem('authentications_cache', JSON.stringify(authenticationsData));
  } catch (err) {
    console.error('Error loading authentications from config:', err);
    const cached = localStorage.getItem('authentications_cache');
    if (cached) {
      try {
        authenticationsData = JSON.parse(cached);
        window.authenticationsDataCache = authenticationsData;
        return;
      } catch (parseErr) {
        console.warn('Failed to parse authentications cache:', parseErr);
      }
    }
    authenticationsData = [];
    window.authenticationsDataCache = [];
  }
}

async function loadParsingConfig() {
  try {
    const res = await fetch(`${API_URL}/config/parsings`, {
      headers: getAuthHeaders()
    });

    if (!res.ok) {
      console.error(`Failed to load parsing config: ${res.status} ${res.statusText}`);
      const errorText = await res.text().catch(() => '');
      console.error('Error details:', errorText);
      return [];
    }

    const data = await res.json();
    const parsingList = Array.isArray(data) ? data : (data.data || []);
    console.log(`[Config] Loaded ${parsingList.length} parsing templates`);
    return parsingList;
  } catch (err) {
    console.error('Error loading parsing config:', err);
    return [];
  }
}


// ── MARC RSE port checkbox helpers ───────────────────────────────────────────
function getMarcPortsFromCheckboxes() {
  const ports = [];
  for (let p = 2; p <= 9; p++) {
    const cb = document.getElementById('marcPort' + p);
    if (cb && cb.checked) ports.push(p);
  }
  return ports;
}

function setMarcPortsCheckboxes(ports) {
  const arr = Array.isArray(ports) ? ports : [];
  for (let p = 2; p <= 9; p++) {
    const cb = document.getElementById('marcPort' + p);
    if (cb) cb.checked = arr.includes(p) || arr.includes(String(p));
  }
}

function clearMarcPortsCheckboxes() {
  for (let p = 2; p <= 9; p++) {
    const cb = document.getElementById('marcPort' + p);
    if (cb) cb.checked = false;
  }
}
const SNMP_PARSING_IDS = ['snmp_system', 'snmp_host_resources_01', 'snmp_network_basic', 'ups_netagent_snmp', 'vhf_t6tv_snmp'];

function isSnmpParsingId(parsingId) {
  return SNMP_PARSING_IDS.includes(String(parsingId || ''));
}

function resetSnmpFields() {
  const communityInput = document.getElementById('snmpCommunity');
  const versionSelect = document.getElementById('snmpVersion');
  const portInput = document.getElementById('snmpPort');
  const pollInput = document.getElementById('snmpPollInterval');

  if (communityInput) communityInput.value = 'public';
  if (versionSelect) versionSelect.value = '2c';
  if (portInput) portInput.value = '161';
  if (pollInput) pollInput.value = '60';
}

function escapeSelectHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Turns a native <select> into a searchable dropdown (combobox).
 * The native select is kept in the DOM so existing code that reads
 * `select.value` and listens to the `change` event keeps working.
 */
function setupSearchableSelect(selectEl) {
  if (!selectEl) return;
  const wrapper = selectEl.closest('.searchable-select');
  if (!wrapper) return;

  const trigger = wrapper.querySelector('.searchable-select-trigger');
  const labelEl = wrapper.querySelector('.searchable-select-label');
  const panel = wrapper.querySelector('.searchable-select-panel');
  const searchInput = wrapper.querySelector('.searchable-select-search input');
  const optionsBox = wrapper.querySelector('.searchable-select-options');
  if (!trigger || !labelEl || !panel || !searchInput || !optionsBox) return;

  let options = [];
  let activeIndex = -1;

  const placeholder = 'Pilih Template';

  const syncLabel = () => {
    const selected = selectEl.options[selectEl.selectedIndex];
    const hasValue = !!(selected && selected.value);
    labelEl.textContent = hasValue ? selected.textContent : placeholder;
    trigger.classList.toggle('has-value', hasValue);
  };

  const getOptions = () => Array.from(selectEl.options)
    .filter(opt => opt.value)
    .map(opt => ({
      value: opt.value,
      text: opt.textContent,
      category: opt.dataset.category || '',
      file: opt.dataset.file || ''
    }));

  const setActive = (index) => {
    const nodes = optionsBox.querySelectorAll('.searchable-select-option');
    nodes.forEach(node => node.classList.remove('active'));
    if (index < 0 || index >= nodes.length) {
      activeIndex = -1;
      return;
    }
    activeIndex = index;
    nodes[index].classList.add('active');
    nodes[index].scrollIntoView({ block: 'nearest' });
  };

  const chooseOption = (value) => {
    selectEl.value = value;
    syncLabel();
    closePanel();
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    trigger.focus();
  };

  const renderOptions = () => {
    const term = searchInput.value.toLowerCase().trim();
    options = getOptions().filter(opt => {
      if (!term) return true;
      return `${opt.text} ${opt.category} ${opt.file} ${opt.value}`
        .toLowerCase()
        .includes(term);
    });

    optionsBox.innerHTML = '';
    if (options.length === 0) {
      optionsBox.innerHTML = '<div class="searchable-select-empty">Tidak ada template yang cocok</div>';
      activeIndex = -1;
      return;
    }

    options.forEach(opt => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'searchable-select-option';
      button.setAttribute('role', 'option');
      button.dataset.value = opt.value;
      if (opt.value === selectEl.value) button.classList.add('selected');
      button.innerHTML =
        `<span class="ss-opt-main"><span class="ss-opt-name">${escapeSelectHtml(opt.text)}</span>` +
        (opt.category ? `<span class="ss-opt-cat">${escapeSelectHtml(opt.category)}</span>` : '') +
        '</span>' +
        (opt.file ? `<span class="ss-opt-file">${escapeSelectHtml(opt.file)}</span>` : '');
      button.addEventListener('click', () => chooseOption(opt.value));
      optionsBox.appendChild(button);
    });

    const selectedIndex = options.findIndex(opt => opt.value === selectEl.value);
    if (selectedIndex >= 0) setActive(selectedIndex);
  };

  const openPanel = () => {
    wrapper.classList.add('open');
    panel.classList.remove('hidden');
    trigger.setAttribute('aria-expanded', 'true');
    searchInput.value = '';
    renderOptions();
    searchInput.focus();
  };

  const closePanel = () => {
    wrapper.classList.remove('open');
    panel.classList.add('hidden');
    trigger.setAttribute('aria-expanded', 'false');
  };

  if (wrapper.dataset.searchableReady !== '1') {
    wrapper.dataset.searchableReady = '1';

    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      if (panel.classList.contains('hidden')) openPanel();
      else closePanel();
    });

    searchInput.addEventListener('input', renderOptions);

    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive(Math.min(activeIndex + 1, options.length - 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive(Math.max(activeIndex - 1, 0));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (activeIndex >= 0 && options[activeIndex]) chooseOption(options[activeIndex].value);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        closePanel();
        trigger.focus();
      }
    });

    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (panel.classList.contains('hidden')) openPanel();
      } else if (event.key === 'Escape') {
        closePanel();
      }
    });

    document.addEventListener('click', (event) => {
      if (!wrapper.contains(event.target)) closePanel();
    });

    selectEl.addEventListener('change', syncLabel);
  }

  syncLabel();
  if (!panel.classList.contains('hidden')) renderOptions();
}

window.showAddDataSourceForm = async function (equipmentId, editSource = null) {
  const parsingConfig = await loadParsingConfig();
  const modal = document.getElementById('dataSourceOverlayModal');
  const form = document.getElementById('addDataSourceForm');
  const titleEl = modal.querySelector('.modal-header h3');

  if (!modal || !form) {
    console.error('Modal or form not found for Add Data Source');
    return;
  }

  // Initialize fields
  const equipmentSelect = document.getElementById('equipmentSelect');
  const dataSourceIdInput = document.getElementById('dataSourceId');
  const templateSelect = document.getElementById('dataSourceTemplate');
  const nameInput = document.getElementById('dataSourceName');
  const supCategorySelect = document.getElementById('dataSourceSupCategory');
  const ipInput = document.getElementById('dataSourceIp');
  const portInput = document.getElementById('dataSourceUdpPort');
  const tcpPortGroup = document.getElementById('dataSourceTcpPortGroup');
  const latInput = document.getElementById('dataSourceLatitude');
  const lngInput = document.getElementById('dataSourceLongitude');
  const snmpCommunityInput = document.getElementById('snmpCommunity');
  const snmpVersionSelect = document.getElementById('snmpVersion');
  const snmpPortInput = document.getElementById('snmpPort');
  const snmpPollIntervalInput = document.getElementById('snmpPollInterval');

  // Set Modal Title
  if (titleEl) titleEl.innerHTML = editSource
    ? `<i class="fas fa-edit"></i> Edit Data Source`
    : `<i class="fas fa-database"></i> Tambah Data Source`;

  // Populate equipmentSelect
  if (equipmentSelect) {
    const sortedEquip = (equipmentData || []).sort((a, b) => a.name.localeCompare(b.name));

    // Check if equipmentId is in sortedEquip
    const equipExists = sortedEquip.find(e => String(e.id) === String(equipmentId));
    let extraOption = '';
    if (!equipExists && equipmentId) {
      const unsavedName = document.getElementById('equipmentName')?.value || 'New Equipment';
      const unsavedCode = document.getElementById('equipmentCode')?.value || equipmentId;
      extraOption = `<option value="${equipmentId}">${unsavedName} (${unsavedCode})</option>`;
    }

    equipmentSelect.innerHTML = '<option value="">Pilih Equipment</option>' + extraOption +
      sortedEquip.map(e => `<option value="${e.id}">${e.name} (${e.code || e.id})</option>`).join('');
    equipmentSelect.value = equipmentId;

    // Auto-update sup_category when equipment changes
    equipmentSelect.addEventListener('change', () => {
      const selectedId = equipmentSelect.value;
      let equip = (equipmentData || []).find(e => String(e.id) === String(selectedId));
      if (!equip && selectedId && document.getElementById('equipmentId')?.value === String(selectedId)) {
        equip = {
          id: selectedId,
          sup_category: document.getElementById('equipmentSupCategory')?.value,
        };
      }
      if (equip && equip.sup_category && supCategorySelect) {
        supCategorySelect.value = equip.sup_category;
      }
    });
  }

  let equipment = (equipmentData || []).find(e => String(e.id) === String(equipmentId));
  if (!equipment && equipmentId && document.getElementById('equipmentId')?.value === String(equipmentId)) {
    equipment = {
      id: equipmentId,
      sup_category: document.getElementById('equipmentSupCategory')?.value,
      lat: document.getElementById('equipmentLat')?.value,
      lng: document.getElementById('equipmentLng')?.value,
      name: document.getElementById('equipmentName')?.value
    };
  }

  // Populate supCategorySelect with all possible sub categories
  if (supCategorySelect) {
    const allSubs = new Set();
    supCategoriesData.forEach(cat => {
      if (cat.sub_categories) cat.sub_categories.forEach(sub => allSubs.add(sub));
    });

    // Ensure the current equipment's sup_category is also in the list
    if (equipment && equipment.sup_category) {
      allSubs.add(equipment.sup_category);
    }

    supCategorySelect.innerHTML = '<option value="">Pilih Sub Kategori</option>' +
      Array.from(allSubs).sort().map(sub => `<option value="${sub}">${sub}</option>`).join('');

    // Set initial value for new source
    if (!editSource && equipment && equipment.sup_category) {
      supCategorySelect.value = equipment.sup_category;
    }
  }

  if (editSource) {
    if (dataSourceIdInput) dataSourceIdInput.value = editSource.id;
    if (nameInput) nameInput.value = editSource.name || '';
    if (ipInput) ipInput.value = editSource.ip_address || '';
    if (supCategorySelect) supCategorySelect.value = editSource.sup_category || '';
    if (portInput) portInput.value = editSource.tcp_port || editSource.udp_port || '';
    if (latInput) latInput.value = editSource.latitude || '';
    if (lngInput) lngInput.value = editSource.longitude || '';

    if (isSnmpParsingId(editSource.parsing_id)) {
      if (snmpCommunityInput) snmpCommunityInput.value = editSource.community || 'public';
      if (snmpVersionSelect) snmpVersionSelect.value = editSource.snmp_version || '2c';
      if (snmpPortInput) snmpPortInput.value = editSource.snmp_port || '161';
      if (snmpPollIntervalInput) snmpPollIntervalInput.value = editSource.poll_interval || '60';
      if (portInput) portInput.value = '';
    } else {
      resetSnmpFields();
    }

    // Parse extra_config safely
    const extra = editSource.extra_config ? (typeof editSource.extra_config === 'string' ? (() => { try { return JSON.parse(editSource.extra_config); } catch (e) { return {}; } })() : editSource.extra_config) : {};

    // Populate ASTERIX extra fields if editing
    const astDiv = document.getElementById('asterixExtraFields');
    if ((editSource.parsing_id === 'asterix_adsb' || editSource.parsing_id === 'asterix_radar') && astDiv) {
      astDiv.style.display = 'block';
      if (document.getElementById('asterixSac')) document.getElementById('asterixSac').value = editSource.sac !== undefined ? editSource.sac : '';
      if (document.getElementById('asterixSic')) document.getElementById('asterixSic').value = editSource.sic !== undefined ? editSource.sic : '';
      const srcLat = editSource.lat !== undefined && editSource.lat !== null ? editSource.lat : (extra.lat !== undefined ? extra.lat : '');
      const srcLon = editSource.lon !== undefined && editSource.lon !== null ? editSource.lon : (editSource.lng !== undefined && editSource.lng !== null ? editSource.lng : (extra.lon !== undefined ? extra.lon : (extra.lng !== undefined ? extra.lng : '')));
      if (document.getElementById('asterixLat')) document.getElementById('asterixLat').value = srcLat;
      if (document.getElementById('asterixLon')) document.getElementById('asterixLon').value = srcLon;
      const editionGroup = document.getElementById('asterixAdsbEditionGroup');
      const editionSelect = document.getElementById('asterixCat021Edition');
      const isAdsbSource = editSource.parsing_id === 'asterix_adsb';
      if (editionGroup) editionGroup.style.display = isAdsbSource ? 'block' : 'none';
      if (editionSelect) editionSelect.value = isAdsbSource ? (editSource.cat021_edition || extra.cat021_edition || 'auto') : 'auto';
    } else if (astDiv) {
      astDiv.style.display = 'none';
      if (document.getElementById('asterixSac')) document.getElementById('asterixSac').value = '';
      if (document.getElementById('asterixSic')) document.getElementById('asterixSic').value = '';
      if (document.getElementById('asterixLat')) document.getElementById('asterixLat').value = '';
      if (document.getElementById('asterixLon')) document.getElementById('asterixLon').value = '';
      const editionGroup = document.getElementById('asterixAdsbEditionGroup');
      const editionSelect = document.getElementById('asterixCat021Edition');
      if (editionGroup) editionGroup.style.display = 'none';
      if (editionSelect) editionSelect.value = 'auto';
    }

    // Populate T6TV extra fields if editing
    const t6tvDiv = document.getElementById('t6tvExtraFields');
    if (editSource.parsing_id === 'vhf_t6tv' && t6tvDiv) {
      t6tvDiv.style.display = 'block';
      document.getElementById('t6tvWsPath').value = extra.ws_path || '/ws';
      document.getElementById('t6tvInterval').value = extra.interval || 5;
      document.getElementById('t6tvUsername').value = extra.username || 'admin';
      document.getElementById('t6tvPassword').value = extra.password || 'admin';
      if (portInput && !portInput.value) portInput.value = '80';
    } else if (t6tvDiv) {
      t6tvDiv.style.display = 'none';
    }
    // Populate MARC RSE ports jika editing
    const marcDiv = document.getElementById('marcExtraFields');
    if (editSource.parsing_id === 'vhf_marc_rse' && marcDiv) {
      marcDiv.style.display = 'block';
      const savedPorts = editSource.marc_ports || [];
      setMarcPortsCheckboxes(savedPorts);
      if (portInput && !portInput.value) portInput.value = '950';
    } else if (marcDiv) {
      marcDiv.style.display = 'none';
      clearMarcPortsCheckboxes();
    }

    // Populate PM5350 extra fields if editing
    const pm5350Div = document.getElementById('pm5350ExtraFields');
    if (editSource.parsing_id === 'pm5350_modbus' && pm5350Div) {
      pm5350Div.style.display = 'block';
      const pm5350Extra = editSource.extra_config ? (typeof editSource.extra_config === 'string' ? JSON.parse(editSource.extra_config) : editSource.extra_config) : {};
      if (document.getElementById('pm5350SlaveId')) document.getElementById('pm5350SlaveId').value = pm5350Extra.modbus_slave_id || 5;
      if (document.getElementById('pm5350PollInterval')) document.getElementById('pm5350PollInterval').value = editSource.poll_interval || 60;
      if (portInput && !portInput.value) portInput.value = '26';
    } else if (pm5350Div) {
      pm5350Div.style.display = 'none';
    }

    // Populate Temp Humidity extra fields if editing
    const tempHumDiv = document.getElementById('tempHumidityExtraFields');
    if (editSource.parsing_id === 'temp_humidity_modbus' && tempHumDiv) {
      tempHumDiv.style.display = 'block';
      const tempHumExtra = editSource.extra_config ? (typeof editSource.extra_config === 'string' ? JSON.parse(editSource.extra_config) : editSource.extra_config) : {};
      if (document.getElementById('tempHumiditySlaveId')) document.getElementById('tempHumiditySlaveId').value = tempHumExtra.modbus_slave_id || 1;
      if (portInput && !portInput.value) portInput.value = '502';
    } else if (tempHumDiv) {
      tempHumDiv.style.display = 'none';
    }

    // Populate ioLogik extra fields if editing
    const iologikDiv = document.getElementById('iologikExtraFields');
    const parserId = editSource.parsing_id || editSource.parser;
    if (parserId === 'iologik_modbus' && iologikDiv) {
      iologikDiv.style.display = 'block';
      let ioExtraStr = '';
      if (editSource.extra_config && editSource.extra_config !== 'null') {
        ioExtraStr = typeof editSource.extra_config === 'string' ? editSource.extra_config : JSON.stringify(editSource.extra_config, null, 2);
      }
      if (document.getElementById('iologikExtraConfigJson')) {
        document.getElementById('iologikExtraConfigJson').value = ioExtraStr;
      }
      // Render the UI builder
      if (typeof renderIologikBuilderFromJson === 'function') {
        renderIologikBuilderFromJson(ioExtraStr);
      }
    } else if (iologikDiv) {
      iologikDiv.style.display = 'none';
      if (typeof renderIologikBuilderFromJson === 'function') {
        renderIologikBuilderFromJson('');
      }
    }

    // Populate Universal API extra fields if editing
    const univApiDiv = document.getElementById('universalApiExtraFields');
    if (parserId === 'universal_api' && univApiDiv) {
      univApiDiv.style.display = 'block';
      const univExtra = editSource.extra_config ? (typeof editSource.extra_config === 'string' ? JSON.parse(editSource.extra_config) : editSource.extra_config) : {};
      if (document.getElementById('univApiUrl')) document.getElementById('univApiUrl').value = univExtra.endpoint_url || `http://{ip}:{port}/api`;
      if (document.getElementById('univApiMethod')) document.getElementById('univApiMethod').value = (univExtra.api_options && univExtra.api_options.method) ? univExtra.api_options.method : 'GET';
      if (document.getElementById('univApiInterval')) document.getElementById('univApiInterval').value = univExtra.poll_interval || 15;
      if (document.getElementById('univApiHeaders')) {
        if (univExtra.api_options && univExtra.api_options.headers) {
          const h = { ...univExtra.api_options.headers };
          delete h['Accept'];
          if (Object.keys(h).length > 0) document.getElementById('univApiHeaders').value = JSON.stringify(h);
          else document.getElementById('univApiHeaders').value = '';
        } else {
          document.getElementById('univApiHeaders').value = '';
        }
      }

      // Re-initialize Sortable groups
      window.univApiSortables = [];
      const availContainer = document.getElementById('univApiAvailableFields');
      const groupsContainer = document.getElementById('univApiGroupsContainer');
      if (availContainer) {
        availContainer.innerHTML = '';
        initUnivApiSortable(availContainer);
      }
      if (groupsContainer) {
        groupsContainer.innerHTML = ''; // Completely clear custom groups
      }

      if (univExtra.mappings && Array.isArray(univExtra.mappings)) {
        // Group mappings by group name
        const grouped = {};
        univExtra.mappings.forEach(m => {
          const g = m.group || '';
          if (!grouped[g]) grouped[g] = [];
          grouped[g].push(m);
        });

        for (const [gName, maps] of Object.entries(grouped)) {
          let dropzone = null;
          if (gName === '') {
            dropzone = availContainer;
          } else {
            const box = addUnivApiGroup(gName);
            dropzone = box.querySelector('.univ-api-group-dropzone');
          }

          if (dropzone) {
            maps.forEach(map => {
              // If it goes to availContainer, we don't show inputs initially
              const showInputs = gName !== '';
              dropzone.appendChild(createUnivApiMappingRow(map.json_path, map.name, map.divisor, showInputs));
            });
          }
        }
      }
    } else if (univApiDiv) {
      univApiDiv.style.display = 'none';
      const container = document.getElementById('univApiAvailableFields');
      if (container) container.innerHTML = '<div style="font-size:10px; color:#a0b4c4; text-align:center; padding-top:20px;">Klik "Sync Data" untuk memuat struktur JSON dari alat.</div>';
    }
  } else {
    form.reset();
    clearMarcPortsCheckboxes();
    resetSnmpFields();
    if (equipmentSelect) equipmentSelect.value = equipmentId;
    if (dataSourceIdInput) {
      const prefix = typeof getAirportPrefix === 'function' ? getAirportPrefix(equipment ? equipment.airportId || equipment.branchId : null) : 'wajj_';
      dataSourceIdInput.value = prefix + generateUniqueCode(8);
    }

    // Default Lat/Lng from Equipment
    if (equipment) {
      if (latInput) latInput.value = equipment.lat || equipment.latitude || '';
      if (lngInput) lngInput.value = equipment.lng || equipment.longitude || '';
    }
  }

  // Handle Add New Sup Category for Data Source
  const addSupBtn = document.getElementById('addNewDataSourceSupCategory');
  if (addSupBtn) {
    addSupBtn.onclick = () => {
      const newSub = prompt('Add new sub-category for data source:');
      if (newSub) {
        const opt = document.createElement('option');
        opt.value = newSub;
        opt.textContent = newSub;
        supCategorySelect.appendChild(opt);
        supCategorySelect.value = newSub;
      }
    };
  }

  // Show T6TV extra fields when vhf_t6tv template selected
  if (templateSelect) {
    templateSelect.addEventListener('change', () => {
      const extra = document.getElementById('t6tvExtraFields');
      const marcExtra = document.getElementById('marcExtraFields');
      const snmpExtra = document.getElementById('snmpExtraFields');
      const astExtra = document.getElementById('asterixExtraFields');
      const pm5350Extra = document.getElementById('pm5350ExtraFields');
      const tempHumExtra = document.getElementById('tempHumidityExtraFields');
      const iologikExtra = document.getElementById('iologikExtraFields');
      const marcPaeExtra = document.getElementById('marcPaeExtraFields');
      const univApiExtra = document.getElementById('universalApiExtraFields');
      const portField = document.getElementById('dataSourceUdpPort');
      const isSnmp = isSnmpParsingId(templateSelect.value);
      const isAsterix = templateSelect.value === 'asterix_adsb' || templateSelect.value === 'asterix_radar';
      const isPm5350 = templateSelect.value === 'pm5350_modbus';
      const isTempHum = templateSelect.value === 'temp_humidity_modbus';
      const isIologik = templateSelect.value === 'iologik_modbus';
      const isUnivApi = templateSelect.value === 'universal_api';
      if (extra) extra.style.display = templateSelect.value === 'vhf_t6tv' ? 'block' : 'none';
      if (univApiExtra) univApiExtra.style.display = isUnivApi ? 'block' : 'none';
      if (marcExtra) marcExtra.style.display = templateSelect.value === 'vhf_marc_rse' ? 'block' : 'none';
      if (marcPaeExtra) marcPaeExtra.style.display = templateSelect.value === 'marc_pae' ? 'block' : 'none';
      if (snmpExtra) snmpExtra.style.display = isSnmp ? 'block' : 'none';
      if (astExtra) astExtra.style.display = isAsterix ? 'block' : 'none';
      const astEditionGroup = document.getElementById('asterixAdsbEditionGroup');
      if (astEditionGroup) astEditionGroup.style.display = templateSelect.value === 'asterix_adsb' ? 'block' : 'none';
      if (pm5350Extra) pm5350Extra.style.display = isPm5350 ? 'block' : 'none';
      if (tempHumExtra) tempHumExtra.style.display = isTempHum ? 'block' : 'none';
      if (iologikExtra) {
        iologikExtra.style.display = isIologik ? 'block' : 'none';
        if (isIologik && typeof renderIologikBuilderFromJson === 'function') {
          const hiddenInput = document.getElementById('iologikExtraConfigJson');
          if (hiddenInput && hiddenInput.value) {
            renderIologikBuilderFromJson(hiddenInput.value);
          } else {
            renderIologikBuilderFromJson('');
          }
        }
      }
      if (tcpPortGroup) tcpPortGroup.style.display = isSnmp ? 'none' : '';
      if (portField) {
        portField.required = templateSelect.value !== 'vhf_t6tv' && !isSnmp;
        if (templateSelect.value === 'vhf_t6tv' && !portField.value) portField.value = '80';
        if (templateSelect.value === 'vhf_marc_rse' && !portField.value) portField.value = '950';
        if (templateSelect.value === 'marc_pae' && !portField.value) portField.value = '950';
        if (templateSelect.value === 'diris_a20' && !portField.value) portField.value = '502';
        if (templateSelect.value === 'smartlink_modbus' && !portField.value) portField.value = '502';
        if (isIologik && !portField.value) portField.value = '502';
        if (isTempHum && !portField.value) portField.value = '502';
        if (isSnmp) {
          portField.value = '';
          portField.placeholder = 'Tidak diperlukan untuk SNMP';
        } else if (portField.placeholder === 'Tidak diperlukan untuk SNMP') {
          portField.placeholder = 'Masukkan Port';
        }
      }
      if (isSnmp) {
        if (snmpCommunityInput && !snmpCommunityInput.value) snmpCommunityInput.value = 'public';
        if (snmpVersionSelect && !snmpVersionSelect.value) snmpVersionSelect.value = '2c';
        if (snmpPortInput && !snmpPortInput.value) snmpPortInput.value = '161';
        if (snmpPollIntervalInput && !snmpPollIntervalInput.value) snmpPollIntervalInput.value = '60';
      }
      if (templateSelect.value !== 'vhf_marc_rse') clearMarcPortsCheckboxes();

      // Load existing marc_pae config if editing
      if (templateSelect.value === 'marc_pae' && editSource && typeof editSource.extra_config === 'string') {
        try {
          const cfg = JSON.parse(editSource.extra_config);
          if (cfg && cfg.rse_configs) {
            renderMarcPaeCheckboxes(cfg.rse_configs, true);
          }
        } catch (e) { }
      } else if (templateSelect.value !== 'marc_pae') {
        const resDiv = document.getElementById('marcPaeDiscoveryResults');
        if (resDiv) resDiv.innerHTML = '';
      }
    });
  }

  if (templateSelect) {
    // Robust template population
    const options = parsingConfig.map(p => {
      const isSelected = editSource && String(editSource.parsing_id) === String(p.id);
      const category = p.category || '';
      const fileName = p.files ? String(p.files).split('/').pop() : '';
      return `<option value="${escapeSelectHtml(p.id)}" data-category="${escapeSelectHtml(category)}" data-file="${escapeSelectHtml(fileName)}" ${isSelected ? 'selected' : ''}>${escapeSelectHtml(p.name || p.id)}</option>`;
    });

    templateSelect.innerHTML = '<option value="">Pilih Template</option>' + options.join('');

    // WAJIB set value secara eksplisit agar event change membaca value yang benar
    if (editSource && editSource.parsing_id) {
      templateSelect.value = editSource.parsing_id;
    }

    // Ubah select native menjadi dropdown yang bisa dicari
    setupSearchableSelect(templateSelect);

    console.log(`[UI] Populated ${options.length} options into template selector`);
    // Ensure initial UI state follows current template selection (important for edit mode)
    templateSelect.dispatchEvent(new Event('change'));
  }

  // Show modal
  modal.classList.remove('hidden');

  // Event listener for cancel
  const cancelButton = document.getElementById('cancelAddDataSource');
  const closeButton = document.getElementById('closeDataSourceOverlayModal');

  const closeModal = () => {
    modal.classList.add('hidden');
    form.reset();
  };

  if (cancelButton) cancelButton.onclick = closeModal;
  if (closeButton) closeButton.onclick = closeModal;

  // Form submission
  form.onsubmit = async (event) => {
    event.preventDefault();

    const isSnmpTemplate = isSnmpParsingId(templateSelect.value);
    const normalizedPort = isSnmpTemplate ? null : (portInput.value ? portInput.value : null);

    const payload = {
      name: nameInput.value,
      ip_address: ipInput.value,
      equipt_id: equipmentSelect ? equipmentSelect.value : equipmentId,
      sup_category: supCategorySelect ? supCategorySelect.value : null,
      parsing_id: templateSelect.value,
      tcp_port: normalizedPort,
      latitude: latInput.value,
      longitude: lngInput.value,
      extra_config: templateSelect.value === 'vhf_t6tv' ? JSON.stringify({
        ws_path: document.getElementById('t6tvWsPath') ? document.getElementById('t6tvWsPath').value : '/ws',
        interval: document.getElementById('t6tvInterval') ? parseInt(document.getElementById('t6tvInterval').value) || 5 : 5,
        username: document.getElementById('t6tvUsername') ? document.getElementById('t6tvUsername').value : 'admin',
        password: document.getElementById('t6tvPassword') ? document.getElementById('t6tvPassword').value : 'admin',
      }) : templateSelect.value === 'universal_api' ? JSON.stringify({
        endpoint_url: document.getElementById('univApiUrl') ? document.getElementById('univApiUrl').value : '',
        poll_interval: document.getElementById('univApiInterval') ? parseInt(document.getElementById('univApiInterval').value) || 15 : 15,
        api_options: {
          method: document.getElementById('univApiMethod') ? document.getElementById('univApiMethod').value : 'GET',
          headers: (function () {
            try {
              const h = document.getElementById('univApiHeaders');
              return h && h.value ? { 'Accept': 'application/json', ...JSON.parse(h.value) } : { 'Accept': 'application/json' };
            } catch (e) { return { 'Accept': 'application/json' }; }
          })()
        },
        mappings: typeof getUniversalApiConfigs === 'function' ? getUniversalApiConfigs() : []
      }) : templateSelect.value === 'pm5350_modbus' ? JSON.stringify({
        modbus_slave_id: document.getElementById('pm5350SlaveId') ? parseInt(document.getElementById('pm5350SlaveId').value) || 5 : 5,
      }) : templateSelect.value === 'temp_humidity_modbus' ? JSON.stringify({
        modbus_slave_id: document.getElementById('tempHumiditySlaveId') ? parseInt(document.getElementById('tempHumiditySlaveId').value) || 1 : 1,
      }) : templateSelect.value === 'marc_pae' ? JSON.stringify({
        rse_configs: getMarcPaeConfigsFromCheckboxes(),
      }) : templateSelect.value === 'iologik_modbus' ? (
        document.getElementById('iologikExtraConfigJson') && document.getElementById('iologikExtraConfigJson').value.trim() !== ''
          ? document.getElementById('iologikExtraConfigJson').value.trim()
          : null
      ) : null,
      // PM5350: simpan poll_interval
      ...(templateSelect.value === 'pm5350_modbus' ? {
        poll_interval: document.getElementById('pm5350PollInterval') ? parseInt(document.getElementById('pm5350PollInterval').value) || 60 : 60
      } : {}),
      // MARC RSE: simpan marc_ports langsung di root object (bukan extra_config)
      ...(templateSelect.value === 'vhf_marc_rse' ? { marc_ports: getMarcPortsFromCheckboxes() } : {}),
      ...(templateSelect.value === 'vhf_marc_rse' ? { poll_interval: 30 } : {}),

      // ASTERIX SAC, SIC & Coordinates
      ...((templateSelect.value === 'asterix_adsb' || templateSelect.value === 'asterix_radar') ? {
        udp_port: normalizedPort,
        sac: document.getElementById('asterixSac') && document.getElementById('asterixSac').value ? parseInt(document.getElementById('asterixSac').value, 10) : 0,
        sic: document.getElementById('asterixSic') && document.getElementById('asterixSic').value ? parseInt(document.getElementById('asterixSic').value, 10) : 0,
        lat: document.getElementById('asterixLat') && document.getElementById('asterixLat').value !== '' ? parseFloat(document.getElementById('asterixLat').value) : null,
        lon: document.getElementById('asterixLon') && document.getElementById('asterixLon').value !== '' ? parseFloat(document.getElementById('asterixLon').value) : null,
        ...((templateSelect.value === 'asterix_adsb') ? {
          cat021_edition: document.getElementById('asterixCat021Edition') ? document.getElementById('asterixCat021Edition').value : 'auto'
        } : {}),
        protocol: 'udp'
      } : {}),

      // SNMP: simpan parameter komunikasi dari form.
      ...(isSnmpTemplate ? {
        protocol: 'snmp',
        community: snmpCommunityInput && snmpCommunityInput.value ? snmpCommunityInput.value.trim() : 'public',
        snmp_version: snmpVersionSelect && snmpVersionSelect.value ? snmpVersionSelect.value : '2c',
        snmp_port: snmpPortInput && snmpPortInput.value ? parseInt(snmpPortInput.value, 10) || 161 : 161,
        poll_interval: snmpPollIntervalInput && snmpPollIntervalInput.value ? parseInt(snmpPollIntervalInput.value, 10) || 60 : 60
      } : {})
    };

    try {
      const method = editSource ? 'PUT' : 'POST';
      const url = editSource
        ? `${API_URL}/config/authentications/${editSource.id}`
        : `${API_URL}/config/authentications`;

      const res = await fetch(url, {
        method: method,
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        showToast(`Data source berhasil ${editSource ? 'diperbarui' : 'ditambahkan'}!`, 'success');

        // Refresh global authentications list
        await loadAuthentications();

        // Refresh the table in the equipment form
        window.refreshDataSourceTable(equipmentId);

        closeModal();
      } else {
        const err = await res.json();
        showToast(`Gagal ${editSource ? 'memperbarui' : 'menambahkan'} data source: ` + (err.message || 'Server error'), 'error');
      }
    } catch (err) {
      console.error('Error saving data source:', err);
      showToast('Terjadi kesalahan saat menyimpan data source!', 'error');
    }
  };
};

window.refreshDataSourceTable = function (equipmentId) {
  const tbody = document.getElementById('dataSourceTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const mySources = authenticationsData.filter(auth => auth.equipt_id == equipmentId);
  mySources.forEach(source => window.addDataSourceRow(source.id));
};

window.addDataSourceRow = function (sourceId) {
  const tbody = document.getElementById('dataSourceTableBody');
  if (!tbody) return;

  const source = authenticationsData.find(auth => auth.id == sourceId);
  if (!source) return;

  const row = document.createElement('tr');
  row.style.borderBottom = '1px solid var(--border-color)';

  row.innerHTML = `
    <td style="padding: 10px 5px;">${source.name}</td>
    <td style="padding: 10px 5px;"><span class="badge" style="background: var(--bg-secondary); color: var(--accent-color); border: 1px solid var(--border-color); font-size: 10px; padding: 2px 6px;">${source.sup_category || '-'}</span></td>
    <td style="padding: 10px 5px;">${source.ip_address}</td>
    <td style="padding: 10px 5px; text-align: center; white-space: nowrap;">
      <button type="button" class="btn-edit edit-source-btn" style="margin-right: 5px;" title="Edit Source">
        <i class="fas fa-edit"></i>
      </button>
      <button type="button" class="btn-delete remove-source-btn" title="Remove Source">
        <i class="fas fa-trash"></i>
      </button>
    </td>
  `;

  // Action Buttons Logic
  row.querySelector('.edit-source-btn').addEventListener('click', () => {
    const equipmentId = document.getElementById('equipmentId').value;
    window.showAddDataSourceForm(equipmentId, source);
  });

  row.querySelector('.remove-source-btn').addEventListener('click', () => {
    const equipmentId = document.getElementById('equipmentId').value;
    window.deleteDataSource(sourceId, equipmentId);
  });

  tbody.appendChild(row);
};

window.deleteDataSource = async function (sourceId, equipmentId) {
  const confirmed = await showConfirm(
    'Hapus Data Source?',
    'Apakah Anda yakin ingin menghapus data source ini?',
    { type: 'danger', confirmText: 'Ya, Hapus' }
  );
  if (!confirmed) return;

  try {
    const res = await fetch(`${API_URL}/config/authentications/${sourceId}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (res.ok) {
      // Refresh global data
      authenticationsData = authenticationsData.filter(a => a.id != sourceId);
      showToast('Data source berhasil dihapus', 'success');
      // Refresh table
      window.refreshDataSourceTable(equipmentId);
    } else {
      showToast('Gagal menghapus data source dari server.', 'error');
    }
  } catch (err) {
    console.error('Error deleting data source:', err);
    showToast('Terjadi kesalahan saat menghapus data source.', 'error');
  }
};

async function loadSupCategories() {
  try {
    const res = await fetch(`${API_URL}/config/sup-categories`, {
      headers: getAuthHeaders()
    });
    const data = await res.json();
    supCategoriesData = Array.isArray(data) ? data : [];
  } catch (err) {
    console.error('Error loading sup categories:', err);
    supCategoriesData = [];
  }
  // Expose to other scripts (configure-app.js reads window.supCategoriesData)
  window.supCategoriesData = supCategoriesData;
}

window.handleCategoryChange = async function (category) {
  const select = document.getElementById('equipmentSupCategory');
  if (!select) return;

  select.innerHTML = '<option value="">Select Sub Category</option>';

  if (!supCategoriesData || supCategoriesData.length === 0) {
    await loadSupCategories();
  }

  const group = supCategoriesData.find(c => c.category === category);
  if (group && group.sub_categories) {
    group.sub_categories.forEach(sub => {
      const opt = document.createElement('option');
      opt.value = sub;
      opt.textContent = sub;
      select.appendChild(opt);
    });
  }
};

window.addNewSupCategory = async function () {
  const category = document.getElementById('equipmentCategory').value;
  if (!category) {
    showToast('Please select a main category first', 'warning');
    return;
  }

  const newSub = prompt(`Add new sub-category for ${category}:`);
  if (!newSub) return;

  const group = supCategoriesData.find(c => c.category === category) || { category, sub_categories: [] };
  if (!group.sub_categories.includes(newSub)) {
    group.sub_categories.push(newSub);
    try {
      await fetch(`${API_URL}/sup-categories/${category}`, {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({ sub_categories: group.sub_categories })
      });
      await loadSupCategories();
      handleCategoryChange(category);
      document.getElementById('equipmentSupCategory').value = newSub;
    } catch (err) { console.error('Error saving sub category:', err); }
  }
};

window.addIpComponentRow = function (data = { name: '', ip_address: '' }) {
  const container = document.getElementById('ipComponentsContainer');
  const rowId = `ip-row-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  const div = document.createElement('div');
  div.className = 'form-row ip-component-row';
  div.id = rowId;
  div.innerHTML = `
    <div class="form-group" style="flex: 2;">
      <input type="text" class="comp-name" placeholder="Name (e.g. TX 1)" value="${data.name}">
    </div>
    <div class="form-group" style="flex: 2;">
      <input type="text" class="comp-ip" placeholder="IP Address" value="${data.ip_address}">
    </div>
    <div class="form-group" style="flex: 0; align-self: flex-end; margin-bottom: 15px;">
      <button type="button" class="btn-delete" onclick="document.getElementById('${rowId}').remove()" title="Remove Component">
        <i class="fas fa-trash"></i>
      </button>
    </div>
  `;
  container.appendChild(div);
};

async function loadEquipmentMarkers() {
  if (!window.map) return;
  if (pollState.markers) return;

  pollState.markers = true;
  if (!window.equipmentMarkersLayer) {
    window.equipmentMarkersLayer = L.layerGroup().addTo(window.map);
  }

  try {
    const res = await fetch(`${API_URL}/equipment?isActive=true&includeData=true`, {
      headers: getAuthHeaders()
    });
    if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);

    const result = await res.json();
    const equipment = result.data || result;

    const currentDataHash = JSON.stringify(equipment);
    if (window._lastMapEquipmentHash === currentDataHash) {
      // Data hasn't changed, skip redrawing markers
      return;
    }
    window._lastMapEquipmentHash = currentDataHash;

    console.log(`[MAP] Received ${Array.isArray(equipment) ? equipment.length : 0} equipment items for map`);
    window.equipmentMarkersLayer.clearLayers();

    // Create bounds to auto-fit
    const bounds = L.latLngBounds();
    let hasCoords = false;

    if (Array.isArray(equipment)) {
      equipment.forEach(item => {
        let lat = parseFloat(item.lat);
        let lng = parseFloat(item.lng);

        if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) {
          const airport = (window.airportsData || []).find(a => String(a.id) === String(item.airportId || item.branch_id));
          if (airport && airport.lat && airport.lng) {
            lat = parseFloat(airport.lat) + (Math.random() - 0.5) * 0.0015;
            lng = parseFloat(airport.lng) + (Math.random() - 0.5) * 0.0015;
          }
        }

        if (!isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
          hasCoords = true;
          bounds.extend([lat, lng]);

          const colors = { Normal: '#10b981', Warning: '#f59e0b', Alert: '#ef4444', Offline: '#ef4444', Disconnect: '#6b7280' };
          const color = colors[item.status] || '#3b82f6';

          const markerHtml = `<div style="background-color: ${color}; width: 14px; height: 14px; border-radius: 50%; border: 2.5px solid white; box-shadow: 0 0 8px rgba(0,0,0,0.4); cursor: pointer;"></div>`;
          const icon = L.divIcon({ html: markerHtml, className: 'custom-equipment-icon', iconSize: [14, 14], iconAnchor: [7, 7] });

          const marker = L.marker([lat, lng], { icon }).addTo(window.equipmentMarkersLayer);
          marker.bindPopup(`
            <div class="map-popup" style="padding: 5px;">
              <strong style="display: block; margin-bottom: 5px; color: var(--text-main); font-size: 0.9rem;">${item.name}</strong>
              <div style="display: flex; align-items: center; gap: 8px;">
                <span style="display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: ${color};"></span>
                <span style="font-weight: 600; font-size: 0.85rem;">${item.status}</span>
              </div>
              <div style="margin-top: 5px; font-size: 0.75rem; color: var(--text-muted);">${item.category}</div>
            </div>
          `);

          // Show popup on hover
          marker.on('mouseover', function () { this.openPopup(); });
          marker.on('mouseout', function () { this.closePopup(); });
        }
      });

      // Auto-fit only once so background sync does not reset the user's current map view.
      if (hasCoords && !window.mapViewportInitialized) {
        window.map.fitBounds(bounds, { padding: [60, 60], maxZoom: 18 });
        window.mapViewportInitialized = true;
      }
    }
  } catch (err) {
    console.error('[MAP] Error loading equipment markers:', err);
  } finally {
    pollState.markers = false;
  }
}

// Stats loading
async function loadStats() {
  if (pollState.stats) return;
  pollState.stats = true;
  try {
    const res = await fetch(`${API_URL}/equipment/stats`);
    const stats = await res.json();

    const statsHash = JSON.stringify(stats);
    if (window._lastStatsHash === statsHash) {
      return;
    }
    window._lastStatsHash = statsHash;

    document.getElementById('totalEquipment').textContent = stats.total || 0;
    if (document.getElementById('normalEquipment')) document.getElementById('normalEquipment').textContent = stats.normal || 0;
    if (document.getElementById('warningEquipment')) document.getElementById('warningEquipment').textContent = stats.warning || 0;
    if (document.getElementById('alertEquipment')) document.getElementById('alertEquipment').textContent = (stats.offline || 0) + (stats.alert || 0);
    if (document.getElementById('disconnectEquipment')) document.getElementById('disconnectEquipment').textContent = stats.disconnect || 0;

    if (stats.byCategory) {
      const c = stats.byCategory;
      if (document.getElementById('commCount')) document.getElementById('commCount').textContent = c.Communication || 0;
      if (document.getElementById('navCount')) document.getElementById('navCount').textContent = c.Navigation || 0;
      if (document.getElementById('survCount')) document.getElementById('survCount').textContent = c.Surveillance || 0;
      if (document.getElementById('dataCount')) document.getElementById('dataCount').textContent = c['Data Processing'] || 0;
      if (document.getElementById('supportCount')) document.getElementById('supportCount').textContent = c.Support || 0;
    }
  } catch (err) { console.error('Stats error:', err); }
  finally { pollState.stats = false; }
}

// Equipment CRUD
async function loadEquipment() {
  if (pollState.equipment) return;
  pollState.equipment = true;

  // Optimistic load from local storage
  if (!equipmentData || equipmentData.length === 0) {
    try {
      const cached = localStorage.getItem('equipment_app_cache');
      if (cached) {
        equipmentData = JSON.parse(cached);
        window.equipmentData = equipmentData;
        applyEquipmentFilters();
      }
    } catch (e) {
      console.warn('Failed to parse equipment cache', e);
    }
  }

  try {
    const res = await fetch(`${API_URL}/equipment?isActive=all`, { headers: getAuthHeaders() });
    const result = await res.json();
    equipmentData = result.data || result;
    window.equipmentData = equipmentData;
    localStorage.setItem('equipment_app_cache', JSON.stringify(equipmentData));
    applyEquipmentFilters();
    updateLogEquipmentFilterOptions();
  } catch (err) { console.error('Equipment load error:', err); }
  finally { pollState.equipment = false; }
}

function normalizeEquipmentSearchValue(value) {
  return String(value || '').trim().toLowerCase();
}

function getFilteredEquipmentData() {
  const searchInput = document.getElementById('searchEquipment');
  const categorySelect = document.getElementById('filterCategory');
  const airportSelect = document.getElementById('airportFilter');

  const searchTerm = normalizeEquipmentSearchValue(searchInput?.value);
  const selectedCategory = normalizeEquipmentSearchValue(categorySelect?.value);
  const selectedAirport = String(airportSelect?.value || '');

  return (Array.isArray(equipmentData) ? equipmentData : []).filter(item => {
    const airportIdStr = String(item.airportId || item.branch_id);
    const airport = (window.airportsData || []).find(a => String(a.id) === airportIdStr);
    const airportName = airport ? airport.name : '';
    const searchableText = [
      item.name,
      item.category,
      item.sup_category,
      item.merk,
      item.type,
      airportName,
      item.description
    ]
      .map(normalizeEquipmentSearchValue)
      .join(' ');

    const matchesSearch = !searchTerm || searchableText.includes(searchTerm);
    const matchesCategory = !selectedCategory || normalizeEquipmentSearchValue(item.category) === selectedCategory;
    const matchesAirport = !selectedAirport || airportIdStr === selectedAirport;

    return matchesSearch && matchesCategory && matchesAirport;
  });
}

function applyEquipmentFilters() {
  renderEquipmentTable(getFilteredEquipmentData());
}

function renderEquipmentTable(data) {
  const tbody = document.getElementById('equipmentTableBody');
  if (!tbody) return;

  let newHtml = '';
  if (data.length === 0) {
    const hasActiveFilters = Boolean(
      normalizeEquipmentSearchValue(document.getElementById('searchEquipment')?.value) ||
      normalizeEquipmentSearchValue(document.getElementById('filterCategory')?.value)
    );
    newHtml = `<tr><td colspan="8" class="empty-state">${hasActiveFilters ? 'No equipment match the current search/filter' : 'No equipment available'}</td></tr>`;
  } else {
    newHtml = data.map(item => {
      const airport = (window.airportsData || []).find(a => String(a.id) === String(item.airportId || item.branch_id));
      const airportName = airport ? airport.name : '-';

      return `
        <tr>
          <td style="text-align: center;">
            <input type="checkbox" class="equipment-select-checkbox" data-id="${item.id}" data-name="${encodeURIComponent(item.name)}" style="cursor: pointer; transform: scale(1.2);">
          </td>
          <td style="text-align: center;">
            <span class="status-badge ${item.isActive !== false ? 'Active' : 'Inactive'}">
              ${item.isActive !== false ? 'Active' : 'Inactive'}
            </span>
          </td>
          <td style="text-align: center;">${item.name}</td>
          <td style="text-align: center;">${item.category} (${item.sup_category || '-'})</td>
          <td style="text-align: center;">${airportName}</td>
          <td style="text-align: center;">${item.merk || '-'} / ${item.type || '-'}</td>
          <td style="text-align: center;">${item.lat}, ${item.lng}</td>
          <td style="text-align: center; white-space: nowrap;">
            <button class="btn-view" title="View Details" onclick="viewEquipmentDetail('${item.id}')">
              <i class="fas fa-eye"></i>
            </button>
            <button class="btn-edit" title="Edit" onclick="editEquipment('${item.id}')">
              <i class="fas fa-edit"></i>
            </button>
            <button class="btn-delete" title="Delete" onclick="deleteEquipment('${item.id}')">
              <i class="fas fa-trash"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (window._lastEquipmentTableHtml !== newHtml) {
    tbody.innerHTML = newHtml;
    window._lastEquipmentTableHtml = newHtml;
  }

  // Bind Select All checkbox listener
  const selectAllCb = document.getElementById('selectAllEquipmentCheckbox');
  if (selectAllCb) {
    selectAllCb.checked = false;
    selectAllCb.onchange = () => {
      const rowCheckboxes = document.querySelectorAll('.equipment-select-checkbox');
      rowCheckboxes.forEach(cb => { cb.checked = selectAllCb.checked; });
    };
  }
}

// Handler untuk Tombol Sync Selected to Pusat via Message Broker Solace (EMS)
async function handleSyncEquipmentToPusat() {
  const selectedCbs = Array.from(document.querySelectorAll('.equipment-select-checkbox:checked'));
  if (selectedCbs.length === 0) {
    showToast('Silakan checklist minimal satu alat yang ingin disinkronkan ke Pusat.', 'warning');
    return;
  }

  const selectedIds = selectedCbs.map(cb => cb.getAttribute('data-id'));
  const selectedNames = selectedCbs.map(cb => decodeURIComponent(cb.getAttribute('data-name') || 'Alat')).join(', ');

  const confirmed = confirm(`Kirim konfigurasi untuk ${selectedIds.length} alat terpilih (${selectedNames}) ke Message Broker Pusat?`);
  if (!confirmed) return;

  const syncBtn = document.getElementById('syncEquipmentToPusatBtn');
  const originalHtml = syncBtn ? syncBtn.innerHTML : '';
  if (syncBtn) {
    syncBtn.disabled = true;
    syncBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Syncing...';
  }

  try {
    const response = await fetch('/api/equipment/sync-to-pusat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('token') || ''}`
      },
      body: JSON.stringify({ equipmentIds: selectedIds })
    });

    const result = await response.json();
    if (response.ok && result.success) {
      showToast(result.message || 'Konfigurasi berhasil dipush ke Message Broker Pusat!', 'success');
      // Uncheck all
      const selectAllCb = document.getElementById('selectAllEquipmentCheckbox');
      if (selectAllCb) selectAllCb.checked = false;
      document.querySelectorAll('.equipment-select-checkbox').forEach(cb => { cb.checked = false; });
    } else {
      showToast(`Gagal sync ke pusat: ${result.message || 'Unknown error'}`, 'error');
    }
  } catch (error) {
    showToast(`Error saat sync ke pusat: ${error.message}`, 'error');
  } finally {
    if (syncBtn) {
      syncBtn.disabled = false;
      syncBtn.innerHTML = originalHtml;
    }
  }
}

// Bind button on DOMContentLoaded
document.addEventListener('DOMContentLoaded', () => {
  const syncBtn = document.getElementById('syncEquipmentToPusatBtn');
  if (syncBtn) {
    syncBtn.addEventListener('click', handleSyncEquipmentToPusat);
  }
});

async function handleEquipmentSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('equipmentId').value;
  const latVal = document.getElementById('equipmentLat').value.replace(',', '.');
  const lngVal = document.getElementById('equipmentLng').value.replace(',', '.');

  const data = {
    id: id,
    name: document.getElementById('equipmentName').value,
    category: document.getElementById('equipmentCategory').value,
    sup_category: document.getElementById('equipmentSupCategory').value,
    merk: document.getElementById('equipmentMerk').value,
    type: document.getElementById('equipmentType').value,
    status: 'Normal',  // fix: hapus duplikat key status (sebelumnya ada 'Active' dan 'Normal')
    airportId: document.getElementById('equipmentAirport').value,
    lat: latVal ? parseFloat(latVal) : null,
    lng: lngVal ? parseFloat(lngVal) : null,
    description: document.getElementById('equipmentDescription').value,
    isActive: document.getElementById('equipmentActive').checked,
  };

  try {
    const isEdit = equipmentData.some(e => String(e.id) === String(id));
    const method = isEdit ? 'PUT' : 'POST';
    const url = isEdit ? `${API_URL}/equipment/${id}` : `${API_URL}/equipment`;
    const res = await fetch(url, {
      method,
      headers: getAuthHeaders(),
      body: JSON.stringify(data)
    });

    if (res.ok) {
      document.getElementById('equipmentModal').classList.add('hidden');
      loadEquipment();
      loadStats();
      loadEquipmentMarkers();
      showToast(`Equipment berhasil ${isEdit ? 'diperbarui' : 'ditambahkan'}`, 'success');
    } else {
      // Tampilkan pesan error spesifik dari server
      let errMsg = `Gagal menyimpan (HTTP ${res.status})`;
      try {
        const errBody = await res.json();
        if (errBody.message) errMsg = errBody.message;
      } catch (_) { }

      if (res.status === 401) {
        errMsg = 'Sesi habis, silakan login ulang';
      } else if (res.status === 403) {
        errMsg = 'Akun Anda tidak memiliki izin untuk menyimpan equipment';
      } else if (res.status === 404) {
        errMsg = 'Equipment tidak ditemukan';
      }

      console.error('Equipment save error:', res.status, errMsg);
      showToast(errMsg, 'error');
    }
  } catch (err) {
    console.error('Form submit error:', err);
    showToast('Koneksi ke server gagal, coba lagi', 'error');
  }
}

window.editEquipment = async function (id) {
  const item = equipmentData.find(e => e.id == id);
  if (!item) return;

  const getElement = (id) => {
    const element = document.getElementById(id);
    if (!element) {
      console.warn(`Element with ID '${id}' not found.`);
    }
    return element;
  };

  const equipmentForm = getElement('equipmentForm');
  if (equipmentForm) equipmentForm.reset();

  const equipmentId = getElement('equipmentId');
  if (equipmentId) equipmentId.value = item.id;

  const equipmentName = getElement('equipmentName');
  if (equipmentName) equipmentName.value = item.name;

  const equipmentCode = getElement('equipmentCode');
  if (equipmentCode) {
    equipmentCode.value = item.id || '';
    equipmentCode.readOnly = true;
  }

  const equipmentCategory = getElement('equipmentCategory');
  if (equipmentCategory) {
    equipmentCategory.value = item.category;
    await handleCategoryChange(item.category);
  }

  const equipmentSupCategory = getElement('equipmentSupCategory');
  if (equipmentSupCategory) equipmentSupCategory.value = item.sup_category || '';

  const equipmentMerk = getElement('equipmentMerk');
  if (equipmentMerk) equipmentMerk.value = item.merk || '';

  const equipmentType = getElement('equipmentType');
  if (equipmentType) equipmentType.value = item.type || '';

  const equipmentAirport = getElement('equipmentAirport');
  if (equipmentAirport) {
    equipmentAirport.value = item.airportId || item.branch_id || '';
  }
  // Status Ops is removed as requested

  const equipmentLat = getElement('equipmentLat');
  if (equipmentLat) equipmentLat.value = item.lat || '';

  const equipmentLng = getElement('equipmentLng');
  if (equipmentLng) equipmentLng.value = item.lng || '';

  const equipmentDescription = getElement('equipmentDescription');
  if (equipmentDescription) equipmentDescription.value = item.description || '';

  const equipmentActive = getElement('equipmentActive');
  if (equipmentActive) equipmentActive.checked = item.isActive !== false;

  // Clear and populate Data Sources Table
  const tbody = document.getElementById('dataSourceTableBody');
  if (tbody) {
    tbody.innerHTML = '';

    // Ensure authentications are loaded
    if (!authenticationsData || authenticationsData.length === 0) await loadAuthentications();

    // Filter authentications for this equipment (robust comparison)
    const mySources = (authenticationsData || []).filter(auth => String(auth.equipt_id) === String(item.id));

    if (mySources.length > 0) {
      mySources.forEach(source => window.addDataSourceRow(source.id));
    }
  }

  document.getElementById('modalFormTitle').textContent = 'Edit Equipment';
  document.getElementById('equipmentModal').classList.remove('hidden');
}

window.viewEquipmentDetail = async function (id) {
  const item = equipmentData.find(e => e.id == id);
  if (!item) return;

  const content = document.getElementById('equipmentDetailContent');
  content.innerHTML = '<div class="loading-spinner">Loading details...</div>';
  document.getElementById('equipmentDetailModal').classList.remove('hidden');

  if (window.activeDetailInterval) {
    clearInterval(window.activeDetailInterval);
    window.activeDetailInterval = null;
  }

  const loadAndRender = async () => {
    try {
      // 1. Fetch latest Data Sources (Authentications)
      if (typeof loadAuthentications === 'function' && (!authenticationsData || authenticationsData.length === 0)) {
        await loadAuthentications();
      }

      // 2. Fetch Parsing Configs
      let parsings = [];
      if (typeof loadParsingConfig === 'function') {
        parsings = await loadParsingConfig();
      }

      // Filter sources for this equipment (using loose equality for string/number id)
      const mySources = (authenticationsData || []).filter(auth => String(auth.equipt_id) === String(item.id));

      // 3. Fetch live lastData (dengan includeData=true) — diperlukan untuk render per-radio MARC
      let itemWithData = item;
      try {
        const dataRes = await fetch(`${API_URL}/equipment?includeData=true&limit=1000`, { headers: getAuthHeaders() });
        if (dataRes.ok) {
          const dataResult = await dataRes.json();
          const dataList = dataResult.data || dataResult;
          const found = Array.isArray(dataList) ? dataList.find(e => String(e.id) === String(item.id)) : null;
          if (found) itemWithData = found;
        }
      } catch (e) { /* gunakan item tanpa lastData jika fetch gagal */ }

      const generalInfoHtml = `
      <div class="detail-card">
        <h4><i class="fas fa-info-circle"></i> General Information</h4>
        <p><strong>Name:</strong> ${item.name}</p>
        <p><strong>Category:</strong> ${item.category} / ${item.sup_category || '-'}</p>
        <p><strong>Brand/Type:</strong> ${item.merk || '-'} / ${item.type || '-'}</p>
        <p><strong>Status:</strong> <span class="status-badge ${item.status}">${item.status}</span></p>
        <p><strong>Coordinate:</strong> ${item.lat}, ${item.lng}</p>
        <p><strong>Description:</strong> ${item.description || '-'}</p>
      </div>
    `;

      // ── Helper: render sub-card satu radio MARC ─────────────────────────────
      function renderMarcRadioCard(radioName, radioData) {
        const status = radioData._status || 'Disconnect';
        const statusClass = status.toLowerCase();
        const isRx = radioData.is_rx;
        const loggedAt = radioData._logged_at
          ? new Date(radioData._logged_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          : '-';

        const txFields = [
          { key: 'frequency_mhz', label: 'Frequency MHz' },
          { key: 'mode', label: 'Mode' },
          { key: 'status', label: 'Status' },
          { key: 'fwd_power_w', label: 'Fwd Power (W)' },
          { key: 'refl_power_w', label: 'Refl Power (W)' },
          { key: 'pa_temp_c', label: 'PA Temp (°C)' },
          { key: 'modulation_pct', label: 'Modulation (%)' },
          { key: 'supply_voltage', label: 'Supply Voltage (V)' },
        ];
        const rxFields = [
          { key: 'frequency_mhz', label: 'Frequency MHz' },
          { key: 'sensitivity_dbm', label: 'Sensitivity (dBm)' },
          { key: 'squelch_dbm', label: 'Squelch (dBm)' },
          { key: 'rx_supply_voltage', label: 'Supply Voltage (V)' },
        ];
        const fields = isRx ? rxFields : txFields;

        const rows = fields.map(f => {
          const val = radioData[f.key];
          const display = (val === null || val === undefined || val === '-' || val === '—') ? '—' : val;
          const isStale = status === 'Disconnect';
          return `
          <div class="data-point ${isStale ? 'stale' : ''}">
            <span class="data-label">${f.label}</span>
            <span class="data-value">${display}</span>
          </div>`;
        }).join('');

        const radioTypeLabel = radioData.radio_type || (isRx ? 'RX' : 'TX');

        return `
        <div class="source-group ${statusClass}" style="margin-bottom: 10px;">
          <div class="source-header">
            <div class="source-header-main">
              <i class="fas fa-broadcast-tower" style="color:${isRx ? '#00d4ff' : '#e8a000'};"></i>
              <span class="source-name-text">${radioName}</span>
              <span style="font-size:9px;padding:1px 5px;border-radius:3px;background:${isRx ? '#001a33' : '#1a1000'};color:${isRx ? '#00d4ff' : '#e8a000'};border:1px solid ${isRx ? '#00d4ff' : '#e8a000'};font-weight:bold;">${radioTypeLabel}</span>
              <span class="source-status-pill ${statusClass}">${status}</span>
            </div>
            <div class="source-header-time">${loggedAt}</div>
          </div>
          <div class="card-data-grid">${rows}</div>
        </div>`;
      }

      let sourcesHtml = '';
      if (mySources.length > 0) {
        // Cek apakah ada source MARC RSE atau MARC PAE
        const hasMarcSource = mySources.some(s => s.parsing_id === 'vhf_marc_rse' || s.parsing_id === 'marc_pae');

        // Section 1: Data live per radio (untuk MARC RSE)
        let liveRadioHtml = '';
        if (hasMarcSource && itemWithData.lastData) {
          let radioEntries = [];
          Object.entries(itemWithData.lastData).forEach(([srcName, d]) => {
            if (d._parsing_id === 'vhf_marc_rse' || d._parsing_id === 'marc_pae') {
              if (d._isMarcMulti && d.radios) {
                Object.entries(d.radios).forEach(([radName, radData]) => {
                  radioEntries.push([radName, Object.assign({}, radData, { _status: radData.status === 'ALARM' ? 'Alarm' : (radData.connected ? 'Normal' : 'Disconnect'), _logged_at: d._logged_at })]);
                });
              } else {
                radioEntries.push([srcName, d]);
              }
            }
          });
          if (radioEntries.length > 0) {
            liveRadioHtml = `
            <div class="detail-card" style="grid-column: 1 / -1; margin-top: 20px;">
              <h4><i class="fas fa-broadcast-tower"></i> DATA SOURCES (${mySources.length})</h4>
              <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; margin-top: 10px;">
                ${radioEntries.map(([name, data]) => renderMarcRadioCard(name, data)).join('')}
              </div>
              ${mySources.map(src => {
              const marcPorts = src.marc_ports || [];
              return `
                  <div style="margin-top:12px;padding:8px 10px;background:#0a1628;border-radius:6px;border:1px solid #1a3a5c;">
                    <div style="font-size:10px;color:#3a6a8a;letter-spacing:1px;margin-bottom:4px;">⚙ SOURCE CONFIG</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                      <span style="font-size:11px;font-family:monospace;color:#00d4ff;">${src.name}</span>
                      <span style="font-size:10px;padding:1px 6px;border-radius:3px;background:#001a33;color:#00d4ff;border:1px solid #00d4ff;">
                        <i class="fas fa-database"></i> ${src.ip_address}:${src.tcp_port || 950}
                      </span>
                      <span style="font-size:10px;padding:1px 6px;border-radius:3px;background:#0d1a2d;color:#5a8aaa;">
                        Ports: ${marcPorts.length > 0 ? marcPorts.join(', ') : '-'}
                      </span>
                    </div>
                  </div>`;
            }).join('')}
            </div>`;
          }
        }

        // Section 2: Source table untuk non-MARC (atau jika tidak ada live data)
        const nonMarcSources = mySources.filter(s => s.parsing_id !== 'vhf_marc_rse');
        let sourceTableHtml = '';
        if (nonMarcSources.length > 0) {
          sourceTableHtml = `
          <div class="detail-card" style="grid-column: 1 / -1; margin-top: 20px;">
            <h4><i class="fas fa-database"></i> Connected Data Sources</h4>
            <div class="table-responsive">
              <table class="config-table" style="width: 100%; font-size: 0.9rem;">
                <thead>
                  <tr style="text-align: left; border-bottom: 2px solid var(--border-color);">
                    <th style="padding: 10px;">Name</th>
                    <th style="padding: 10px;">IP Address</th>
                    <th style="padding: 10px;">Port</th>
                    <th style="padding: 10px;">Template / Protocol</th>
                  </tr>
                </thead>
                <tbody>
                  ${nonMarcSources.map(source => {
            const template = (parsings || []).find(p => String(p.id) === String(source.parsing_id));
            return `
                      <tr style="border-bottom: 1px solid var(--border-color);">
                        <td style="padding: 10px;">${source.name}</td>
                        <td style="padding: 10px; font-family: monospace;">${source.ip_address}</td>
                        <td style="padding: 10px;">${source.tcp_port || source.udp_port || '-'}</td>
                        <td style="padding: 10px;">
                          <span class="badge badge-outline">${template ? template.name : 'Unknown'}</span>
                        </td>
                      </tr>`;
          }).join('')}
                </tbody>
              </table>
            </div>
          </div>`;
        }

        sourcesHtml = (liveRadioHtml || '') + (sourceTableHtml || '');

        // Fallback jika tidak ada live data dan tidak ada non-marc
        if (!sourcesHtml) {
          sourcesHtml = `
          <div class="detail-card" style="grid-column: 1 / -1; margin-top: 20px;">
            <h4><i class="fas fa-database"></i> DATA SOURCES (${mySources.length})</h4>
            <p class="empty-state"><i class="fas fa-satellite-dish fa-spin"></i> Menunggu data dari radio...</p>
          </div>`;
        }
      } else {
        sourcesHtml = `
        <div class="detail-card" style="grid-column: 1 / -1; margin-top: 20px;">
          <h4><i class="fas fa-database"></i> Connected Data Sources</h4>
          <p class="empty-state">No data sources configured for this equipment.</p>
        </div>
      `;
      }

      // 2. Fetch Standard Limitations
      const limitRes = await fetch(`${API_URL}/config/limitations`, { headers: getAuthHeaders() });
      let matchingLimits = [];
      if (limitRes.ok) {
        const limitations = await limitRes.json();
        const limitArray = Array.isArray(limitations) ? limitations : (limitations.data || []);
        if (Array.isArray(limitArray)) {
          // Filter all limitations for this sub-category
          matchingLimits = limitArray.filter(l => l.sup_category === item.sup_category);
        }
      }

      let limitHtml = '';
      if (matchingLimits.length > 0) {
        limitHtml = `
        <div class="table-responsive">
          <table class="config-table" style="width: 100%; font-size: 0.85rem; border-collapse: collapse;">
            <thead>
              <tr style="text-align: left; border-bottom: 2px solid var(--border-color);">
                <th style="padding: 8px;">Parameter</th>
                <th style="padding: 8px;">Normal Value</th>
                <th style="padding: 8px; text-align: center;">Type</th>
                <th style="padding: 8px;">Thresholds (AL / WL / WH / AH)</th>
              </tr>
            </thead>
            <tbody>
              ${matchingLimits.map(limit => {
          const isNumeric = (limit.value_type === 'numeric' || limit.value_type === 'percent' || !limit.value_type);
          const thresholdHtml = isNumeric ? `
                  <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                    <span class="status-badge Alert" style="padding: 2px 6px; font-size: 0.75rem;" title="Alarm Low">${limit.min_alarm_limit || limit.alv || '-'}</span>
                    <span class="status-badge Warning" style="padding: 2px 6px; font-size: 0.75rem;" title="Warning Low">${limit.min_warning_limit || limit.wlv || '-'}</span>
                    <span class="status-badge Warning" style="padding: 2px 6px; font-size: 0.75rem;" title="Warning High">${limit.max_warning_limit || limit.whv || '-'}</span>
                    <span class="status-badge Alert" style="padding: 2px 6px; font-size: 0.75rem;" title="Alarm High">${limit.max_alarm_limit || limit.ahv || '-'}</span>
                  </div>
                ` : '<span class="text-muted" style="font-size: 0.75rem;">Non-numeric</span>';

          return `
                  <tr style="border-bottom: 1px solid var(--border-color);">
                    <td style="padding: 8px; font-weight: 600; color: var(--text-primary);">${limit.name}</td>
                    <td style="padding: 8px;">${limit.expected_value || limit.value || '-'}</td>
                    <td style="padding: 8px; text-align: center;">
                      <span class="badge badge-outline" style="font-size: 0.7rem;">${limit.value_type || 'numeric'}</span>
                    </td>
                    <td style="padding: 8px;">${thresholdHtml}</td>
                  </tr>
                `;
        }).join('')}
            </tbody>
          </table>
        </div>
      `;
      } else {
        limitHtml = '<p class="empty-state">No standard limitation for this sub-category</p>';
      }

      // 4. Update Modal Content
      const newModalHtml = `
      <div class="detail-grid">
        ${generalInfoHtml}
        <div class="detail-card" style="${matchingLimits.length > 2 ? 'grid-column: 1 / -1;' : ''}">
          <h4><i class="fas fa-exclamation-triangle"></i> Standard Limitation</h4>
          ${limitHtml}
        </div>
        ${sourcesHtml}
      </div>
    `;

      if (window._lastEquipmentDetailHtml !== newModalHtml) {
        content.innerHTML = newModalHtml;
        window._lastEquipmentDetailHtml = newModalHtml;
      }
    } catch (err) {
      console.error('Detail error:', err);
      content.innerHTML = `
      <div class="detail-grid">
        ${generalInfoHtml}
        <div class="detail-card">
          <h4><i class="fas fa-exclamation-triangle"></i> Standard Limitation</h4>
          <p class="status-error"><i class="fas fa-exclamation-circle"></i> Limitation data unavailable</p>
        </div>
      </div>
    `;
    }
  };

  await loadAndRender();
  window.activeDetailInterval = setInterval(loadAndRender, 10000); // Poll every 10 seconds
};

window.deleteEquipment = async function (id) {
  if (!id) {
    console.error('[ERROR] Delete called with no ID');
    return;
  }

  const confirmed = await showConfirm(
    'Hapus Perlengkapan?',
    'Apakah Anda yakin ingin menghapus perlengkapan ini? Data yang terkait akan terhapus secara permanen.',
    { type: 'danger', confirmText: 'Ya, Hapus' }
  );

  if (!confirmed) return;

  try {
    console.log(`[DEBUG] Attempting to delete equipment ID: ${id}`);
    const res = await fetch(`${API_URL}/equipment/remove/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });

    // Check if the response is actually JSON before parsing
    const contentType = res.headers.get("content-type");
    let result = {};
    if (contentType && contentType.indexOf("application/json") !== -1) {
      result = await res.json();
    } else {
      const text = await res.text();
      console.warn('[DEBUG] Non-JSON response received:', text);
      result = { message: text || 'No detailed message' };
    }

    if (res.ok) {
      loadEquipment();
      loadStats();
      if (typeof loadAuthentications === 'function') loadAuthentications();
      if (typeof loadEquipmentMarkers === 'function') loadEquipmentMarkers();
    } else {
      let errorMsg = result.message || 'Unknown error';
      if (res.status === 404) {
        errorMsg = 'Endpoint not found (404). Silakan hubungi administrator atau periksa URL.';
      } else if (res.status === 401 || res.status === 403) {
        errorMsg = 'Anda tidak memiliki akses untuk menghapus data ini (Unauthorized).';
      }
      showToast('Delete failed: ' + errorMsg, 'error');
      console.error('Delete error details:', result);
    }
  } catch (err) {
    console.error('Delete error:', err);
    showToast('Terjadi kesalahan saat menghapus data: ' + err.message, 'error');
  }
}

// Airport management
async function loadAirports() {
  if (pollState.airports) return;
  pollState.airports = true;

  // Optimistic load from local storage
  if (!airportsData || airportsData.length === 0) {
    try {
      const cached = localStorage.getItem('airports_app_cache');
      if (cached) {
        airportsData = JSON.parse(cached);
      }
    } catch (e) {
      console.warn('Failed to parse airports cache', e);
    }
  }

  try {
    const res = await fetch(`${API_URL}/airports`, {
      headers: getAuthHeaders()
    });
    const result = await res.json();
    airportsData = result.data || result;
    localStorage.setItem('airports_app_cache', JSON.stringify(airportsData));

    const detailView = document.getElementById('singleAirportDetailView');
    const editBtn = document.getElementById('editSingleAirportBtn');
    if (detailView) {
      if (airportsData.length > 0) {
        const a = airportsData[0];
        if (editBtn) {
          editBtn.style.display = 'inline-block';
          editBtn.onclick = () => editAirport(a.id);
        }
        detailView.innerHTML = `
          <div class="airport-detail-card" style="padding: 20px; background: var(--bg-secondary); border-radius: 8px; border: 1px solid var(--border-color);">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px;">
              <div>
                <h3 style="color: var(--accent-primary); margin-bottom: 15px; font-size: 1.2rem;">${a.name} (${a.code || '-'})</h3>
                <p style="margin-bottom: 10px;"><strong><i class="fas fa-map-marker-alt" style="width: 20px;"></i> City:</strong> ${a.city}</p>
                <p style="margin-bottom: 10px;"><strong><i class="fas fa-id-badge" style="width: 20px;"></i> Site ID:</strong> ${a.siteId || '-'}</p>
                <p style="margin-bottom: 10px;"><strong><i class="fas fa-network-wired" style="width: 20px;"></i> IP Gateway:</strong> ${a.ipBranch || '-'}</p>
                <p style="margin-bottom: 10px;"><strong><i class="fas fa-server" style="width: 20px;"></i> Total Equipment:</strong> ${a.totalEquipment || 0}</p>
              </div>
              <div style="background: rgba(0,0,0,0.2); padding: 15px; border-radius: 6px; border: 1px dashed var(--border-color);">
                <h4 style="color: var(--text-primary); margin-bottom: 10px;"><i class="fas fa-lock" style="width: 20px;"></i> Solace AMQP Configuration</h4>
                <p style="margin-bottom: 5px; font-size: 0.9rem;"><strong>Host:</strong> ${a.solaceHost || '<span style="color:var(--text-muted);">Default (belum diatur)</span>'}</p>
                <p style="margin-bottom: 5px; font-size: 0.9rem;"><strong>Username:</strong> ${a.solaceUsername || '<span style="color:var(--text-muted);">Default (belum diatur)</span>'}</p>
                <p style="margin-bottom: 5px; font-size: 0.9rem;"><strong>Password:</strong> ${a.solacePassword ? '********' : '<span style="color:var(--text-muted);">Default (belum diatur)</span>'}</p>
              </div>
            </div>
          </div>
        `;
      } else {
        if (editBtn) editBtn.style.display = 'none';
        detailView.innerHTML = '<div class="empty-state">No airport data available.</div>';
      }
    }

    const airportSelect = document.getElementById('equipmentAirport');
    if (airportSelect) {
      airportSelect.innerHTML = '<option value="">Select Airport</option>' +
        airportsData.map(a => `<option value="${a.id}">${a.name}</option>`).join('');

      // Auto-select first airport if none chosen
      if (airportsData.length > 0 && !airportSelect.value) {
        airportSelect.value = airportsData[0].id;
      }
    }

    const filterAirportSelect = document.getElementById('airportFilter');
    if (filterAirportSelect) {
      const currentVal = filterAirportSelect.value;
      filterAirportSelect.innerHTML = '<option value="">All Airports</option>' +
        airportsData.map(a => `<option value="${a.id}">${a.name}</option>`).join('');
      if (currentVal) filterAirportSelect.value = currentVal;
    }

    if (equipmentData.length > 0) {
      applyEquipmentFilters();
    }
  } catch (err) { console.error('Airports load error:', err); }
  finally { pollState.airports = false; }
}

async function handleAirportSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('airportId').value;
  const latVal = document.getElementById('airportLat').value.replace(',', '.');
  const lngVal = document.getElementById('airportLng').value.replace(',', '.');

  const data = {
    name: document.getElementById('airportName').value,
    city: document.getElementById('airportCity').value,
    code: document.getElementById('airportCode').value,
    siteId: document.getElementById('airportSiteId').value,
    lat: latVal ? parseFloat(latVal) : null,
    lng: lngVal ? parseFloat(lngVal) : null,
    ipBranch: document.getElementById('airportIpBranch').value,
    solaceHost: document.getElementById('airportSolaceHost').value,
    solaceUsername: document.getElementById('airportSolaceUsername').value,
    solacePassword: document.getElementById('airportSolacePassword').value
  };

  try {
    const res = await fetch(`${API_URL}/airports/${id}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(data)
    });

    if (res.ok) {
      document.getElementById('airportModal').classList.add('hidden');
      loadAirports();
      loadStats();
      showToast('Lokasi airport berhasil disimpan!', 'success');
    } else {
      showToast('Gagal menyimpan lokasi airport', 'error');
    }
  } catch (err) {
    console.error('Airport save error:', err);
    showToast('Terjadi kesalahan saat menyimpan lokasi airport', 'error');
  }
}

window.editAirport = function (id) {
  const airport = airportsData.find(a => a.id == id);
  if (!airport) return;

  document.getElementById('airportId').value = airport.id;
  document.getElementById('airportName').value = airport.name;
  document.getElementById('airportCity').value = airport.city;
  document.getElementById('airportCode').value = airport.code || '';
  document.getElementById('airportSiteId').value = airport.siteId || '';
  document.getElementById('airportLat').value = airport.lat;
  document.getElementById('airportLng').value = airport.lng;
  document.getElementById('airportIpBranch').value = airport.ipBranch || '';
  document.getElementById('airportSolaceHost').value = airport.solaceHost || '';
  document.getElementById('airportSolaceUsername').value = airport.solaceUsername || '';
  document.getElementById('airportSolacePassword').value = airport.solacePassword || '';

  document.getElementById('airportModalFormTitle').textContent = 'Edit Airport Configuration';
  document.getElementById('airportModal').classList.remove('hidden');
}

// Auth UI
function updateAuthUI() {
  const sidebarLoginBtn = document.getElementById('sidebarLoginBtn');
  const sidebarPanel = document.getElementById('sidebarUserPanel');
  const logoutBtn = document.getElementById('sidebarLogoutBtn');
  const userNameEl = document.getElementById('sidebarUserName');
  const loginModal = document.getElementById('loginModal');

  const ACCESS_MAP = {
    user: ['dashboard', 'cabang', 'equipment-logs'],
    teknisi: ['dashboard', 'cabang', 'equipment', 'analytics-dashboard', 'network-tools', 'network-monitor', 'equipment-logs'],
    admin: ['dashboard', 'cabang', 'equipment', 'analytics-dashboard', 'network-tools', 'network-monitor', 'users', 'equipment-logs'],
    superadmin: ['dashboard', 'cabang', 'equipment', 'airports', 'equipment-logs', 'analytics-dashboard', 'users', 'configure', 'network-tools', 'network-monitor']
  };

  if (currentUser) {
    if (sidebarLoginBtn) sidebarLoginBtn.classList.add('hidden');
    if (sidebarPanel) sidebarPanel.classList.remove('hidden');
    if (userNameEl) userNameEl.textContent = currentUser.name || currentUser.username || 'User Mode';
    if (loginModal) loginModal.classList.add('hidden');

    // Show/Hide menu items based on role
    const userRole = currentUser.role || 'user';
    const allowedSections = ACCESS_MAP[userRole] || ACCESS_MAP.user;

    document.querySelectorAll('.nav-item[data-section]').forEach(item => {
      const section = item.getAttribute('data-section');
      if (allowedSections.includes(section)) {
        item.classList.remove('hidden');
        item.classList.remove('hidden-initial');
      } else {
        item.classList.add('hidden');
      }
    });

    document.querySelectorAll('.hidden-initial').forEach(el => {
      if (!el.classList.contains('nav-item')) el.classList.remove('hidden-initial');
    });
  } else {
    if (sidebarLoginBtn) sidebarLoginBtn.classList.remove('hidden');
    if (sidebarPanel) sidebarPanel.classList.add('hidden');

    document.querySelectorAll('.nav-item[data-section]').forEach(item => {
      const section = item.getAttribute('data-section');
      if (section === 'dashboard' || section === 'cabang') {
        item.classList.remove('hidden');
      } else {
        item.classList.add('hidden');
      }
    });

    document.querySelectorAll('.hidden-initial').forEach(el => el.classList.add('hidden-initial'));
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const form = e.target;

  // Get fields specifically from the form that was submitted
  const usernameEl = form.querySelector('#sidebarUsername, #username, input[type="text"]');
  const passwordEl = form.querySelector('#sidebarPassword, #password, input[type="password"]');

  if (!usernameEl || !passwordEl) {
    console.error('Login fields not found in submitted form');
    return;
  }

  const username = usernameEl.value;
  const password = passwordEl.value;

  try {
    const res = await fetch(`${API_URL}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    const result = await res.json();

    if (result.success) {
      authToken = result.token;
      currentUser = result.user;
      localStorage.setItem('authToken', authToken);
      localStorage.setItem('currentUser', JSON.stringify(currentUser));
      updateAuthUI();

      // Refresh application data now that we are authenticated
      await loadSupCategories();
      loadEquipment();
      loadStats();
      loadAirports();

      // Close login modal if open
      const loginModal = document.getElementById('loginModal');
      if (loginModal) loginModal.classList.add('hidden');
      showToast('Login successful! Redirecting...', 'success');
      setTimeout(() => location.reload(), 1000);
    } else {
      showToast(result.message || 'Invalid credentials', 'error');
    }
  } catch (err) {
    console.error('Login error:', err);
    showToast('An error occurred during login', 'error');
  }
}

// Navigation
function initNavigation() {
  const navItems = document.querySelectorAll('.nav-item');
  const sections = document.querySelectorAll('.content-section');
  const lastSection = localStorage.getItem('currentSection') || 'dashboard';

  const switchSection = (sectionId) => {
    // Role-based protection
    const ACCESS_MAP = {
      user: ['dashboard', 'cabang', 'equipment-logs'],
      teknisi: ['dashboard', 'cabang', 'equipment', 'analytics-dashboard', 'network-tools', 'network-monitor', 'equipment-logs'],
      admin: ['dashboard', 'cabang', 'equipment', 'analytics-dashboard', 'network-tools', 'network-monitor', 'users', 'equipment-logs'],
      superadmin: ['dashboard', 'cabang', 'equipment', 'airports', 'equipment-logs', 'analytics-dashboard', 'users', 'configure', 'network-tools', 'network-monitor']
    };

    const userRole = currentUser ? currentUser.role : null;

    if (!userRole) {
      // Guest access
      if (sectionId !== 'dashboard' && sectionId !== 'cabang') {
        sectionId = 'dashboard';
      }
    } else {
      const allowedSections = ACCESS_MAP[userRole] || ACCESS_MAP.user;
      if (!allowedSections.includes(sectionId)) {
        showToast('Anda tidak memiliki akses ke menu ini', 'warning');
        sectionId = allowedSections[0] || 'dashboard';
      }
    }

    navItems.forEach(i => {
      if (i.getAttribute('data-section') === sectionId) i.classList.add('active');
      else i.classList.remove('active');
    });

    sections.forEach(s => s.classList.add('hidden'));
    const target = document.getElementById(sectionId + 'Section');
    if (target) {
      target.classList.remove('hidden');
      if (sectionId === 'dashboard' && window.map) setTimeout(() => window.map.invalidateSize(), 200);
      if (sectionId === 'configure' && typeof window.initConfigurationNav === 'function') {
        window.initConfigurationNav();
      }
      if (sectionId === 'network-tools' && typeof window.initNetworkTools === 'function') {
        window.initNetworkTools();
      }
    }

    localStorage.setItem('currentSection', sectionId);

    const hb = document.getElementById('headerBreadcrumb');
    if (hb) {
      const labels = {
        dashboard: 'Map Dashboard',
        cabang: 'Cabang',
        equipment: 'Equipment',
        airports: 'Airports',
        'equipment-logs': 'History Logs',
        users: 'Users',
        configure: 'System Configuration',
      };
      hb.innerHTML = `<span>${labels[sectionId] || sectionId}</span>`;
    }

    if (sectionId === 'equipment-logs') {
      loadHistoryLogs();
    }

    if (sectionId === 'configure') {
      if (typeof window.initConfigureModule === 'function') {
        window.initConfigureModule();
      } else if (typeof initConfigureNav === 'function') {
        initConfigureNav();
      }
    }
    if (sectionId === 'users') {
      loadUsers();
    }

    // Auto-close sidebar on mobile after clicking a section
    if (window.innerWidth <= 768) {
      document.getElementById('sidebar').classList.remove('active');
    }
  };

  // Export to window so other scripts can call it
  window.switchSection = switchSection;

  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      switchSection(item.getAttribute('data-section'));
    });
  });

  switchSection(lastSection);
}

/**
 * NEW: Dashboard Stat Cards Interactivity
 * Clicking a stat card on dashboard redirects to Cabang view with relevant filter
 */
function initDashboardInteractivity() {
  const statCards = document.querySelectorAll('#dashboardSection .stat-card');

  statCards.forEach(card => {
    card.addEventListener('click', () => {
      const h3 = card.querySelector('h3');
      if (!h3) return;

      const label = h3.textContent.trim();
      let targetStatus = '';

      if (label === 'Normal') targetStatus = 'Normal';
      else if (label === 'Warning') targetStatus = 'Warning';
      else if (label === 'Alert') targetStatus = 'Alert';
      else if (label === 'Disconnect') targetStatus = 'Disconnect';
      // 'Total' means empty targetStatus (All)

      console.log(`[Dashboard] Stat clicked: ${label} -> Switching to Cabang with filter: ${targetStatus}`);

      // 1. Navigate to Cabang
      if (typeof window.switchSection === 'function') {
        window.switchSection('cabang');
      }

      // 2. Apply Filter in Cabang Module
      if (window.cabangModule && typeof window.cabangModule.setFilters === 'function') {
        // We use undefined for category to keep current or reset to all depending on setFilters implementation
        // cabangModule.setFilters(category, status)
        window.cabangModule.setFilters('', targetStatus);
      }
    });
  });
}

// Init
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  initMap();
  initNavigation();
  initDashboardInteractivity();
  updateAuthUI();

  // Always load public data for dashboard
  loadStats();
  loadAirports();
  loadEquipmentMarkers();

  // Sup-category is a public read-only config; always load it so the
  // Configuration > Limitation modal can populate the Sub-Category dropdown.
  await loadSupCategories();

  if (authToken) {
    await loadAuthentications();
    loadEquipment();
  }

  // Polling for real-time updates
  setInterval(() => {
    if (!isPageActive()) return;

    if (isSectionVisible('dashboard')) {
      loadStats();
      loadEquipmentMarkers();
    }

    const currentSection = getCurrentSection();
    if (authToken && (currentSection === 'equipment' || currentSection === 'equipment-logs')) {
      loadEquipment();
    }
  }, 10000); // Every 10 seconds

  const sidebarLoginBtn = document.getElementById('sidebarLoginBtn');
  if (sidebarLoginBtn) {
    sidebarLoginBtn.addEventListener('click', () => {
      document.getElementById('loginModal').classList.remove('hidden');
    });
  }

  const loginForm = document.getElementById('loginForm');
  if (loginForm) loginForm.addEventListener('submit', handleLogin);

  const searchEquipmentInput = document.getElementById('searchEquipment');
  if (searchEquipmentInput) {
    searchEquipmentInput.addEventListener('input', applyEquipmentFilters);
  }

  const filterCategorySelect = document.getElementById('filterCategory');
  if (filterCategorySelect) {
    filterCategorySelect.addEventListener('change', applyEquipmentFilters);
  }

  const filterAirportSelect = document.getElementById('airportFilter');
  if (filterAirportSelect) {
    filterAirportSelect.addEventListener('change', applyEquipmentFilters);
  }

  // Registration Logic
  const registerForm = document.getElementById('registerForm');
  if (registerForm) {
    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(registerForm);
      const data = Object.fromEntries(formData.entries());

      try {
        const res = await fetch(`${API_URL}/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });

        const result = await res.json();
        if (result.success) {
          showToast(result.message, 'success');
          document.getElementById('registerModal').classList.add('hidden');
          document.getElementById('loginModal').classList.remove('hidden');
        } else {
          showToast(result.message || 'Registrasi gagal', 'error');
        }
      } catch (err) {
        console.error('Registration error:', err);
        showToast('Terjadi kesalahan saat mendaftar', 'error');
      }
    });
  }

  // Modal Switching Logic
  const showRegisterLink = document.getElementById('showRegisterLink');
  if (showRegisterLink) {
    showRegisterLink.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('loginModal').classList.add('hidden');
      document.getElementById('registerModal').classList.remove('hidden');
    });
  }

  const showLoginLink = document.getElementById('showLoginLink');
  if (showLoginLink) {
    showLoginLink.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('registerModal').classList.add('hidden');
      document.getElementById('loginModal').classList.remove('hidden');
    });
  }

  const sidebarLogoutBtn = document.getElementById('sidebarLogoutBtn');
  if (sidebarLogoutBtn) {
    sidebarLogoutBtn.addEventListener('click', async () => {
      if (typeof showConfirm === 'function') {
        const confirm = await showConfirm('Logout', 'Are you sure you want to logout?');
        if (!confirm) return;
      } else {
        if (!confirm('Are you sure you want to logout?')) return;
      }
      localStorage.removeItem('authToken');
      localStorage.removeItem('currentUser');
      localStorage.removeItem('cabang_equipment_cache'); // Clear cache on logout
      location.reload();
    });
  }

  const cancelLogout = document.getElementById('cancelLogout');
  if (cancelLogout) {
    cancelLogout.addEventListener('click', () => {
      document.getElementById('logoutModal').classList.add('hidden');
    });
  }
  if (document.getElementById('addDataSourceBtn')) {
    document.getElementById('addDataSourceBtn').addEventListener('click', async () => {
      const equipmentIdInput = document.getElementById('equipmentId');
      if (!equipmentIdInput || !equipmentIdInput.value) {
        showToast('ID Equipment tidak ditemukan! Pastikan form equipment terbuka.', 'warning');
        return;
      }

      window.showAddDataSourceForm(equipmentIdInput.value);
    });
  }

  const themeToggle = document.getElementById('themeToggle');
  if (themeToggle) {
    themeToggle.style.display = 'none';
  }

  document.getElementById('menuToggle').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('active');
  });

  // Sidebar minimization toggle (the chevron)
  const sidebarToggle = document.getElementById('sidebarToggle');
  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', () => {
      const sidebar = document.getElementById('sidebar');
      sidebar.classList.toggle('minimized');
    });
  }

  document.getElementById('addEquipmentBtn').addEventListener('click', () => {
    document.getElementById('equipmentForm').reset();

    // Auto-select first airport if available
    const airportSelect = document.getElementById('equipmentAirport');
    let selectedAirportId = null;
    if (airportSelect && typeof airportsData !== 'undefined' && airportsData.length > 0) {
      airportSelect.value = airportsData[0].id;
      selectedAirportId = airportsData[0].id;
    }

    const prefix = typeof getAirportPrefix === 'function' ? getAirportPrefix(selectedAirportId) : 'wajj_';

    // Generate ID immediately so child data sources can be added
    document.getElementById('equipmentId').value = prefix + Date.now();
    document.getElementById('equipmentCode').value = prefix + generateUniqueCode(8);

    // Clear data sources for new equipment
    const container = document.getElementById('dataSourceContainer');
    if (container) container.innerHTML = '';

    document.getElementById('modalFormTitle').textContent = 'Add New Equipment';
    document.getElementById('equipmentModal').classList.remove('hidden');
  });

  document.getElementById('closeEquipmentModal').addEventListener('click', () => {
    document.getElementById('equipmentModal').classList.add('hidden');
  });

  // Map Picker Modal listeners
  document.getElementById('closeMapPickerModal').addEventListener('click', () => {
    document.getElementById('mapPickerModal').classList.add('hidden');
  });

  document.getElementById('confirmLocationBtn').addEventListener('click', () => {
    if (pickerMarker && window.activeMapPicker) {
      const pos = pickerMarker.getLatLng();
      const type = window.activeMapPicker;
      const latInput = document.getElementById(type === 'equipment' ? 'equipmentLat' : 'airportLat');
      const lngInput = document.getElementById(type === 'equipment' ? 'equipmentLng' : 'airportLng');
      if (latInput && lngInput) {
        latInput.value = pos.lat.toFixed(6);
        lngInput.value = pos.lng.toFixed(6);
      }
      document.getElementById('mapPickerModal').classList.add('hidden');
    }
  });

  document.getElementById('equipmentForm').addEventListener('submit', handleEquipmentSubmit);

  // Airport Modal listeners
  const closeAirportModal = document.getElementById('closeAirportModal');
  if (closeAirportModal) {
    closeAirportModal.addEventListener('click', () => {
      document.getElementById('airportModal').classList.add('hidden');
    });
  }

  const cancelAirportEdit = document.getElementById('cancelAirportEdit');
  if (cancelAirportEdit) {
    cancelAirportEdit.addEventListener('click', () => {
      document.getElementById('airportModal').classList.add('hidden');
    });
  }

  const airportForm = document.getElementById('airportForm');
  if (airportForm) {
    airportForm.addEventListener('submit', handleAirportSubmit);
  }

  const configForm = document.getElementById('configForm');
  if (configForm) {
    configForm.addEventListener('submit', window.handleConfigSubmit);
  }

  // Missing Close Listeners
  const closeEquipmentDetailModal = document.getElementById('closeEquipmentDetailModal');
  if (closeEquipmentDetailModal) {
    closeEquipmentDetailModal.addEventListener('click', () => {
      document.getElementById('equipmentDetailModal').classList.add('hidden');
      if (window.activeDetailInterval) {
        clearInterval(window.activeDetailInterval);
        window.activeDetailInterval = null;
      }
    });
  }

  const closeUserModal = document.getElementById('closeUserModal');
  if (closeUserModal) {
    closeUserModal.onclick = () => document.getElementById('userModal').classList.add('hidden');
  }

  const closeUserDetailModal = document.getElementById('closeUserDetailModal');
  if (closeUserDetailModal) {
    closeUserDetailModal.addEventListener('click', () => {
      document.getElementById('userDetailModal').classList.add('hidden');
    });
  }

  const closeSnmpDataModal = document.getElementById('closeSnmpDataModal');
  if (closeSnmpDataModal) {
    closeSnmpDataModal.addEventListener('click', () => {
      document.getElementById('snmpDataModal').classList.add('hidden');
    });
  }

  const closeSnmpTemplateModal = document.getElementById('closeSnmpTemplateModal');
  if (closeSnmpTemplateModal) {
    closeSnmpTemplateModal.addEventListener('click', () => {
      document.getElementById('snmpTemplateModal').classList.add('hidden');
    });
  }

  const closeTemplateModal = document.getElementById('closeTemplateModal');
  if (closeTemplateModal) {
    closeTemplateModal.addEventListener('click', () => {
      document.getElementById('templateModal').classList.add('hidden');
    });
  }

  // Missing Cancel Listeners
  const cancelEquipmentEdit = document.getElementById('cancelEquipmentEdit');
  if (cancelEquipmentEdit) {
    cancelEquipmentEdit.addEventListener('click', () => {
      document.getElementById('equipmentModal').classList.add('hidden');
    });
  }

  const cancelUserEdit = document.getElementById('cancelUserEdit');
  if (cancelUserEdit) {
    cancelUserEdit.addEventListener('click', () => {
      document.getElementById('userModal').classList.add('hidden');
    });
  }

  const cancelSnmpTemplateEdit = document.getElementById('cancelSnmpTemplateEdit');
  if (cancelSnmpTemplateEdit) {
    cancelSnmpTemplateEdit.addEventListener('click', () => {
      document.getElementById('snmpTemplateModal').classList.add('hidden');
    });
  }

  const cancelTemplateEdit = document.getElementById('cancelTemplateEdit');
  if (cancelTemplateEdit) {
    cancelTemplateEdit.addEventListener('click', () => {
      document.getElementById('templateModal').classList.add('hidden');
    });
  }

  // History Logs listeners
  const refreshLogsBtn = document.getElementById('refreshLogsBtn');
  if (refreshLogsBtn) {
    refreshLogsBtn.addEventListener('click', () => loadHistoryLogs());
  }

  // Filter listeners for logs
  ['logsPageSize', 'filterLogEquipment', 'filterLogSource', 'filterLogStartDate', 'filterLogEndDate'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => loadHistoryLogs());
  });

  // Set default dates for logs (Today)
  const today = new Date().toISOString().split('T')[0];
  const startEl = document.getElementById('filterLogStartDate');
  const endEl = document.getElementById('filterLogEndDate');
  if (startEl && !startEl.value) startEl.value = today;
  if (endEl && !endEl.value) endEl.value = today;
});

// Configure Section Logic
window.initConfigureNav = function () {
  const navList = document.querySelector('#configureSection .config-nav-list');
  if (!navList) return;

  const setActiveConfig = (configId) => {
    const configNavItems = document.querySelectorAll('#configureSection .config-nav-item');
    const configContents = document.querySelectorAll('#configureSection .config-content-item');

    configNavItems.forEach(item => {
      if (item.getAttribute('data-config') === configId) item.classList.add('active');
      else item.classList.remove('active');
    });

    configContents.forEach(content => {
      const targetId = `config${configId.charAt(0).toUpperCase() + configId.slice(1).replace(/-([a-z])/g, g => g[1].toUpperCase())}Content`;
      if (content.id === targetId) {
        content.classList.remove('hidden');
      } else {
        content.classList.add('hidden');
      }
    });

    loadConfigData(configId);
  };

  // Use event delegation on the navList
  if (!navList.dataset.hasListener) {
    navList.addEventListener('click', (e) => {
      const item = e.target.closest('.config-nav-item');
      if (item) {
        setActiveConfig(item.getAttribute('data-config'));
      }
    });
    navList.dataset.hasListener = 'true';
  }

  // Set initial state from active class
  const activeItem = document.querySelector('#configureSection .config-nav-item.active');
  if (activeItem) {
    setActiveConfig(activeItem.getAttribute('data-config'));
  }
}

// Filter for limitations
window.filterLimitationTable = function () {
  const tbody = document.getElementById('configLimitationTableBody');
  if (tbody && Array.isArray(configLimitationCache)) {
    renderConfigTable('limitation', configLimitationCache, tbody);
  }
};

function updateLimitationFilterOptions() {
  const select = document.getElementById('filterLimitationSupCategory');
  const searchInput = document.getElementById('searchLimitationInput');

  if (searchInput && !searchInput.dataset.listenerAdded) {
    searchInput.addEventListener('input', () => {
      window.filterLimitationTable();
    });
    searchInput.dataset.listenerAdded = 'true';
  }

  if (!select) return;

  const currentFilter = select.value;
  select.innerHTML = '<option value="">All Sub-Categories</option>';

  // Get unique sup_categories from the data
  const uniqueCategories = [...new Set(configLimitationCache.map(item => item.sup_category))].sort();

  uniqueCategories.forEach(cat => {
    const option = document.createElement('option');
    option.value = cat;
    option.textContent = cat;
    if (cat === currentFilter) option.selected = true;
    select.appendChild(option);
  });

  // Add event listener if not already added
  if (!select.dataset.listenerAdded) {
    select.addEventListener('change', () => {
      window.filterLimitationTable();
    });
    select.dataset.listenerAdded = 'true';
  }
}

window.filterAuthenticationTable = function () {
  const tbody = document.getElementById('configAuthenticationTableBody');
  if (tbody && Array.isArray(configAuthenticationCache)) {
    renderConfigTable('authentication', configAuthenticationCache, tbody);
  }
};

// Filter for authentications
function updateAuthenticationFilterOptions() {
  const select = document.getElementById('filterAuthenticationLinkedEquipment');
  const searchInput = document.getElementById('searchAuthenticationInput');

  if (searchInput && !searchInput.dataset.listenerAdded) {
    searchInput.addEventListener('input', () => {
      window.filterAuthenticationTable();
    });
    searchInput.dataset.listenerAdded = 'true';
  }

  if (!select) return;

  const currentFilter = select.value;
  select.innerHTML = '<option value="">All Equipment</option><option value="global">Global (No Link)</option>';

  // Get unique equipt_ids from the data
  const uniqueEquiptIds = [...new Set(configAuthenticationCache.map(item => item.equipt_id))].filter(Boolean);

  uniqueEquiptIds.forEach(id => {
    const equipt = (equipmentData || []).find(e => String(e.id) === String(id));
    const name = equipt ? equipt.name : `ID: ${id}`;

    const option = document.createElement('option');
    option.value = id;
    option.textContent = name;
    if (String(id) === String(currentFilter)) option.selected = true;
    select.appendChild(option);
  });

  // Add event listener if not already added
  if (!select.dataset.listenerAdded) {
    select.addEventListener('change', () => {
      window.filterAuthenticationTable();
    });
    select.dataset.listenerAdded = 'true';
  }
}

window.loadEmsSettings = async function () {
  try {
    const res = await fetch('/api/config/branch-profile');
    if (res.ok) {
      const data = await res.json();
      const intervalInput = document.getElementById('emsIntervalInput');
      if (intervalInput) {
        intervalInput.value = (data && data.emsTelemetryIntervalSeconds) ? data.emsTelemetryIntervalSeconds : 30;
      }
      const asterixInput = document.getElementById('emsAsterixIntervalInput');
      if (asterixInput) {
        asterixInput.value = (data && data.emsAsterixIntervalMs) ? (Number(data.emsAsterixIntervalMs) / 1000) : 1;
      }
    }
  } catch (err) {
    console.error('Failed to load EMS settings:', err);
    const intervalInput = document.getElementById('emsIntervalInput');
    if (intervalInput && !intervalInput.value) intervalInput.value = 30;
  }
};

window.setEmsIntervalPreset = function (sec) {
  const input = document.getElementById('emsIntervalInput');
  if (input) input.value = sec;
};

window.saveEmsSettings = async function () {
  const input = document.getElementById('emsIntervalInput');
  const btn = document.getElementById('saveEmsSettingsBtn');
  if (!input) return;

  const seconds = parseInt(input.value, 10);
  if (isNaN(seconds) || seconds < 1) {
    showToast('Interval harus berupa angka minimal 1 detik.', 'warning');
    return;
  }

  const asterixInput = document.getElementById('emsAsterixIntervalInput');
  const asterixSec = asterixInput ? parseFloat(asterixInput.value) : 1;
  if (isNaN(asterixSec) || asterixSec < 0.5) {
    showToast('Interval Surveillance (Radar & ADS-B) minimal 0.5 detik.', 'warning');
    return;
  }
  const asterixMs = Math.round(asterixSec * 1000);

  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';
  }

  try {
    const res = await fetch('/api/config/branch-profile', {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({ emsTelemetryIntervalSeconds: seconds, emsAsterixIntervalMs: asterixMs })
    });
    const result = await res.json();
    if (res.ok && result.success) {
      showToast(`Interval telemetri EMS berhasil diubah ke ${seconds} detik!`, 'success');
    } else {
      showToast(`Gagal menyimpan interval: ${result.message || 'Error'}`, 'error');
    }
  } catch (err) {
    showToast(`Error: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
};

window.loadConfigData = async function (tab) {
  if (tab === 'ems-settings') {
    return window.loadEmsSettings();
  }

  // Simple helper for dynamic tbody ID to avoid complex template literal
  const baseTab = tab.charAt(0).toUpperCase() + tab.slice(1);
  const formattedTab = baseTab.replace(/-([a-z])/g, g => g[1].toUpperCase());
  const tbodyId = `config${formattedTab}TableBody`;

  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;

  tbody.innerHTML = '<tr><td colspan="10" class="empty-state"><i class="fas fa-spinner fa-spin"></i> Loading...</td></tr>';

  try {
    const pathType = pluralMap[tab] || (tab + 's');
    const endpoint = `/api/config/${pathType}`;
    const res = await fetch(endpoint, { headers: getAuthHeaders() });
    const data = await res.json();

    if (!Array.isArray(data)) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-state text-danger">Error: Invalid data format received</td></tr>`;
      return;
    }

    if (data.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" class="empty-state">No configuration items found</td></tr>';
      return;
    }

    if (tab === 'limitation') {
      configLimitationCache = data;
      updateLimitationFilterOptions();
    } else if (tab === 'authentication') {
      configAuthenticationCache = data;
      updateAuthenticationFilterOptions();
    }

    renderConfigTable(tab, data, tbody);
  } catch (err) {
    console.error('Config load error:', err);
    tbody.innerHTML = `<tr><td colspan="10" class="empty-state text-danger">Error: ${err.message}</td></tr>`;
  }
}

window.renderConfigTable = function (tab, data, tbody) {
  tbody.innerHTML = '';

  const filterValue = tab === 'limitation' ? document.getElementById('filterLimitationSupCategory')?.value : null;
  const searchVal = tab === 'limitation' ? (document.getElementById('searchLimitationInput')?.value || '').trim().toLowerCase() : '';
  const authEquiptFilter = tab === 'authentication' ? document.getElementById('filterAuthenticationLinkedEquipment')?.value : null;
  const authSearchVal = tab === 'authentication' ? (document.getElementById('searchAuthenticationInput')?.value || '').trim().toLowerCase() : '';

  data.forEach(item => {
    // Apply filter for limitations
    if (tab === 'limitation') {
      if (filterValue && item.sup_category !== filterValue) {
        return;
      }
      if (searchVal) {
        const parsersStr = Array.isArray(item.target_parsers) ? item.target_parsers.join(' ') : String(item.target_parsers || '');
        const haystack = `${item.name || ''} ${item.sup_category || ''} ${item.category || ''} ${parsersStr} ${item.value_type || ''}`.toLowerCase();
        if (!haystack.includes(searchVal)) {
          return;
        }
      }
    }

    // Apply filter for authentication
    if (tab === 'authentication') {
      if (authEquiptFilter) {
        if (authEquiptFilter === 'global') {
          if (item.equipt_id) return;
        } else if (String(item.equipt_id) !== String(authEquiptFilter)) {
          return;
        }
      }

      if (authSearchVal) {
        const equipt = (equipmentData || []).find(e => String(e.id) === String(item.equipt_id));
        const equiptName = equipt ? equipt.name : '';
        const haystack = `${item.id || ''} ${item.name || ''} ${item.ip_address || ''} ${item.equipt_id || ''} ${equiptName} ${item.parsing_id || ''}`.toLowerCase();
        if (!haystack.includes(authSearchVal)) {
          return;
        }
      }
    }

    const tr = document.createElement('tr');

    if (tab === 'limitation') {
      const minLimits = `min: ${item.min_alarm_limit || item.alv || '-'} / ${item.min_warning_limit || item.wlv || '-'}`;
      const maxLimits = `max: ${item.max_warning_limit || item.whv || '-'} / ${item.max_alarm_limit || item.ahv || '-'}`;

      const isActive = item.is_active !== false && item.is_active !== 'false' && item.is_active !== 0 && item.is_active !== '0';

      const parsersBadge = item.target_parsers && String(item.target_parsers).trim()
        ? `<div style="margin-top: 4px; display: flex; flex-wrap: wrap; gap: 3px;">${String(item.target_parsers).split(',').map(p => `<span class="badge" style="background: rgba(0, 212, 255, 0.15); color: #00d4ff; font-size: 0.7rem; padding: 1px 5px;">${p.trim()}</span>`).join('')}</div>`
        : `<div style="margin-top: 3px;"><small class="text-muted" style="font-size: 0.72rem;">Semua Parser (Global)</small></div>`;

      const matchBadge = item.match_mode === 'exact'
        ? `<span class="badge" style="background: rgba(255, 170, 0, 0.15); color: #ffaa00; font-size: 0.68rem; margin-left: 5px;">Exact</span>`
        : `<span class="badge" style="background: rgba(0, 255, 136, 0.15); color: #00ff88; font-size: 0.68rem; margin-left: 5px;">Contains</span>`;

      tr.id = `limitation-row-${item.id}`;

      tr.innerHTML = `
        <td style="${!isActive ? 'opacity: 0.6;' : ''}">
          <strong>${item.name}</strong>${matchBadge}
          <span id="limitation-status-badge-${item.id}">
            ${window.getLimitationStatusBadgeHtml ? window.getLimitationStatusBadgeHtml(isActive) : ''}
          </span>
          ${parsersBadge}
        </td>
        <td style="${!isActive ? 'opacity: 0.6;' : ''}"><span class="badge badge-info">${item.sup_category || 'All'}</span></td>
        <td style="${!isActive ? 'opacity: 0.6;' : ''}">${item.value_type || 'numeric'}</td>
        <td style="font-size: 0.85rem; ${!isActive ? 'opacity: 0.6;' : ''}">
          <div><small class="text-muted">Expected:</small> ${item.expected_value || '-'}</div>
          <div class="text-warning">${minLimits}</div>
          <div class="text-danger">${maxLimits}</div>
        </td>
        <td>
          <div class="action-buttons" style="display: flex; gap: 6px; align-items: center;">
            <span id="limitation-toggle-btn-${item.id}">
              ${window.getLimitationActionBtnHtml ? window.getLimitationActionBtnHtml(item.id, isActive) : ''}
            </span>
            <button class="btn-edit" onclick="editConfig('limitation', '${item.id}')" title="Edit"><i class="fas fa-edit"></i></button>
            <button class="btn-delete" onclick="deleteConfigData('limitation', '${item.id}')" title="Delete"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      `;
    } else if (tab === 'authentication') {
      const equipt = (equipmentData || []).find(e => String(e.id) === String(item.equipt_id));
      const equiptName = equipt ? equipt.name : (item.equipt_id ? `ID: ${item.equipt_id}` : '<span class="text-muted">Global</span>');

      tr.innerHTML = `
        <td><code style="color: #00d4ff; font-weight: 600; font-size: 0.82rem;">${item.id}</code></td>
        <td><strong>${item.name}</strong></td>
        <td><code>${item.ip_address}</code></td>
        <td>
          <span class="badge badge-outline">${equiptName}</span>
          ${item.equipt_id ? `<br><small class="text-muted" style="font-size: 0.72rem;">Eq ID: ${item.equipt_id}</small>` : ''}
        </td>
        <td>
          <div class="action-buttons">
            <button class="btn-edit" onclick="editConfig('authentication', '${item.id}')" title="Edit"><i class="fas fa-edit"></i></button>
            <button class="btn-delete" onclick="deleteConfigData('authentication', '${item.id}')" title="Delete"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      `;
    } else if (tab === 'parsing') {
      tr.innerHTML = `
        <td><strong>${item.name}</strong></td>
        <td><span class="badge badge-secondary">${item.category}</span></td>
        <td style="max-width: 250px; white-space: normal;">${item.description || '-'}</td>
        <td style="max-width: 250px; white-space: normal;">${item.how_to_use || '-'}</td>
        <td><code>${item.files || '-'}</code></td>
        <td>
          <div class="action-buttons">
            <button class="btn-edit" onclick="editConfig('parsing', '${item.id}')" title="Edit"><i class="fas fa-edit"></i></button>
            <button class="btn-delete" onclick="deleteConfigData('parsing', '${item.id}')" title="Delete"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      `;
    } else if (tab === 'sup-category') {
      tr.innerHTML = `
        <td><strong>${item.category}</strong></td>
        <td>${(item.sub_categories || []).map(s => `<span class="badge badge-outline">${s}</span>`).join(' ')}</td>
        <td>
          <div class="action-buttons">
            <button class="btn-edit" onclick="editConfig('sup-category', '${item.id || item.category}')" title="Edit"><i class="fas fa-edit"></i></button>
            <button class="btn-delete" onclick="deleteConfigData('sup-category', '${item.id || item.category}')" title="Delete"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      `;
    } else if (tab === 'category') {
      tr.innerHTML = `
        <td><strong>${item}</strong></td>
        <td><span class="badge badge-success">System Fixed</span></td>
      `;
    }

    tbody.appendChild(tr);
  });

  if (tbody.children.length === 0) {
    const colSpan = tab === 'limitation' ? 5 : (tab === 'parsing' ? 6 : (tab === 'authentication' ? 4 : 3));
    tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-state text-muted" style="text-align: center; padding: 24px; color: var(--text-secondary);"><i class="fas fa-search" style="margin-right: 6px; opacity: 0.6;"></i>Tidak ada data yang sesuai</td></tr>`;
  }
}

window.showAddConfigModal = function (type) {
  if (type === 'authentication') {
    if (typeof window.showAddDataSourceForm === 'function') {
      window.showAddDataSourceForm('');
      return;
    }
  }

  const modal = document.getElementById('configModal');
  const form = document.getElementById('configForm');
  const title = document.getElementById('configModalTitle');
  const container = document.getElementById('configFieldsContainer');

  form.reset();
  const prefix = typeof getAirportPrefix === 'function' ? getAirportPrefix() : 'cfg_';
  const newId = typeof generateUniqueCode === 'function' ? prefix + generateUniqueCode(8) : prefix + Date.now();
  document.getElementById('configId').value = newId;
  document.getElementById('configType').value = type;
  document.getElementById('configMode').value = 'add';

  title.innerHTML = `<i class="fas fa-plus"></i> Add New ${type.charAt(0).toUpperCase() + type.slice(1)}`;

  renderConfigFields(type, null, container);
  modal.classList.remove('hidden');
}

window.editConfig = async function (type, id) {
  try {
    const endpoint = `/api/config/${pluralMap[type] || `${type}s`}`;
    const res = await fetch(endpoint, { headers: getAuthHeaders() });
    const list = await res.json();
    const item = Array.isArray(list) ? list.find(i => i.id == id || (type === 'sup-category' && i.category == id)) : list;

    if (!item) return showToast('Item not found', 'error');

    if (type === 'authentication') {
      if (typeof window.showAddDataSourceForm === 'function') {
        window.showAddDataSourceForm(item.equipt_id || '', item);
        return;
      }
    }

    const modal = document.getElementById('configModal');
    const title = document.getElementById('configModalTitle');
    const container = document.getElementById('configFieldsContainer');

    document.getElementById('configId').value = id;
    document.getElementById('configType').value = type;
    document.getElementById('configMode').value = 'edit';

    title.innerHTML = `<i class="fas fa-edit"></i> Edit ${type.charAt(0).toUpperCase() + type.slice(1)}`;

    renderConfigFields(type, item, container);
    modal.classList.remove('hidden');
  } catch (err) {
    showToast('Error fetching item details', 'error');
  }
}

window.renderConfigFields = function (type, item, container) {
  container.innerHTML = '';

  if (type === 'limitation') {
    const categoriesHtml = ['Communication', 'Navigation', 'Surveillance', 'Data Processing', 'Support']
      .map(c => `<option value="${c}" ${item?.category === c ? 'selected' : ''}>${c}</option>`).join('');

    const curNorm = String(item?.normal_value != null && item?.normal_value !== '' ? item?.normal_value : (item?.expected_value || '')).trim().toLowerCase();
    const curWarn = String(item?.warning_value || '').trim().toLowerCase();
    const curAlarm = String(item?.alarm_value || '').trim().toLowerCase();

    const isNormTrue = (curNorm === 'true' || curNorm === '1' || curNorm === 'aktif');
    const isNormFalse = (curNorm === 'false' || curNorm === '0' || curNorm === 'mati' || curNorm === 'tidak aktif');
    const isWarnTrue = (curWarn === 'true' || curWarn === '1' || curWarn === 'aktif');
    const isWarnFalse = (curWarn === 'false' || curWarn === '0' || curWarn === 'mati' || curWarn === 'tidak aktif');
    const isAlarmTrue = (curAlarm === 'true' || curAlarm === '1' || curAlarm === 'aktif');
    const isAlarmFalse = (curAlarm === 'false' || curAlarm === '0' || curAlarm === 'mati' || curAlarm === 'tidak aktif');

    const isBool = item?.value_type === 'boolean';
    const isString = item?.value_type === 'string' || item?.value_type === 'state';
    const isNumeric = !isBool && !isString;
    const isItemActive = item ? (item.is_active !== false && item.is_active !== 'false' && item.is_active !== 0 && item.is_active !== '0') : true;

    container.innerHTML = `
      <div class="limitation-form-grid">
        <!-- Kolom Kiri: Konfigurasi Parameter & Scope -->
        <div class="limitation-card-panel">
          <h4 style="margin: 0 0 14px 0; color: #00d4ff; font-size: 0.95rem; display: flex; align-items: center; gap: 8px;">
            <i class="fas fa-sliders-h"></i> Parameter & Scope
          </h4>

          <!-- Row 1: Parameter Name & Matching Rule -->
          <div class="form-row-ux" style="margin-bottom: 12px; gap: 12px;">
            <div class="form-group-ux" style="flex: 1.2;">
              <label style="font-size: 0.82rem; font-weight: 600;">Parameter / Label Name <span style="color:#ff3355">*</span></label>
              <input type="text" name="name" value="${item?.name || ''}" required placeholder="Cth: TX, Temperature, Status">
              <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Label yang tampil di popup/dashboard</small>
            </div>
            <div class="form-group-ux" style="flex: 1;">
              <label style="font-size: 0.82rem; font-weight: 600;">Matching Rule</label>
              <select name="match_mode">
                <option value="contains" ${item?.match_mode !== 'exact' ? 'selected' : ''}>Mengandung Kata (Contains)</option>
                <option value="exact" ${item?.match_mode === 'exact' ? 'selected' : ''}>Sama Persis (Exact Match)</option>
              </select>
              <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Aturan pencocokan nama</small>
            </div>
          </div>

          <!-- Row 2: Category Scope (Baris Penuh) -->
          <div class="form-group-ux" style="margin-bottom: 12px;">
            <label style="font-size: 0.82rem; font-weight: 600;">Category (Grouping)</label>
            <select name="category" required onchange="window.updateSubCategoryBadges(this.value)">
              <option value="All" ${!item || item?.category === 'All' ? 'selected' : ''}>Semua Kategori (Global / All)</option>
              ${categoriesHtml}
            </select>
          </div>

          <!-- Row 3: Sub-Category Scope (Baris Penuh Terpisah Rapi) -->
          <div style="margin-bottom: 14px; background: rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; width: 100%; box-sizing: border-box;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
              <span style="font-size: 0.82rem; font-weight: 600; color: #cbd5e1;">Sub-Category Scope</span>
              <span id="subCatSelectionSummary" style="font-size: 0.72rem; color: #00ff88; font-weight: 600;">
                Semua Sub-Kategori
              </span>
            </div>
            <div style="display: flex; gap: 6px; margin-bottom: 8px;">
              <button type="button" class="btn btn-secondary btn-xs" style="padding: 2px 8px; font-size: 0.72rem;" onclick="window.toggleAllSubCats(true)">Pilih Semua</button>
              <button type="button" class="btn btn-secondary btn-xs" style="padding: 2px 8px; font-size: 0.72rem;" onclick="window.toggleAllSubCats(false)">Bersihkan</button>
            </div>
            <div id="modalSubCatContainer" class="target-parsers-list" style="max-height: 90px; overflow-y: auto; padding: 6px; background: rgba(0,0,0,0.3); border-radius: 6px; border: 1px solid rgba(255,255,255,0.06); display: flex; flex-wrap: wrap; gap: 6px;">
              <small class="text-muted" style="padding: 4px;">Memuat sub-kategori...</small>
            </div>
            <input type="hidden" name="sup_category" id="modalSubCatHidden" value="${item?.sup_category || 'All'}">
          </div>

          <!-- Row 4: Value Type & Status Action Selection -->
          <div class="form-row-ux" style="margin-bottom: 6px; gap: 12px;">
            <div class="form-group-ux" style="flex: 1.2;">
              <label style="font-size: 0.82rem; font-weight: 600;">Value Type</label>
              <select name="value_type" id="modalValueTypeSelect" required onchange="window.toggleLimitationValueType(this.value)">
                <option value="numeric" ${item?.value_type === 'numeric' || (!item?.value_type && !isBool && !isString) ? 'selected' : ''}>Numeric Range (Angka)</option>
                <option value="percent" ${item?.value_type === 'percent' ? 'selected' : ''}>Percentage (%)</option>
                <option value="boolean" ${isBool ? 'selected' : ''}>Boolean (True / False / 1 / 0)</option>
                <option value="string" ${isString ? 'selected' : ''}>State / Label Text (e.g. TX 1, TX 2)</option>
              </select>
              <small class="text-muted" style="font-size: 0.7rem; margin-top: 4px; display: block;">Aturan batas di kolom kanan</small>
            </div>
            <div class="form-group-ux" style="flex: 1;">
              <label style="font-size: 0.82rem; font-weight: 600;">Status Action</label>
              <select name="is_active" id="modalLimitationActiveSelect">
                <option value="true" ${isItemActive ? 'selected' : ''}>Aktif (Active / Berfungsi)</option>
                <option value="false" ${!isItemActive ? 'selected' : ''}>Nonaktif (Inactive / Mati)</option>
              </select>
              <small class="text-muted" style="font-size: 0.7rem; margin-top: 4px; display: block;">Jika nonaktif, alarm diabaikan</small>
            </div>
          </div>
        </div>

        <!-- Kolom Kanan: Target Parsers Checklist & Aturan Kondisi Nilai -->
        <div class="limitation-card-panel">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <h4 style="margin: 0; color: #00d4ff; font-size: 0.95rem; display: flex; align-items: center; gap: 8px;">
              <i class="fas fa-microchip"></i> Target Parsers
            </h4>
            <span id="parserSelectionSummary" style="font-size: 0.75rem; color: #00ff88; font-weight: 600;">
              Berlaku untuk SEMUA Parser
            </span>
          </div>

          <!-- Search & Bulk Selection Bar -->
          <div class="parser-search-bar" style="margin-bottom: 8px;">
            <i class="fas fa-search" style="color: var(--text-secondary); font-size: 0.8rem;"></i>
            <input type="text" id="searchTargetParsers" placeholder="Cari parser..." class="parser-search-input" oninput="window.filterTargetParsers(this.value)">
            <button type="button" class="btn btn-secondary btn-xs" style="padding: 4px 8px; font-size: 0.72rem; white-space: nowrap;" onclick="window.toggleAllParsers(true)">Pilih Semua</button>
            <button type="button" class="btn btn-secondary btn-xs" style="padding: 4px 8px; font-size: 0.72rem; white-space: nowrap;" onclick="window.toggleAllParsers(false)">Bersihkan</button>
          </div>

          <!-- Target Parsers Checklist Container -->
          <div id="targetParsersContainer" class="target-parsers-list" style="margin-bottom: 12px; max-height: 120px; overflow-y: auto;">
            <small class="text-muted" style="padding: 6px;">Memuat daftar parser...</small>
          </div>
          <input type="hidden" name="target_parsers" id="targetParsersHidden" value="${item?.target_parsers ? (Array.isArray(item.target_parsers) ? item.target_parsers.join(',') : item.target_parsers) : ''}">

          <!-- OPSI A: Aturan Kondisi Boolean (di sebelah kanan) -->
          <div id="booleanLimitationPanel" style="display: ${isBool ? 'block' : 'none'}; background: rgba(0,212,255,0.04); border: 1px solid rgba(0,212,255,0.15); border-radius: 8px; padding: 12px; margin-top: 4px;">
            <h5 style="margin: 0 0 10px 0; font-size: 0.82rem; color: #00d4ff; display: flex; align-items: center; gap: 6px;">
              <i class="fas fa-toggle-on"></i> Aturan Kondisi Boolean
            </h5>
            
            <div class="form-group-ux" style="margin-bottom: 10px;">
              <label style="font-size: 0.8rem; font-weight: 600; color: #00ff88;">
                <i class="fas fa-check-circle"></i> Normal Value (Kondisi Aman - Hijau)
              </label>
              <select name="normal_value_bool" style="background: #0a1628; color: #00ff88; border: 1px solid rgba(0,255,136,0.4); border-radius: 6px; padding: 7px 10px; font-weight: 500; width: 100%;">
                <option value="">-- Tidak Diatur --</option>
                <option value="true" ${isNormTrue ? 'selected' : ''}>True / 1 / Aktif (Hijau)</option>
                <option value="false" ${isNormFalse ? 'selected' : ''}>False / 0 / Mati (Hijau)</option>
              </select>
              <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Pilih kondisi yang dianggap aman/normal</small>
            </div>

            <div class="form-row-ux" style="gap: 10px;">
              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; font-weight: 600; color: #ffcc00;">
                  <i class="fas fa-exclamation-triangle"></i> Warning Value (Kuning)
                </label>
                <select name="warning_value_bool" style="background: #0a1628; color: #ffcc00; border: 1px solid rgba(255,204,0,0.4); border-radius: 6px; padding: 7px 10px; font-weight: 500; width: 100%;">
                  <option value="">-- Tanpa Warning --</option>
                  <option value="true" ${isWarnTrue ? 'selected' : ''}>True / 1 / Aktif (Kuning)</option>
                  <option value="false" ${isWarnFalse ? 'selected' : ''}>False / 0 / Mati (Kuning)</option>
                </select>
                <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Opsional</small>
              </div>

              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; font-weight: 600; color: #ff3355;">
                  <i class="fas fa-bell"></i> Alarm Value (Merah)
                </label>
                <select name="alarm_value_bool" style="background: #0a1628; color: #ff3355; border: 1px solid rgba(255,51,85,0.4); border-radius: 6px; padding: 7px 10px; font-weight: 500; width: 100%;">
                  <option value="">-- Tanpa Alarm --</option>
                  <option value="true" ${isAlarmTrue ? 'selected' : ''}>True / 1 / Aktif (Merah)</option>
                  <option value="false" ${isAlarmFalse ? 'selected' : ''}>False / 0 / Mati (Merah)</option>
                </select>
                <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Opsional</small>
              </div>
            </div>
          </div>

          <!-- OPSI B: State / Label Text Input (di sebelah kanan) -->
          <div id="stringLimitationPanel" style="display: ${isString ? 'block' : 'none'}; background: rgba(0,212,255,0.04); border: 1px solid rgba(0,212,255,0.15); border-radius: 8px; padding: 12px; margin-top: 4px;">
            <h5 style="margin: 0 0 10px 0; font-size: 0.82rem; color: #00d4ff; display: flex; align-items: center; gap: 6px;">
              <i class="fas fa-tag"></i> Aturan Nilai Teks / State
            </h5>

            <div class="form-group-ux" style="margin-bottom: 10px;">
              <label style="font-size: 0.8rem; font-weight: 600; color: #00ff88;">
                <i class="fas fa-check-circle"></i> Normal Value (Kondisi Aman - Hijau)
              </label>
              <input type="text" name="normal_value_str" value="${item?.normal_value || item?.expected_value || ''}" placeholder="Cth: TX 1, Normal, Active">
              <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Nilai teks saat alat beroperasi normal</small>
            </div>

            <div class="form-row-ux" style="gap: 10px;">
              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; font-weight: 600; color: #ffcc00;">
                  <i class="fas fa-exclamation-triangle"></i> Warning Value (Kuning)
                </label>
                <input type="text" name="warning_value_str" value="${item?.warning_value || ''}" placeholder="Cth: TX 2, Transfer">
                <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Opsional</small>
              </div>

              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; font-weight: 600; color: #ff3355;">
                  <i class="fas fa-bell"></i> Alarm Value (Merah)
                </label>
                <input type="text" name="alarm_value_str" value="${item?.alarm_value || ''}" placeholder="Cth: -, Shutdown, Error">
                <small class="text-muted" style="font-size: 0.7rem; margin-top: 3px; display: block;">Opsional</small>
              </div>
            </div>
          </div>

          <!-- OPSI C: Ambang Batas (Numeric Threshold Limits di sebelah kanan) -->
          <div id="numericThresholdsPanel" style="display: ${isNumeric ? 'block' : 'none'}; margin-top: 4px;">
            <h4 style="margin: 0 0 10px 0; color: #00d4ff; font-size: 0.95rem; display: flex; align-items: center; gap: 8px;">
              <i class="fas fa-exclamation-triangle"></i> Ambang Batas (Numeric Thresholds)
            </h4>

            <div class="form-row-ux" style="margin-bottom: 8px; gap: 10px;">
              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; color: #ff3355;"><i class="fas fa-bell"></i> Min. Alarm Limit</label>
                <input type="number" step="any" name="min_alarm_limit" value="${item?.min_alarm_limit || item?.alv || ''}" placeholder="Min Alarm">
              </div>
              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; color: #ffcc00;"><i class="fas fa-exclamation-circle"></i> Min. Warning Limit</label>
                <input type="number" step="any" name="min_warning_limit" value="${item?.min_warning_limit || item?.wlv || ''}" placeholder="Min Warning">
              </div>
            </div>

            <div class="form-row-ux" style="gap: 10px;">
              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; color: #ffcc00;"><i class="fas fa-exclamation-circle"></i> Max. Warning Limit</label>
                <input type="number" step="any" name="max_warning_limit" value="${item?.max_warning_limit || item?.whv || ''}" placeholder="Max Warning">
              </div>
              <div class="form-group-ux" style="flex: 1;">
                <label style="font-size: 0.8rem; color: #ff3355;"><i class="fas fa-bell"></i> Max. Alarm Limit</label>
                <input type="number" step="any" name="max_alarm_limit" value="${item?.max_alarm_limit || item?.ahv || ''}" placeholder="Max Alarm">
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const initialCategory = item?.category || 'All';
    setTimeout(async () => {
      await window.updateSubCategoryBadges(initialCategory, item?.sup_category || 'All');

      // Populate Target Parsers checkboxes
      try {
        const pRes = await fetch('/api/config/parsings', { headers: getAuthHeaders() });
        const pList = await pRes.json();
        const pContainer = document.getElementById('targetParsersContainer');
        if (pContainer && Array.isArray(pList)) {
          const selectedParsers = (item?.target_parsers ? (Array.isArray(item.target_parsers) ? item.target_parsers : String(item.target_parsers).split(',')) : []).map(s => String(s).trim());

          pContainer.innerHTML = pList.map(p => {
            const isChecked = selectedParsers.includes(p.id) ? 'checked' : '';
            const isSelectedClass = isChecked ? 'selected' : '';
            const searchTerms = `${p.name || ''} ${p.id || ''} ${p.category || ''}`.toLowerCase();
            return `
              <label class="target-parser-badge ${isSelectedClass}" data-search="${searchTerms}" onclick="window.handleParserBadgeClick(event, this)">
                <input type="checkbox" class="target-parser-cb" value="${p.id}" ${isChecked} onchange="window.updateTargetParsersHidden()">
                <span class="badge-title" style="font-weight: 500;">${p.name || p.id}</span>
                <span class="badge-cat">(${p.category || 'General'})</span>
              </label>
            `;
          }).join('');

          window.updateTargetParsersHidden();
        }
      } catch (err) {
        console.warn('Failed to load parsers for limitation:', err);
      }
    }, 50);

  } else if (type === 'authentication') {
    container.innerHTML = `
      <div class="form-row-ux">
        <div class="form-group-ux">
          <label>Component Name</label>
          <input type="text" name="name" value="${item?.name || ''}" required>
        </div>
        <div class="form-group-ux">
          <label>Parsing ID</label>
          <input type="text" name="parsing_id" value="${item?.parsing_id || ''}" placeholder="e.g. vhf_t6tv">
        </div>
      </div>
      <div class="form-row-ux">
        <div class="form-group-ux">
          <label>IP Address</label>
          <input type="text" name="ip_address" value="${item?.ip_address || ''}" placeholder="192.168.x.x">
        </div>
        <div class="form-group-ux">
          <label>Multicast IP</label>
          <input type="text" name="multicast_ip" value="${item?.multicast_ip || ''}" placeholder="239.x.x.x">
        </div>
      </div>
      <div class="form-row-ux">
        <div class="form-group-ux">
          <label>TCP Port</label>
          <input type="number" name="tcp_port" value="${item?.tcp_port || ''}">
        </div>
        <div class="form-group-ux">
          <label>UDP / Multicast Port</label>
          <input type="number" name="udp_port" value="${item?.udp_port || item?.multicast_port || ''}">
        </div>
      </div>
      <div class="form-row-ux">
        <div class="form-group-ux">
          <label>SNMP Port</label>
          <input type="number" name="snmp_port" value="${item?.snmp_port || ''}" placeholder="161">
        </div>
        <div class="form-group-ux">
          <label>SNMP Version</label>
          <input type="text" name="snmp_version" value="${item?.snmp_version || ''}" placeholder="2c">
        </div>
      </div>
      <div class="form-row-ux">
        <div class="form-group-ux">
          <label>Username / Community</label>
          <input type="text" name="username" value="${item?.username || item?.community || ''}">
        </div>
        <div class="form-group-ux">
          <label>Password</label>
          <input type="text" name="password" value="${item?.password || ''}">
        </div>
      </div>
      <div class="form-row-ux">
        <div class="form-group-ux">
          <label>Latitude</label>
          <input type="number" step="any" name="latitude" value="${item?.latitude || item?.lat || ''}">
        </div>
        <div class="form-group-ux">
          <label>Longitude</label>
          <input type="number" step="any" name="longitude" value="${item?.longitude || item?.lon || ''}">
        </div>
      </div>
      <div class="form-row-ux">
        <div class="form-group-ux">
          <label>SAC (Asterix)</label>
          <input type="number" name="sac" value="${item?.sac || ''}">
        </div>
        <div class="form-group-ux">
          <label>SIC (Asterix)</label>
          <input type="number" name="sic" value="${item?.sic || ''}">
        </div>
      </div>
      <div class="form-group-ux">
        <label>Extra Config (JSON format)</label>
        <textarea name="extra_config" rows="3" placeholder='{"key": "value"}'>${item?.extra_config ? (typeof item.extra_config === 'object' ? JSON.stringify(item.extra_config) : item.extra_config) : ''}</textarea>
      </div>
    `;
  } else if (type === 'sup-category') {
    const list = ['Communication', 'Navigation', 'Surveillance', 'Data Processing', 'Support'];
    const options = list.map(c => `<option value="${c}" ${item?.category === c ? 'selected' : ''}>${c}</option>`).join('');

    container.innerHTML = `
      <div class="form-group-ux">
        <label>Main Category</label>
        <select name="category" ${item ? 'disabled' : ''}>
          ${options}
        </select>
      </div>
      <div class="form-group-ux">
        <label>Sub Categories (Comma separated)</label>
        <textarea name="sub_categories_raw" rows="3" placeholder="VHF A/G, VSCS, HF...">${(item?.sub_categories || []).join(', ')}</textarea>
      </div>
    `;
  } else if (type === 'parsing') {
    container.innerHTML = `
      <div class="form-group-ux">
        <label>Parsing Template Name</label>
        <input type="text" name="name" value="${item?.name || ''}" required placeholder="e.g. DVOR MARU 220">
      </div>
      <div class="form-group-ux">
        <label>Category</label>
        <select name="category" required>
          <option value="Communication" ${item?.category === 'Communication' ? 'selected' : ''}>Communication</option>
          <option value="Navigation" ${item?.category === 'Navigation' ? 'selected' : ''}>Navigation</option>
          <option value="Surveillance" ${item?.category === 'Surveillance' ? 'selected' : ''}>Surveillance</option>
          <option value="Data Processing" ${item?.category === 'Data Processing' ? 'selected' : ''}>Data Processing</option>
          <option value="Support" ${item?.category === 'Support' ? 'selected' : ''}>Support</option>
        </select>
      </div>
      <div class="form-group-ux">
        <label>Parser File Path</label>
        <div style="display: flex; gap: 8px;">
          <input type="text" name="files" value="${item?.files || ''}" required placeholder="/src/parsers/name.js" style="flex: 1;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.openFilePicker('files')" title="Pilih File dari Folder">
            <i class="fas fa-folder-open"></i> Browse
          </button>
        </div>
      </div>
      <div class="form-group-ux">
        <label>Keterangan (Description)</label>
        <textarea name="description" rows="3" placeholder="Penjelasan singkat mengenai parser ini...">${item?.description || ''}</textarea>
      </div>
      <div class="form-group-ux">
        <label>Cara Menggunakan (How to Use)</label>
        <textarea name="how_to_use" rows="3" placeholder="Langkah-langkah atau panduan menggunakan parser ini...">${item?.how_to_use || ''}</textarea>
      </div>

    `;
  }
}

window.handleConfigSubmit = async function (e) {
  e.preventDefault();
  const formData = new FormData(e.target);
  const type = formData.get('configType');
  const id = formData.get('configId');
  const mode = formData.get('configMode');
  const data = Object.fromEntries(formData.entries());

  if (type === 'sup-category') {
    data.sub_categories = (data.sub_categories_raw || '').split(',').map(s => s.trim()).filter(s => s);
  }

  if (type === 'limitation') {
    // Explicitly grab all checked parsers directly from DOM
    const checkedParsers = Array.from(document.querySelectorAll('.target-parser-cb:checked')).map(cb => cb.value);
    data.target_parsers = checkedParsers;

    // Map boolean or string inputs to normal_value, warning_value, alarm_value
    const valType = data.value_type;
    if (valType === 'boolean') {
      data.normal_value = data.normal_value_bool || '';
      data.warning_value = data.warning_value_bool || '';
      data.alarm_value = data.alarm_value_bool || '';
      data.expected_value = data.normal_value_bool || '';
    } else if (valType === 'string' || valType === 'state') {
      data.normal_value = (data.normal_value_str || '').trim();
      data.warning_value = (data.warning_value_str || '').trim();
      data.alarm_value = (data.alarm_value_str || '').trim();
      data.expected_value = data.normal_value;
    }

    // Clean up temporary form fields
    delete data.normal_value_bool;
    delete data.warning_value_bool;
    delete data.alarm_value_bool;
    delete data.normal_value_str;
    delete data.warning_value_str;
    delete data.alarm_value_str;

    if (data.is_active !== undefined) {
      data.is_active = (data.is_active === 'true' || data.is_active === true || data.is_active === '1' || data.is_active === 1);
    }

    // Sanitize numeric inputs (convert empty string to null)
    ['min_alarm_limit', 'min_warning_limit', 'max_warning_limit', 'max_alarm_limit'].forEach(f => {
      if (data[f] === '' || data[f] === undefined) data[f] = null;
    });
  }

  try {
    const pathType = pluralMap[type] || (type + 's');
    const endpoint = `/api/config/${pathType}`;
    const method = mode === 'edit' ? 'PUT' : 'POST';
    const url = mode === 'edit' ? `${endpoint}/${id}` : endpoint;

    const res = await fetch(url, {
      method,
      headers: getAuthHeaders(),
      body: JSON.stringify(data)
    });

    if (res.ok) {
      document.getElementById('configModal').classList.add('hidden');
      showToast(`Konfigurasi ${type} berhasil disimpan!`, 'success');
      loadConfigData(type);
      if (typeof window.loadLimitations === 'function') {
        window.loadLimitations();
      }
    } else {
      const err = await res.json().catch(() => ({}));
      showToast(`Gagal menyimpan: ${err.message || res.statusText || 'Operation failed'}`, 'error');
    }
  } catch (err) {
    showToast(`Error: ${err.message}`, 'error');
  }
}

window.deleteConfigData = async function (type, id) {
  const confirmed = await showConfirm(
    'Hapus Konfigurasi?',
    'Are you sure you want to delete this configuration?',
    { type: 'danger', confirmText: 'Hapus' }
  );
  if (!confirmed) return;

  try {
    const pathType = pluralMap[type] || (type + 's');
    const endpoint = `/api/config/${pathType}/${id}`;
    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });

    if (res.ok) {
      loadConfigData(type);
    } else {
      showToast('Delete failed', 'error');
    }
  } catch (err) {
    showToast('Delete failed', 'error');
  }
}

window.getLimitationActionBtnHtml = function (id, isActive) {
  if (isActive) {
    return `<button type="button" class="btn btn-xs btn-limitation-toggle" style="background: rgba(0, 255, 136, 0.15); color: #00ff88; border: 1px solid rgba(0, 255, 136, 0.4); border-radius: 4px; padding: 4px 9px; font-size: 0.72rem; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;" onclick="window.toggleLimitationActive(event, '${id}', false)" title="Status saat ini AKTIF. Klik untuk menonaktifkan"><i class="fas fa-power-off"></i> Aktif</button>`;
  } else {
    return `<button type="button" class="btn btn-xs btn-limitation-toggle" style="background: rgba(255, 51, 85, 0.15); color: #ff3355; border: 1px solid rgba(255, 51, 85, 0.4); border-radius: 4px; padding: 4px 9px; font-size: 0.72rem; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;" onclick="window.toggleLimitationActive(event, '${id}', true)" title="Status saat ini NONAKTIF. Klik untuk mengaktifkan"><i class="fas fa-power-off"></i> Nonaktif</button>`;
  }
};

window.getLimitationStatusBadgeHtml = function (isActive) {
  if (isActive) {
    return `<span class="badge" style="background: rgba(0, 255, 136, 0.15); color: #00ff88; font-size: 0.68rem; margin-left: 5px;"><i class="fas fa-check-circle" style="font-size: 0.65rem;"></i> Active</span>`;
  } else {
    return `<span class="badge" style="background: rgba(255, 51, 85, 0.15); color: #ff3355; font-size: 0.68rem; margin-left: 5px;"><i class="fas fa-ban" style="font-size: 0.65rem;"></i> Inactive</span>`;
  }
};

window.toggleLimitationActive = async function (e, id, targetState) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }

  const newState = !!targetState;

  // 1. Instant in-place DOM update (NO scroll jump, NO page reload!)
  const btnContainer = document.getElementById(`limitation-toggle-btn-${id}`);
  const badgeContainer = document.getElementById(`limitation-status-badge-${id}`);
  const rowEl = document.getElementById(`limitation-row-${id}`);

  if (btnContainer) {
    btnContainer.innerHTML = window.getLimitationActionBtnHtml(id, newState);
  }
  if (badgeContainer) {
    badgeContainer.innerHTML = window.getLimitationStatusBadgeHtml(newState);
  }
  if (rowEl) {
    const tds = rowEl.querySelectorAll('td');
    tds.forEach((td, idx) => {
      if (idx < tds.length - 1) {
        td.style.opacity = newState ? '1' : '0.6';
      }
    });
  }

  // 2. Update memory caches immediately
  if (Array.isArray(configLimitationCache)) {
    const item = configLimitationCache.find(x => String(x.id) === String(id));
    if (item) item.is_active = newState;
  }
  if (typeof window.limitationsCache !== 'undefined' && Array.isArray(window.limitationsCache)) {
    const item = window.limitationsCache.find(x => String(x.id) === String(id));
    if (item) item.is_active = newState;
  }

  // 3. Persist to server in background
  try {
    const existing = Array.isArray(configLimitationCache) ? configLimitationCache.find(x => String(x.id) === String(id)) : null;
    const payload = existing ? { ...existing, is_active: newState } : { is_active: newState };

    const res = await fetch(`/api/config/limitations/${id}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      showToast(`Status limitasi berhasil diubah menjadi: ${newState ? 'Aktif' : 'Nonaktif'}`, 'success');
      // Silently sync global limitation cache without re-rendering the DOM table
      if (typeof window.loadLimitations === 'function') {
        window.loadLimitations();
      }
    } else {
      const err = await res.json().catch(() => ({}));
      showToast(`Gagal mengubah status: ${err.message || 'Error'}`, 'error');
      // Revert if error
      if (btnContainer) btnContainer.innerHTML = window.getLimitationActionBtnHtml(id, !newState);
      if (badgeContainer) badgeContainer.innerHTML = window.getLimitationStatusBadgeHtml(!newState);
    }
  } catch (err) {
    showToast(`Error: ${err.message}`, 'error');
    if (btnContainer) btnContainer.innerHTML = window.getLimitationActionBtnHtml(id, !newState);
    if (badgeContainer) badgeContainer.innerHTML = window.getLimitationStatusBadgeHtml(!newState);
  }
};

window.handleParserBadgeClick = function (e, badgeEl) {
  if (e.target.tagName.toLowerCase() === 'input') return;
  e.preventDefault();
  const cb = badgeEl.querySelector('.target-parser-cb');
  if (cb) {
    cb.checked = !cb.checked;
    window.updateTargetParsersHidden();
  }
};

window.filterTargetParsers = function (query) {
  const q = String(query || '').trim().toLowerCase();
  const badges = document.querySelectorAll('#targetParsersContainer .target-parser-badge');
  badges.forEach(badge => {
    const searchTerms = badge.getAttribute('data-search') || '';
    if (!q || searchTerms.includes(q)) {
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  });
};

window.toggleAllParsers = function (select) {
  const visibleBadges = document.querySelectorAll('#targetParsersContainer .target-parser-badge');
  visibleBadges.forEach(badge => {
    if (badge.style.display !== 'none') {
      const cb = badge.querySelector('.target-parser-cb');
      if (cb) cb.checked = !!select;
    }
  });
  window.updateTargetParsersHidden();
};

window.sortBadgesToTop = function (containerEl) {
  if (!containerEl) return;
  const badges = Array.from(containerEl.children);
  if (badges.length <= 1) return;

  badges.sort((a, b) => {
    const aCb = a.querySelector('input[type="checkbox"]');
    const bCb = b.querySelector('input[type="checkbox"]');
    const aChecked = aCb && aCb.checked ? 1 : 0;
    const bChecked = bCb && bCb.checked ? 1 : 0;
    if (bChecked !== aChecked) {
      return bChecked - aChecked; // Checked (1) floats before Unchecked (0)
    }
    // Keep original relative alphabetical order
    const aText = (a.innerText || '').trim().toLowerCase();
    const bText = (b.innerText || '').trim().toLowerCase();
    return aText.localeCompare(bText);
  });

  badges.forEach(badge => containerEl.appendChild(badge));
};

window.updateTargetParsersHidden = function () {
  const container = document.getElementById('targetParsersContainer');
  const allBadges = document.querySelectorAll('#targetParsersContainer .target-parser-badge');
  allBadges.forEach(badge => {
    const cb = badge.querySelector('.target-parser-cb');
    if (cb && cb.checked) {
      badge.classList.add('selected');
    } else {
      badge.classList.remove('selected');
    }
  });

  // Urutkan parser yang diceklis ke posisi paling atas
  if (container) window.sortBadgesToTop(container);

  const cbs = document.querySelectorAll('.target-parser-cb:checked');
  const vals = Array.from(cbs).map(cb => cb.value);
  const hiddenInput = document.getElementById('targetParsersHidden');
  if (hiddenInput) hiddenInput.value = vals.join(',');

  const summaryEl = document.getElementById('parserSelectionSummary');
  if (summaryEl) {
    if (vals.length === 0) {
      summaryEl.textContent = 'Berlaku untuk SEMUA Parser';
      summaryEl.style.color = '#00ff88';
    } else {
      summaryEl.textContent = `${vals.length} Parser Terpilih`;
      summaryEl.style.color = '#00d4ff';
    }
  }
};

window.handleSubCatBadgeClick = function (e, badgeEl) {
  if (e.target.tagName.toLowerCase() === 'input') return;
  e.preventDefault();
  const cb = badgeEl.querySelector('.subcat-cb');
  if (cb) {
    cb.checked = !cb.checked;
    window.updateSubCatHidden();
  }
};

window.updateSubCatHidden = function () {
  const container = document.getElementById('modalSubCatContainer');
  const allBadges = document.querySelectorAll('#modalSubCatContainer .target-parser-badge');
  allBadges.forEach(badge => {
    const cb = badge.querySelector('.subcat-cb');
    if (cb && cb.checked) {
      badge.classList.add('selected');
    } else {
      badge.classList.remove('selected');
    }
  });

  // Urutkan sub-kategori yang diceklis ke posisi paling atas
  if (container) window.sortBadgesToTop(container);

  const cbs = document.querySelectorAll('#modalSubCatContainer .subcat-cb:checked');
  const vals = Array.from(cbs).map(cb => cb.value);
  const hiddenInput = document.getElementById('modalSubCatHidden');
  if (hiddenInput) hiddenInput.value = vals.length === 0 ? 'All' : vals.join(', ');

  const summaryEl = document.getElementById('subCatSelectionSummary');
  if (summaryEl) {
    if (vals.length === 0) {
      summaryEl.textContent = 'Semua Sub-Kategori';
      summaryEl.style.color = '#00ff88';
    } else {
      summaryEl.textContent = `${vals.length} Sub-Kategori Terpilih`;
      summaryEl.style.color = '#00d4ff';
    }
  }
};

window.toggleAllSubCats = function (select) {
  const badges = document.querySelectorAll('#modalSubCatContainer .target-parser-badge');
  badges.forEach(badge => {
    const cb = badge.querySelector('.subcat-cb');
    if (cb) cb.checked = !!select;
  });
  window.updateSubCatHidden();
};

window.updateSubCategoryBadges = async function (category, selectedSups = null) {
  const container = document.getElementById('modalSubCatContainer');
  if (!container) return;

  if (!supCategoriesData || supCategoriesData.length === 0) {
    await loadSupCategories();
  }

  let subCats = [];
  if (category === 'All' || !category) {
    (supCategoriesData || []).forEach(g => {
      (g.sub_categories || []).forEach(sc => {
        if (!subCats.includes(sc)) subCats.push(sc);
      });
    });
  } else {
    const group = (supCategoriesData || []).find(c => c.category === category);
    subCats = group ? (group.sub_categories || []) : [];
  }

  const hiddenInput = document.getElementById('modalSubCatHidden');
  let currentVals = selectedSups !== null ? selectedSups : (hiddenInput ? hiddenInput.value : '');
  const activeList = (Array.isArray(currentVals) ? currentVals : String(currentVals || '').split(','))
    .map(s => s.trim().toLowerCase()).filter(Boolean);

  if (subCats.length === 0) {
    container.innerHTML = '<small class="text-muted" style="padding: 4px;">Tidak ada sub-kategori untuk kategori ini</small>';
    return;
  }

  container.innerHTML = subCats.map(sc => {
    const isChecked = activeList.includes(sc.toLowerCase()) ? 'checked' : '';
    const isSelectedClass = isChecked ? 'selected' : '';
    return `
      <label class="target-parser-badge ${isSelectedClass}" onclick="window.handleSubCatBadgeClick(event, this)">
        <input type="checkbox" class="subcat-cb" value="${sc}" ${isChecked} onchange="window.updateSubCatHidden()">
        <span class="badge-title" style="font-weight: 500;">${sc}</span>
      </label>
    `;
  }).join('');

  window.updateSubCatHidden();
};

window.toggleLimitationValueType = function (val) {
  const isBool = val === 'boolean';
  const isStr = val === 'string' || val === 'state';
  const isNum = !isBool && !isStr;

  const boolPanel = document.getElementById('booleanLimitationPanel');
  const strPanel = document.getElementById('stringLimitationPanel');
  const numPanel = document.getElementById('numericThresholdsPanel');

  if (boolPanel) boolPanel.style.display = isBool ? 'block' : 'none';
  if (strPanel) strPanel.style.display = isStr ? 'block' : 'none';
  if (numPanel) numPanel.style.display = isNum ? 'block' : 'none';
};

window.updateSubCategoryDropdown = async function (category, selectId) {
  return window.updateSubCategoryBadges(category);
};

// Global modal closer helper
window.closeModal = function (id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.add('hidden');
}

// --- USER MANAGEMENT LOGIC ---
let usersData = [];

async function loadUsers() {
  const tbody = document.getElementById('userTableBody');
  if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="empty-state"><i class="fas fa-spinner fa-spin"></i> Loading users...</td></tr>';

  try {
    const res = await fetch(`${API_URL}/users`, { headers: getAuthHeaders() });
    if (res.ok) {
      usersData = await res.json();
      renderUserTable(usersData);
    } else {
      console.error('Failed to load users');
      if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="empty-state" style="color:var(--danger)">Gagal memuat data user (Permission denied)</td></tr>';
    }
  } catch (err) {
    console.error('Error loading users:', err);
    if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="empty-state" style="color:var(--danger)">Error koneksi memuat user</td></tr>';
  }
}

window.filterUsersTable = function (query) {
  const q = (query || '').toLowerCase().trim();
  if (!q) {
    renderUserTable(usersData);
    return;
  }
  const filtered = usersData.filter(u =>
    (u.name && u.name.toLowerCase().includes(q)) ||
    (u.username && u.username.toLowerCase().includes(q)) ||
    (u.role && u.role.toLowerCase().includes(q))
  );
  renderUserTable(filtered);
};

function renderUserTable(data) {
  const tbody = document.getElementById('userTableBody');
  if (!tbody) return;

  if (data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No users found</td></tr>';
    return;
  }

  tbody.innerHTML = data.map(user => `
    <tr>
      <td>${user.id}</td>
      <td><strong>${user.name || user.username}</strong></td>
      <td><code>${user.username}</code></td>
      <td><span class="badge badge-${user.role}">${user.role}</span></td>
      <td class="actions" style="text-align: center;">
        <button class="btn btn-secondary btn-sm" onclick="editUser('${user.id}')" title="Edit User & Ganti Password" style="margin-right: 5px;">
          <i class="fas fa-edit"></i> Edit
        </button>
        ${user.role !== 'superadmin' ? `
          <button class="btn btn-danger btn-sm" onclick="deleteUser('${user.id}')" title="Hapus User">
            <i class="fas fa-trash"></i>
          </button>
        ` : ''}
      </td>
    </tr>
  `).join('');
}

window.addUser = function () {
  document.getElementById('userId').value = '';
  document.getElementById('userForm').reset();
  document.getElementById('userModalFormTitle').textContent = 'Add New User';
  document.getElementById('userModal').classList.remove('hidden');
};

window.editUser = async function (id) {
  const user = usersData.find(u => u.id == id);
  if (!user) return;

  document.getElementById('userId').value = user.id;
  document.getElementById('userName').value = user.name || user.username;
  document.getElementById('userUsername').value = user.username;
  document.getElementById('userRole').value = user.role;
  document.getElementById('userPassword').value = ''; // Don't show password
  document.getElementById('userPassword').required = false;

  document.getElementById('userModalFormTitle').textContent = 'Edit User';
  document.getElementById('userModal').classList.remove('hidden');
};

window.deleteUser = async function (id) {
  const confirmed = await showConfirm(
    'Hapus User?',
    'Are you sure you want to delete this user?',
    { type: 'danger', confirmText: 'Hapus' }
  );
  if (!confirmed) return;

  try {
    const res = await fetch(`${API_URL}/users/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (res.ok) {
      loadUsers();
    } else {
      showToast('Failed to delete user', 'error');
    }
  } catch (err) {
    console.error('Error deleting user:', err);
  }
};

// User Form Submit
document.addEventListener('DOMContentLoaded', () => {
  const userForm = document.getElementById('userForm');
  if (userForm) {
    userForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('userId').value;
      const data = {
        name: document.getElementById('userName').value,
        username: document.getElementById('userUsername').value,
        role: document.getElementById('userRole').value
      };

      const password = document.getElementById('userPassword').value;
      if (password) data.password = password;

      try {
        const method = id ? 'PUT' : 'POST';
        const url = id ? `${API_URL}/users/${id}` : `${API_URL}/users`;

        const res = await fetch(url, {
          method,
          headers: getAuthHeaders(),
          body: JSON.stringify(data)
        });

        if (res.ok) {
          showToast('User saved successfully', 'success');
          document.getElementById('userModal').classList.add('hidden');
          loadUsers();
        } else {
          const err = await res.json();
          showToast('Error: ' + (err.message || 'Failed to save user'), 'error');
        }
      } catch (err) {
        console.error('Error saving user:', err);
      }
    });
  }

  // User Modal Close
  const closeUserModal = document.getElementById('closeUserModal');
  if (closeUserModal) {
    closeUserModal.onclick = () => document.getElementById('userModal').classList.add('hidden');
  }

  // Global user add button listener
  const addUserBtn = document.getElementById('addUserBtn');
  if (addUserBtn) addUserBtn.onclick = window.addUser;
});

// --- HISTORY LOGS LOGIC ---
async function loadHistoryLogs() {
  const tbody = document.getElementById('equipmentLogsTableBody');
  if (!tbody) return;

  tbody.innerHTML = '<tr><td colspan="5" class="empty-state"><i class="fas fa-spinner fa-spin"></i> Loading context logs...</td></tr>';

  try {
    const page = 1; // Default for now
    const limit = document.getElementById('logsPageSize')?.value || 50;
    const search = document.getElementById('filterLogEquipment')?.value || '';
    const source = document.getElementById('filterLogSource')?.value || '';
    const startDate = document.getElementById('filterLogStartDate')?.value || '';
    const endDate = document.getElementById('filterLogEndDate')?.value || '';

    // We combine search and source for the backend query for now
    // But if we have both, we favor the specific equipment search
    let querySearch = search;
    if (source) {
      querySearch = querySearch ? `${querySearch} ${source}` : source;
    }

    let url = `/api/history-logs?page=${page}&limit=${limit}&search=${encodeURIComponent(querySearch)}`;
    if (startDate) url += `&startDate=${startDate}`;
    if (endDate) url += `&endDate=${endDate}`;

    const res = await fetch(url, { headers: getAuthHeaders() });

    if (res.ok) {
      const result = await res.json();
      renderHistoryLogsTable(result.data || []);
    } else {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-state text-danger">Failed to load logs</td></tr>';
    }
  } catch (err) {
    console.error('Error loading history logs:', err);
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state text-danger">Error: ' + err.message + '</td></tr>';
  }
}

function updateLogEquipmentFilterOptions() {
  const select = document.getElementById('filterLogEquipment');
  if (!select || !equipmentData) return;

  const currentValue = select.value;
  select.innerHTML = '<option value="">All Equipment</option>';

  const sortedEquip = [...equipmentData].sort((a, b) => a.name.localeCompare(b.name));
  sortedEquip.forEach(equip => {
    const option = document.createElement('option');
    option.value = equip.name; // Use name for backend search
    option.textContent = equip.name;
    if (equip.name === currentValue) option.selected = true;
    select.appendChild(option);
  });
}

function renderHistoryLogsTable(data) {
  const tbody = document.getElementById('equipmentLogsTableBody');
  if (!tbody) return;

  if (data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state">No logs found in the selected period</td></tr>';
    return;
  }

  tbody.innerHTML = data.map(log => {
    const date = new Date(log.timestamp).toLocaleString('id-ID');
    const dataPreview = log.data ? JSON.stringify(log.data).substring(0, 80) + '...' : '-';

    return `
        <tr>
          <td style="font-family: monospace; white-space: nowrap;">${date}</td>
          <td><strong>${log.equipmentName || 'Unknown'}</strong></td>
          <td>
            <div style="font-weight: 600; text-transform: uppercase; font-size: 0.75rem;">${log.source || 'N/A'}</div>
            <div class="text-muted" style="font-size: 0.75rem;">${log.ip || 'N/A'}</div>
          </td>
          <td class="text-muted" style="font-size: 0.85rem; max-width: 300px; overflow: hidden; text-overflow: ellipsis;">${dataPreview}</td>
          <td>
            <button class="btn-view" onclick='viewLogDetail(${JSON.stringify(log).replace(/'/g, "&apos;")})' title="View Detail"><i class="fas fa-search-plus"></i></button>
          </td>
        </tr>
      `;
  }).join('');
}

window.viewLogDetail = function (log) {
  alert(JSON.stringify(log, null, 2));
  // In a real implementation, this could open a modal
};

window.loadHistoryLogs = loadHistoryLogs;

// --- FILE PICKER LOGIC ---
let currentPickerTarget = null;

window.openFilePicker = function (targetName) {
  currentPickerTarget = targetName;
  const modal = document.getElementById('filePickerModal');
  if (modal) modal.classList.remove('hidden');
  // Start in src/parsers folder by default (where parser files are actually located)
  window.listPickerFiles('src/parsers');
};

window.listPickerFiles = async function (path) {
  const listContainer = document.getElementById('filePickerList');
  const breadcrumbs = document.getElementById('filePickerBreadcrumbs');

  if (listContainer) {
    listContainer.innerHTML = '<div class="empty-state" style="padding: 20px; text-align: center;"><i class="fas fa-spinner fa-spin"></i> Loading directory...</div>';
  }

  try {
    const res = await fetch(`/api/utils/list-files?path=${encodeURIComponent(path)}`, {
      headers: getAuthHeaders()
    });
    const data = await res.json();

    if (data.success) {
      // Breadcrumbs logic
      if (breadcrumbs) {
        const parts = data.currentPath.split('/').filter(p => p);
        let bHtml = '<span class="file-picker-breadcrumb" onclick="window.listPickerFiles(\'/\')">Root</span>';
        let accPath = '';
        parts.forEach(p => {
          accPath += '/' + p;
          bHtml += `<span class="file-picker-breadcrumb" onclick="window.listPickerFiles('${accPath}')">${p}</span>`;
        });
        breadcrumbs.innerHTML = bHtml;
      }

      // List contents
      if (listContainer) {
        let lHtml = '';
        if (data.parentPath !== null) {
          lHtml += `
            <div class="file-item directory" onclick="window.listPickerFiles('${data.parentPath}')">
              <i class="fas fa-arrow-up"></i>
              <span class="file-name">.. (Parent Directory)</span>
            </div>
          `;
        }

        if (data.contents.length === 0) {
          lHtml += '<div class="empty-state" style="padding: 20px; text-align: center; color: var(--text-muted);">Folder ini kosong</div>';
        } else {
          data.contents.forEach(item => {
            const icon = item.isDir ? 'fa-folder' : 'fa-file-code';
            const action = item.isDir
              ? `window.listPickerFiles('${item.path}')`
              : `window.selectPickerFile('${item.path}')`;

            lHtml += `
              <div class="file-item ${item.isDir ? 'directory' : 'file'}" onclick="${action}">
                <i class="fas ${icon}"></i>
                <span class="file-name">${item.name}</span>
              </div>
            `;
          });
        }
        listContainer.innerHTML = lHtml;
      }
    } else {
      if (listContainer) listContainer.innerHTML = `<div class="empty-state" style="padding: 20px; text-align: center; color: var(--accent-danger);">❌ ${data.error || 'Gagal memuat folder'}</div>`;
    }
  } catch (err) {
    if (listContainer) listContainer.innerHTML = '<div class="empty-state" style="padding: 20px; text-align: center; color: var(--accent-danger);">❌ Terjadi kesalahan koneksi</div>';
  }
};

window.selectPickerFile = function (path) {
  if (currentPickerTarget) {
    const input = document.querySelector(`input[name="${currentPickerTarget}"]`);
    if (input) {
      input.value = path;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  document.getElementById('filePickerModal').classList.add('hidden');
};

// Global Listeners for Modal Closing
document.addEventListener('DOMContentLoaded', () => {
  const closeFilePickerModalBtn = document.getElementById('closeFilePickerModal');
  const cancelFilePickerBtn = document.getElementById('cancelFilePicker');
  const filePickerModal = document.getElementById('filePickerModal');

  const closePicker = () => { if (filePickerModal) filePickerModal.classList.add('hidden'); };

  if (closeFilePickerModalBtn) closeFilePickerModalBtn.onclick = closePicker;
  if (cancelFilePickerBtn) cancelFilePickerBtn.onclick = closePicker;
});

// --- IOLOGIK DYNAMIC FORM BUILDER ---

let ioDeviceCounter = 0;

function addIoDevice(deviceName = '', params = {}) {
  ioDeviceCounter++;
  const builder = document.getElementById('iologikDynamicBuilder');
  if (!builder) return;

  const deviceId = `io_device_${ioDeviceCounter}`;

  const deviceHtml = `
    <div id="${deviceId}" class="io-device-block" style="border:1px solid #1a3a5c; border-radius:4px; padding:8px; background:#112238;">
      <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
        <input type="text" class="io-device-name" placeholder="Nama Alat (Cth: DME)" value="${deviceName}" onchange="syncIologikBuilderToJson()" style="background:#0a1628; color:#00ffcc; border:1px solid #234c7a; border-radius:4px; padding:4px 8px; font-size:11px; flex:1; margin-right:8px;">
        <button type="button" class="btn btn-secondary btn-sm" onclick="removeIoDevice('${deviceId}')" style="padding:4px 8px; font-size:10px; background:#ff3355; color:white; border:none;">
          <i class="fas fa-trash"></i> Hapus Alat
        </button>
      </div>
      <div id="${deviceId}_params" style="display:flex; flex-direction:column; gap:4px;"></div>
      <button type="button" class="btn btn-secondary btn-sm" onclick="addIoParam('${deviceId}')" style="padding:4px 8px; font-size:10px; margin-top:8px;">
        <i class="fas fa-plus"></i> Tambah Parameter
      </button>
    </div>
  `;

  builder.insertAdjacentHTML('beforeend', deviceHtml);

  // Add initial params if provided
  for (const [key, pin] of Object.entries(params)) {
    addIoParam(deviceId, key, pin);
  }

  syncIologikBuilderToJson();
}

function removeIoDevice(deviceId) {
  const el = document.getElementById(deviceId);
  if (el) el.remove();
  syncIologikBuilderToJson();
}

function addIoParam(deviceId, key = '', pin = '') {
  const container = document.getElementById(`${deviceId}_params`);
  if (!container) return;

  const paramId = `io_param_${Math.random().toString(36).substring(2, 9)}`;

  let pinVal = pin;
  let logicVal = 'NC';
  let typeVal = 'normal';
  if (pin !== null && typeof pin === 'object') {
    pinVal = pin.pin;
    logicVal = pin.logic || 'NC';
    typeVal = pin.type || 'normal';
  }

  const optionsHtml = [
    'status_normal', 'status_transfer', 'status_shutdown', 'status_maintenance',
    'tx1', 'tx2', 'desc_primary', 'desc_secondary', 'desc_monitor'
  ].map(opt => `<option value="${opt}" ${key === opt ? 'selected' : ''}>${opt}</option>`).join('');

  const paramHtml = `
    <div id="${paramId}" class="io-param-row" style="display:flex; gap:4px; align-items:center;">
      <select class="io-param-key" onchange="syncIologikBuilderToJson()" style="background:#0a1628; color:#fff; border:1px solid #234c7a; border-radius:4px; padding:4px; font-size:10px; flex:2;">
        <option value="">Pilih Fungsi Parameter</option>
        <option value="custom" ${key && !optionsHtml.includes(`value="${key}"`) ? 'selected' : ''}>Kustom...</option>
        ${optionsHtml}
      </select>
      <input type="text" class="io-param-custom-key" placeholder="Kunci Kustom" value="${key}" onchange="syncIologikBuilderToJson()" style="display:${key && !optionsHtml.includes(`value="${key}"`) ? 'block' : 'none'}; background:#0a1628; color:#fff; border:1px solid #234c7a; border-radius:4px; padding:4px; font-size:10px; flex:2;">
      <input type="number" class="io-param-pin" placeholder="PIN (0-47)" value="${pinVal}" min="0" max="47" onchange="syncIologikBuilderToJson()" style="background:#0a1628; color:#00ffcc; border:1px solid #234c7a; border-radius:4px; padding:4px; font-size:10px; flex:1;">
      <select class="io-param-type" onchange="syncIologikBuilderToJson()" style="background:#0a1628; color:#00ffcc; border:1px solid #234c7a; border-radius:4px; padding:4px; font-size:10px; width:75px;">
        <option value="normal" ${typeVal === 'normal' ? 'selected' : ''}>Status</option>
        <option value="alarm" ${typeVal === 'alarm' ? 'selected' : ''}>Alarm</option>
        <option value="warning" ${typeVal === 'warning' ? 'selected' : ''}>Warning</option>
      </select>
      <select class="io-param-logic" onchange="syncIologikBuilderToJson()" style="background:#0a1628; color:#00ffcc; border:1px solid #234c7a; border-radius:4px; padding:4px; font-size:10px; width:65px;">
        <option value="NC" ${logicVal === 'NC' ? 'selected' : ''}>NC</option>
        <option value="NO" ${logicVal === 'NO' ? 'selected' : ''}>NO</option>
      </select>
      <button type="button" class="btn btn-secondary btn-sm" onclick="removeIoParam('${paramId}')" style="padding:4px; background:transparent; border:none; color:#ff3355;">
        <i class="fas fa-times"></i>
      </button>
    </div>
  `;

  container.insertAdjacentHTML('beforeend', paramHtml);

  // Attach event listener to select to toggle custom key input
  const row = document.getElementById(paramId);
  const select = row.querySelector('.io-param-key');
  const customInput = row.querySelector('.io-param-custom-key');

  select.addEventListener('change', (e) => {
    if (e.target.value === 'custom') {
      customInput.style.display = 'block';
      customInput.focus();
    } else {
      customInput.style.display = 'none';
      customInput.value = e.target.value; // sync value
    }
  });

  syncIologikBuilderToJson();
}

function removeIoParam(paramId) {
  const el = document.getElementById(paramId);
  if (el) el.remove();
  syncIologikBuilderToJson();
}

function syncIologikBuilderToJson() {
  const builder = document.getElementById('iologikDynamicBuilder');
  const hiddenInput = document.getElementById('iologikExtraConfigJson');
  if (!builder || !hiddenInput) return;

  const devices = {};

  builder.querySelectorAll('.io-device-block').forEach(deviceBlock => {
    const deviceName = deviceBlock.querySelector('.io-device-name').value.trim();
    if (!deviceName) return; // Skip if no name

    devices[deviceName] = {};

    deviceBlock.querySelectorAll('.io-param-row').forEach(paramRow => {
      const selectVal = paramRow.querySelector('.io-param-key').value;
      const customVal = paramRow.querySelector('.io-param-custom-key').value.trim();
      const key = selectVal === 'custom' ? customVal : selectVal;

      let pin = paramRow.querySelector('.io-param-pin').value;
      let logic = paramRow.querySelector('.io-param-logic').value;
      let type = paramRow.querySelector('.io-param-type').value;

      if (key && pin !== '') {
        devices[deviceName][key] = {
          pin: parseInt(pin, 10),
          logic: logic,
          type: type
        };
      }
    });
  });

  // If no devices, set to empty string instead of empty devices object
  if (Object.keys(devices).length === 0) {
    hiddenInput.value = '';
  } else {
    hiddenInput.value = JSON.stringify({ devices: devices }, null, 2);
  }
}

function renderIologikBuilderFromJson(jsonStr) {
  const builder = document.getElementById('iologikDynamicBuilder');
  if (!builder) return;

  builder.innerHTML = ''; // Clear existing
  ioDeviceCounter = 0;

  if (!jsonStr || jsonStr.trim() === '' || jsonStr === 'null') {
    return; // Leave empty
  }

  try {
    const config = JSON.parse(jsonStr);
    if (config && config.devices) {
      for (const [deviceName, params] of Object.entries(config.devices)) {
        addIoDevice(deviceName, params);
      }
    }
  } catch (e) {
    console.error("Failed to parse iologik JSON for builder", e);
    // If parse fails, fallback to something or do nothing
  }
}

// Expose ioLogik functions to global window to prevent ReferenceError
window.addIoDevice = addIoDevice;
window.removeIoDevice = removeIoDevice;
window.addIoParam = addIoParam;
window.removeIoParam = removeIoParam;
window.syncIologikBuilderToJson = syncIologikBuilderToJson;
window.renderIologikBuilderFromJson = renderIologikBuilderFromJson;

// ── MARC PAE UI FUNCTIONS ───────────────────────────────────────────

document.getElementById('btnDiscoverMarcPae')?.addEventListener('click', async () => {
  const ip = document.getElementById('dataSourceIp')?.value;
  const port = document.getElementById('dataSourceUdpPort')?.value || 950;
  const range = document.getElementById('marcPaeRange')?.value || '1-127';

  if (!ip) {
    showToast('Masukkan IP Address terlebih dahulu', 'error');
    return;
  }

  const resDiv = document.getElementById('marcPaeDiscoveryResults');
  const icon = document.getElementById('marcPaeSearchIcon');

  if (resDiv) {
    resDiv.style.display = 'block';
    resDiv.innerHTML = '<div style="color:#00d4ff;">Mencari RSE aktif... Mohon tunggu.</div>';
  }
  if (icon) icon.className = 'fas fa-spinner fa-spin';

  try {
    const res = await fetch(`${API_URL}/equipment/discover-marc?ip=${ip}&port=${port}&rse_range=${range}`, {
      headers: getAuthHeaders()
    });
    const data = await res.json();

    if (res.ok && data.success) {
      if (data.data.length === 0) {
        if (resDiv) resDiv.innerHTML = '<div style="color:#f59e0b;">Tidak ada RSE yang ditemukan.</div>';
      } else {
        renderMarcPaeCheckboxes(data.data, false);
      }
    } else {
      if (resDiv) resDiv.innerHTML = `<div style="color:#ef4444;">Error: ${data.message || data.error || 'Gagal melakukan discovery'}</div>`;
    }
  } catch (e) {
    if (resDiv) resDiv.innerHTML = `<div style="color:#ef4444;">Error: ${e.message}</div>`;
  } finally {
    if (icon) icon.className = 'fas fa-search';
  }
});

function renderMarcPaeCheckboxes(rseList, isEdit = false) {
  const resDiv = document.getElementById('marcPaeDiscoveryResults');
  if (!resDiv) return;

  resDiv.style.display = 'block';
  if (rseList.length === 0 && !isEdit) {
    resDiv.innerHTML = '<div style="color:#f59e0b;">Tidak ada RSE yang ditemukan.</div>';
    return;
  }

  let html = `<div style="margin-bottom:8px; font-weight:bold; color:#a3e635;">RSE Ditemukan (Pilih yang ingin dimonitor):</div>`;

  // rseList format: [ { rse_id: 90, ports: [2,3] } ]
  rseList.forEach((rse, rseIdx) => {
    html += `<div style="margin-bottom:6px; padding:6px; background:rgba(0,0,0,0.2); border-radius:4px;">
                    <div style="font-weight:bold; margin-bottom:4px; color:#60a5fa;">RSE ID: ${rse.rse_id}</div>
                    <div style="display:flex; flex-wrap:wrap; gap:8px;">`;
    rse.ports.forEach((port) => {
      const chkId = `chk_marcPae_${rse.rse_id}_${port}`;
      // If edit mode, assume existing is selected. If discovery mode, select all by default.
      html += `<label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
                        <input type="checkbox" class="marcPae-port-chk" data-rse="${rse.rse_id}" value="${port}" checked>
                        <span>Port ${port}</span>
                     </label>`;
    });
    html += `   </div>
                 </div>`;
  });

  resDiv.innerHTML = html;
}

function getMarcPaeConfigsFromCheckboxes() {
  const checkboxes = document.querySelectorAll('.marcPae-port-chk');
  const rseMap = {};

  checkboxes.forEach(chk => {
    if (chk.checked) {
      const rseId = parseInt(chk.getAttribute('data-rse'), 10);
      const port = parseInt(chk.value, 10);
      if (!rseMap[rseId]) rseMap[rseId] = [];
      rseMap[rseId].push(port);
    }
  });

  const configs = [];
  for (const [rseId, ports] of Object.entries(rseMap)) {
    configs.push({
      rse_id: parseInt(rseId, 10),
      ports: ports.sort((a, b) => a - b)
    });
  }
  return configs;
}

window.renderMarcPaeCheckboxes = renderMarcPaeCheckboxes;
window.getMarcPaeConfigsFromCheckboxes = getMarcPaeConfigsFromCheckboxes;

// ── UNIVERSAL API UI FUNCTIONS ───────────────────────────────────────────

document.getElementById('univApiFilter')?.addEventListener('input', (e) => {
  const term = e.target.value.toLowerCase();
  const container = document.getElementById('univApiMappingsContainer');
  if (!container) return;
  const rows = container.querySelectorAll('.univ-api-row');
  rows.forEach(row => {
    const path = row.getAttribute('data-path').toLowerCase();
    if (path.includes(term)) {
      row.style.display = 'flex';
    } else {
      row.style.display = 'none';
    }
  });
});


document.getElementById('btnViewRawUniversalApi')?.addEventListener('click', async () => {
  const ip = document.getElementById('dataSourceIp')?.value || '127.0.0.1';
  const port = document.getElementById('dataSourceUdpPort')?.value || '80';
  let url = document.getElementById('univApiUrl')?.value || `http://{ip}:{port}/api`;
  const method = document.getElementById('univApiMethod')?.value || 'GET';
  const headersStr = document.getElementById('univApiHeaders')?.value;

  url = url.replace(/{ip}/g, ip).replace(/{port}/g, port);

  let customHeaders = {};
  if (headersStr) {
    try {
      customHeaders = JSON.parse(headersStr);
    } catch (e) {
      alert('Format Custom Headers harus JSON valid!');
      return;
    }
  }

  const rawContainer = document.getElementById('univApiRawContainer');
  if (!rawContainer) return;

  rawContainer.style.display = 'block';
  rawContainer.textContent = 'Membaca API...';

  try {
    const res = await fetch(`${API_URL}/proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders()
      },
      body: JSON.stringify({ url, method, headers: customHeaders })
    });

    const data = await res.json();
    if (!res.ok || data.error) {
      rawContainer.style.color = 'red';
      rawContainer.textContent = `Error: ${data.error || 'Gagal memanggil API'}`;
      return;
    }

    // Smart Discovery Heuristic for Arrays with IDs
    if (Array.isArray(data.data) && data.data.length > 0 && (data.data[0].id || data.data[0].device_id)) {
      rawContainer.style.color = '#fff';
      rawContainer.innerHTML = '<div style="margin-bottom:8px; font-weight:bold; color:#00d4ff;">Daftar Alat Ditemukan (Klik untuk menarik parameter):</div>';

      const listDiv = document.createElement('div');
      listDiv.style.display = 'flex';
      listDiv.style.flexDirection = 'column';
      listDiv.style.gap = '6px';

      data.data.forEach(item => {
        const itemId = item.id || item.device_id;
        const itemName = item.name || item.device_type || 'Unknown';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-secondary btn-sm';
        btn.style.textAlign = 'left';
        btn.style.padding = '6px';
        btn.style.fontSize = '11px';
        btn.style.cursor = 'pointer';
        btn.innerHTML = `<i class="fas fa-plug" style="margin-right:6px; color:#a0b4c4;"></i> <strong style="color:#0f0;">${itemId}</strong> - ${itemName}`;

        btn.onclick = () => {
          const urlInput = document.getElementById('univApiUrl');
          const originalUrl = urlInput.value.trim().replace(/\/+$/, '');

          // Replace existing device ID if URL already ends with /latest
          const match = originalUrl.match(/^(.*\/)([^\/]+)(\/latest)$/);
          if (match) {
            urlInput.value = `${match[1]}${itemId}${match[3]}`;
          } else if (!originalUrl.endsWith(itemId)) {
            urlInput.value = `${originalUrl}/${itemId}/latest`;
          }

          rawContainer.style.display = 'none';
          document.getElementById('btnSyncUniversalApi').click();
        };
        listDiv.appendChild(btn);
      });
      rawContainer.appendChild(listDiv);
    } else {
      // Fallback to Raw JSON
      rawContainer.style.color = '#0f0';
      rawContainer.textContent = JSON.stringify(data.data, null, 2);
    }
  } catch (e) {
    rawContainer.style.color = 'red';
    rawContainer.textContent = `Gagal: ${e.message}`;
  }
});


document.getElementById('btnSyncUniversalApi')?.addEventListener('click', async () => {
  const ip = document.getElementById('dataSourceIp')?.value || '127.0.0.1';
  const port = document.getElementById('dataSourceUdpPort')?.value || '80';
  let url = document.getElementById('univApiUrl')?.value || `http://{ip}:{port}/api`;
  const method = document.getElementById('univApiMethod')?.value || 'GET';
  const headersStr = document.getElementById('univApiHeaders')?.value;

  url = url.replace(/{ip}/g, ip).replace(/{port}/g, port);

  let customHeaders = {};
  if (headersStr) {
    try {
      customHeaders = JSON.parse(headersStr);
    } catch (e) {
      if (typeof showToast === 'function') showToast('Format Custom Headers harus JSON valid!', 'error');
      else alert('Format Custom Headers harus JSON valid!');
      return;
    }
  }

  const container = document.getElementById('univApiAvailableFields');
  const icon = document.getElementById('syncApiIcon');
  if (icon) icon.className = 'fas fa-spinner fa-spin';
  if (container) container.innerHTML = '<div style="color:#00d4ff; padding:8px;">Fetching data dari API...</div>';
  initUnivApiSortable(container); // Ensure available fields is sortable

  try {
    const res = await fetch(`${API_URL}/proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders()
      },
      body: JSON.stringify({ url, method, headers: customHeaders })
    });

    const data = await res.json();
    if (icon) icon.className = 'fas fa-sync';

    if (!res.ok || data.error) {
      if (container) container.innerHTML = `<div style="color:red;">Error: ${data.error || 'Gagal memanggil API'}</div>`;
      return;
    }

    if (data.data) {
      // Confirm with user if they have existing items
      const existingItems = document.querySelectorAll('.univ-api-group-dropzone .univ-api-row');
      if (existingItems.length > 0) {
        if (!confirm('Perhatian: Melakukan Sync ulang akan mereset semua parameter yang sudah Anda tarik ke dalam grup. Anda harus menarik ulangnya dari awal. Lanjutkan?')) {
          if (container) container.innerHTML = '<div style="color:orange; padding:8px;">Sync dibatalkan.</div>';
          return;
        }
        // Hapus semua parameter dari dalam grup (kembali kosong)
        existingItems.forEach(r => r.remove());

        // Hapus juga box group custom agar bersih sebelum auto-generate
        const customGroups = document.querySelectorAll('.univ-api-group-box');
        customGroups.forEach(g => g.remove());
      }

      const flatKeys = flattenObjectKeys(data.data);
      if (container) {
        container.innerHTML = '';

        const groupMap = {};

        flatKeys.forEach(key => {
          const pathParts = key.split('.');

          // Intelligent Grouping: Gunakan top-level object key sebagai nama grup
          let groupName = 'General';
          if (pathParts.length > 1) {
            // Contoh: "system.cpu.temp" -> "System"
            groupName = pathParts[0].charAt(0).toUpperCase() + pathParts[0].slice(1);
            groupName = groupName.replace(/_/g, ' ');
          }

          if (!groupMap[groupName]) {
            const box = window.addUnivApiGroup(groupName);
            groupMap[groupName] = box.querySelector('.univ-api-group-dropzone');
          }
          const dropzone = groupMap[groupName];

          let defaultName = pathParts[pathParts.length - 1];
          if ((defaultName === 'value' || defaultName === 'string_value') && pathParts.length >= 2) {
            defaultName = pathParts[pathParts.length - 2];
          }

          // Set showInputs = true karena kita langsung menaruhnya di dalam group!
          const row = createUnivApiMappingRow(key, defaultName, 1, true);

          const filterTerm = document.getElementById('univApiFilter')?.value?.toLowerCase();
          if (filterTerm && !key.toLowerCase().includes(filterTerm)) {
            row.style.display = 'none';
          }

          dropzone.appendChild(row);
        });
      }
    } else {
      if (container) container.innerHTML = '<div style="color:orange;">Response kosong atau bukan JSON.</div>';
    }
  } catch (e) {
    if (icon) icon.className = 'fas fa-sync';
    if (container) container.innerHTML = `<div style="color:red;">Gagal: ${e.message}</div>`;
  }
});

function flattenObjectKeys(obj, prefix = '') {
  let keys = [];
  for (const key in obj) {
    if (obj.hasOwnProperty(key)) {
      const propName = prefix ? `${prefix}.${key}` : key;
      if (typeof obj[key] === 'object' && obj[key] !== null && !Array.isArray(obj[key])) {
        // Smart Discovery Heuristic: Telemetry block detection
        if (obj[key].hasOwnProperty('value') && (obj[key].hasOwnProperty('parameter') || obj[key].hasOwnProperty('timestamp'))) {
          // It's a telemetry block. Only extract the primary value field to reduce clutter
          if (obj[key].value !== null && obj[key].value !== undefined) {
            keys.push(`${propName}.value`);
          } else if (obj[key].string_value !== null && obj[key].string_value !== undefined) {
            keys.push(`${propName}.string_value`);
          } else {
            keys.push(`${propName}.value`);
          }
        } else {
          keys = keys.concat(flattenObjectKeys(obj[key], propName));
        }
      } else if (Array.isArray(obj[key])) {
        obj[key].forEach((item, index) => {
          const arrPropName = `${propName}[${index}]`;
          if (typeof item === 'object' && item !== null) {
            keys = keys.concat(flattenObjectKeys(item, arrPropName));
          } else {
            keys.push(arrPropName);
          }
        });
      } else {
        keys.push(propName);
      }
    }
  }
  return keys;
}

function getNestedValue(obj, path) {
  if (!path) return undefined;
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === undefined || current === null) return current;
    const arrayMatch = part.match(/^(.+)\[(\d+)\]$/);
    if (arrayMatch) {
      const arrayName = arrayMatch[1];
      const index = parseInt(arrayMatch[2], 10);
      if (current[arrayName] && Array.isArray(current[arrayName])) {
        current = current[arrayName][index];
      } else return undefined;
    } else {
      current = current[part];
    }
  }
  return current;
}

function getUniversalApiConfigs() {
  const mappings = [];
  const groupBoxes = document.querySelectorAll('.univ-api-group-box');
  groupBoxes.forEach(box => {
    const groupInput = box.querySelector('.univ-api-group-name');
    const groupName = groupInput ? groupInput.value.trim() : (box.getAttribute('data-group-name') || '');
    const rows = box.querySelectorAll('.univ-api-row');

    rows.forEach(row => {
      const path = row.getAttribute('data-path');
      const nameInput = row.querySelector('.univ-api-name');
      const divInput = row.querySelector('.univ-api-divisor');

      mappings.push({
        json_path: path,
        name: (nameInput && nameInput.value) ? nameInput.value.trim() : path.split('.').pop(),
        divisor: (divInput && divInput.value) ? parseFloat(divInput.value) : 1,
        group: groupName
      });
    });
  });
  return mappings;
}

// --- UNIVERSAL API DRAG & DROP HELPERS ---

window.univApiSortables = [];

function initUnivApiSortable(el) {
  if (!el || !window.Sortable) return;

  // Check if already initialized
  if (el._sortable) return;

  const sortable = new Sortable(el, {
    group: 'univApiGroup',
    animation: 150,
    ghostClass: 'sortable-ghost',
    onAdd: function (evt) {
      // When dropped into a group box, show inputs
      const item = evt.item;
      const inputs = item.querySelector('.univ-api-inputs');
      if (evt.to.id !== 'univApiAvailableFields' && inputs) {
        inputs.style.display = 'flex';
        item.style.background = 'rgba(0,255,136,0.1)';
        item.style.borderColor = '#00ff88';
      }
    },
    onRemove: function (evt) {
      // When moved back to available list, hide inputs
      if (evt.to.id === 'univApiAvailableFields') {
        const item = evt.item;
        const inputs = item.querySelector('.univ-api-inputs');
        if (inputs) {
          inputs.style.display = 'none';
          item.style.background = '#112238';
          item.style.borderColor = '#1a3a5c';
        }
      }
    }
  });
  el._sortable = sortable;
  window.univApiSortables.push(sortable);
}

function createUnivApiMappingRow(path, defaultName, divisor = 1, showInputs = false) {
  const div = document.createElement('div');
  div.className = 'univ-api-row';
  div.setAttribute('data-path', path);
  div.style.border = showInputs ? '1px solid #00ff88' : '1px solid #1a3a5c';
  div.style.background = showInputs ? 'rgba(0,255,136,0.1)' : '#112238';
  div.style.padding = '6px';
  div.style.borderRadius = '4px';
  div.style.display = 'flex';
  div.style.flexDirection = 'column';
  div.style.gap = '6px';
  div.style.cursor = 'grab';

  div.innerHTML = `
        <div style="font-size:11px; color:#fff; word-break:break-all; display:flex; align-items:center;">
            <i class="fas fa-grip-vertical" style="color:#5a8aaa; margin-right:6px;"></i>
            ${path}
        </div>
        <div class="univ-api-inputs" style="display:${showInputs ? 'flex' : 'none'}; gap:6px; align-items:center;">
            <input type="text" class="univ-api-name" value="${defaultName}" placeholder="Alias" style="flex:1; font-size:10px; padding:4px; background:#0a1628; color:#0f0; border:1px solid #1a3a5c; border-radius:3px;">
            <input type="number" class="univ-api-divisor" value="${divisor}" placeholder="Divisor" style="width:50px; font-size:10px; padding:4px; background:#0a1628; color:#fff; border:1px solid #1a3a5c; border-radius:3px;">
        </div>
    `;
  return div;
}

let univApiGroupCounter = 0;
window.addUnivApiGroup = function (name = '') {
  univApiGroupCounter++;
  const container = document.getElementById('univApiGroupsContainer');
  if (!container) return;

  const groupId = 'univ_api_group_' + univApiGroupCounter;

  const groupDiv = document.createElement('div');
  groupDiv.className = 'univ-api-group-box';
  groupDiv.setAttribute('data-is-custom', 'true');
  groupDiv.setAttribute('data-group-name', name);
  groupDiv.style.border = '1px dashed #00d4ff';
  groupDiv.style.borderRadius = '4px';
  groupDiv.style.padding = '6px';
  groupDiv.style.background = '#0a1628';

  groupDiv.innerHTML = `
        <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
            <input type="text" class="univ-api-group-name" value="${name}" placeholder="Nama Group (Cth: Transmitter)" style="flex:1; font-size:10px; padding:2px 4px; background:#112238; color:#00d4ff; border:1px solid #1a3a5c; margin-right:8px;" onchange="this.closest('.univ-api-group-box').setAttribute('data-group-name', this.value.trim())">
            <button type="button" class="btn btn-secondary btn-sm" onclick="this.closest('.univ-api-group-box').remove()" style="padding:2px 6px; font-size:9px; color:#ff3355; background:none; border:1px solid #ff3355;"><i class="fas fa-trash"></i></button>
        </div>
        <div class="univ-api-group-dropzone sortable-list" id="${groupId}_dropzone" style="min-height:40px; display:flex; flex-direction:column; gap:4px; background:rgba(0,0,0,0.3); padding:4px; border-radius:2px;"></div>
    `;

  container.appendChild(groupDiv);

  const dropzone = groupDiv.querySelector('.univ-api-group-dropzone');
  initUnivApiSortable(dropzone);

  return groupDiv;
};
