const socket = io();

// ===== UI refs =====
const elSerial = document.getElementById('serialStatus');

const elPhase = document.getElementById('m-phase');
const elTime = document.getElementById('m-time');
const elSpeed = document.getElementById('m-speed');
const elLL = document.getElementById('m-ll');
const elWind = document.getElementById('m-wind');

const elTemp = document.getElementById('v-temp');
const elHum = document.getElementById('v-hum');
const elPress = document.getElementById('v-press');
const elAlt = document.getElementById('v-alt');
const elGx = document.getElementById('v-gx');
const elGy = document.getElementById('v-gy');
const elGz = document.getElementById('v-gz');

const tblBody = document.querySelector('#tbl tbody');

// ===== Charts =====
const maxPoints = 120;
const envCtx = document.getElementById('chartEnv').getContext('2d');
const gyroCtx = document.getElementById('chartGyro').getContext('2d');

const envData = {
  labels: [],
  datasets: [
    { label: 'Temp °C', data: [], yAxisID: 'y1', borderWidth: 2, tension: 0.2 },
    { label: 'Humedad %', data: [], yAxisID: 'y2', borderWidth: 2, tension: 0.2 },
    { label: 'Presión Pa', data: [], yAxisID: 'y3', borderWidth: 2, tension: 0.2 },
    { label: 'Altitud m', data: [], yAxisID: 'y4', borderWidth: 2, tension: 0.2 }
  ]
};
const envChart = new Chart(envCtx, {
  type: 'line',
  data: envData,
  options: {
    animation: false,
    normalized: true,
    parsing: true,
    spanGaps: true,
    scales: {
      x: { title: { display: true, text: 'Tiempo (s)' } },
      y1: { type: 'linear', position: 'left', title: { text: '°C', display: true }, suggestedMin: -60, suggestedMax: 40 },
      y2: { type: 'linear', position: 'right', title: { text: '%', display: true }, grid: { drawOnChartArea: false }, suggestedMin: 0, suggestedMax: 100 },
      y3: { type: 'linear', position: 'left', title: { text: 'Pa', display: true }, grid: { drawOnChartArea: false }, suggestedMin: 20000, suggestedMax: 105000, ticks: { callback: v => Number(v).toLocaleString() } },
      y4: { type: 'linear', position: 'right', title: { text: 'm', display: true }, grid: { drawOnChartArea: false }, suggestedMin: 0, suggestedMax: 12000, ticks: { callback: v => Number(v).toLocaleString() } }
    },
    plugins: { legend: { position: 'bottom' } }
  }
});

const gyroData = {
  labels: [],
  datasets: [
    { label: 'Gx rad/s', data: [], borderWidth: 2, tension: 0.2 },
    { label: 'Gy rad/s', data: [], borderWidth: 2, tension: 0.2 },
    { label: 'Gz rad/s', data: [], borderWidth: 2, tension: 0.2 }
  ]
};
const gyroChart = new Chart(gyroCtx, {
  type: 'line',
  data: gyroData,
  options: {
    animation: false,
    normalized: true,
    parsing: true,
    scales: { x: { title: { display: true, text: 'Tiempo (s)' } }, y: { suggestedMin: -0.2, suggestedMax: 1.3 } },
    plugins: { legend: { position: 'bottom' } }
  }
});

function toNumOrNull(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function pushData(chart, x, values) {
  chart.data.labels.push(x);
  chart.data.datasets.forEach((ds, i) => ds.data.push(toNumOrNull(values[i])));
  if (chart.data.labels.length > maxPoints) {
    chart.data.labels.shift();
    chart.data.datasets.forEach(ds => ds.data.shift());
  }
  chart.update();
}

function fmt(n, digits = 2) { return Number.isFinite(n) ? n.toFixed(digits) : '—'; }
function fmtTimeSec(s) { if (!Number.isFinite(s)) return '—'; const mm = Math.floor(s/60); const ss = Math.floor(s%60); return `${mm.toString().padStart(2,'0')}:${ss.toString().padStart(2,'0')}`; }
function fmtDeg(d) { return Number.isFinite(d) ? d.toFixed(6) : '—'; }

// ====== MAPA Leaflet ======
let map, pathLine, pathPred, marker;
let path = [], pathP = [];

function initMap(lat0 = 21.83979763071879, lon0 = -102.3535061754869) {
  map = L.map('map').setView([lat0, lon0], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map);
  pathLine = L.polyline([], { weight: 3 }).addTo(map);                  // enlace real (sólido)
  pathPred = L.polyline([], { weight: 3, dashArray: '8 6' }).addTo(map); // predicción (punteado)
  marker = L.circleMarker([lat0, lon0], { radius: 6 }).addTo(map);
}

// ====== SOCKETS ======
socket.on('hello', ({ serialOK, SERIAL_PATH, SERIAL_BAUD, mode }) => {
  if (serialOK) {
    elSerial.textContent = `Conectado: ${SERIAL_PATH} @ ${SERIAL_BAUD}`;
    elSerial.className = 'badge ok';
  } else if (mode === 'simulation') {
    elSerial.textContent = 'Modo simulación';
    elSerial.className = 'badge';
  } else {
    elSerial.textContent = 'Receptor LoRa no disponible';
    elSerial.className = 'badge';
  }
});

socket.on('serial_status', ({ connected, path, baud, message }) => {
  elSerial.textContent = connected
    ? `Conectado: ${path} @ ${baud}`
    : `Sin receptor LoRa${message ? `: ${message}` : ''}`;
  elSerial.className = connected ? 'badge ok' : 'badge';
});

socket.on('telemetry', (d) => {
  // Solo llega si hay enlace (≤ 10 km)
  elTemp.textContent = fmt(d.tempC);
  elHum.textContent = fmt(d.hum);
  elPress.textContent = Number.isFinite(d.pressPa) ? d.pressPa.toFixed(0) : '—';
  elAlt.textContent = fmt(d.altM);
  elGx.textContent = fmt(d.gx, 3);
  elGy.textContent = fmt(d.gy, 3);
  elGz.textContent = fmt(d.gz, 3);

  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td>${d.ms}</td>
    <td>${fmt(d.tempC)}</td>
    <td>${fmt(d.hum)}</td>
    <td>${Number.isFinite(d.pressPa) ? d.pressPa.toFixed(0) : '—'}</td>
    <td>${fmt(d.altM)}</td>
    <td>${fmt(d.gx,3)}</td>
    <td>${fmt(d.gy,3)}</td>
    <td>${fmt(d.gz,3)}</td>
    <td>${d.bmp_ok}</td>
    <td>${d.gps_ok}</td>
    <td>${d.gyro_ok}</td>
  `;
  tblBody.prepend(tr);
  while (tblBody.rows.length > 200) tblBody.deleteRow(-1);

  const t = Number(d.ms) ? Number(d.ms) / 1000 : (envChart.data.labels.at(-1) || 0) + 1;
  pushData(envChart, t, [d.tempC, d.hum, d.pressPa, d.altM]);
  pushData(gyroChart, t, [d.gx, d.gy, d.gz]);
});

socket.on('telemetry_ext', (e) => {
  if (!map) initMap(e.lat, e.lon);

  elPhase.textContent = e.phase || '—';
  elSpeed.textContent = e.speed_factor ? `${e.speed_factor}×` : '—';
  elTime.textContent = fmtTimeSec(e.mission_time_s);
  elLL.textContent = (Number.isFinite(e.lat) && Number.isFinite(e.lon)) ? `${fmtDeg(e.lat)}, ${fmtDeg(e.lon)}` : '—';
  elWind.textContent = (Number.isFinite(e.v_wind_ms) && Number.isFinite(e.wind_dir_deg))
    ? `${e.v_wind_ms.toFixed(1)} m/s @ ${e.wind_dir_deg}°` : '—';

  // Mapa: sólido si hay enlace, punteado si es predicción
  if (Number.isFinite(e.lat) && Number.isFinite(e.lon)) {
    if (e.link_ok) {
      path.push([e.lat, e.lon]);
      pathLine.setLatLngs(path);
      marker.setLatLng([e.lat, e.lon]);
    } else {
      pathP.push([e.lat, e.lon]);
      pathPred.setLatLngs(pathP);
    }
    if ((path.length + pathP.length) % 10 === 0) {
      const all = L.latLngBounds(path.concat(pathP));
      if (all.isValid()) map.fitBounds(all, { padding: [20, 20] });
    }
  }

  // Estado de enlace
  if (e.link_ok) {
    elSerial.textContent = 'Enlace activo';
    elSerial.className = 'badge ok';
  } else {
    elSerial.textContent = 'Fuera de alcance (predicción)';
    elSerial.className = 'badge';
  }

  // === Alimentar la gráfica y tarjetas con PREDICCIÓN cuando NO hay enlace ===
  if (!e.link_ok && e.env_pred) {
    const t = (envChart.data.labels.at(-1) || 0) + 1;  // avanzar 1s
    pushData(envChart, t, [
      e.env_pred.tempC,
      e.env_pred.hum,
      e.env_pred.pressPa,
      e.env_pred.altM
    ]);

    elTemp.textContent  = `~${fmt(e.env_pred.tempC)}`;
    elHum.textContent   = `~${fmt(e.env_pred.hum)}`;
    elPress.textContent = Number.isFinite(e.env_pred.pressPa) ? `~${e.env_pred.pressPa.toFixed(0)}` : '—';
    elAlt.textContent   = `~${fmt(e.env_pred.altM)}`;
  }
});
