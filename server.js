/**
 * LOBO_I Dashboard Server — Simulación globo realista (tiempo real 1×)
 * - Origen fijo UTA
 * - Descenso cuando distancia radial desde UTA >= DESCENT_TRIGGER_KM (default 7 km)
 * - Enlace solo hasta LINK_MAX_DIST_KM (default 10 km): fuera de alcance se envía predicción
 * - Viento con veering, meandros OU, ráfagas
 * - Física paramétrica: 36" He + payload 300 g
 */

require('dotenv').config();
const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fetch = require('node-fetch');
const dayjs = require('dayjs');

// ===== Serial opcional =====
const { SerialPort } = (() => { try { return require('serialport'); } catch { return {}; }})();
let ReadlineParser; try { ReadlineParser = require('@serialport/parser-readline'); } catch {}

/* -------- Config -------- */
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = parseInt(process.env.PORT || '3000', 10);
process.env.TZ = process.env.TZ || 'America/Mexico_City';

// Serial
const SERIAL_PATH = process.env.SERIAL_PATH || 'auto';
const SERIAL_BAUD = parseInt(process.env.SERIAL_BAUD || '115200', 10);

// ======= ORIGEN FIJO: UTA =======
const LAT0 = parseFloat(process.env.LAT || '21.83979763071879');
const LON0 = parseFloat(process.env.LON || '-102.3535061754869');
const GROUND_ALT = parseFloat(process.env.GROUND_ALT || '1600'); // m AMSL

// ======= Alcance / disparo de descenso =======
const LINK_MAX_DIST_KM = parseFloat(process.env.LINK_MAX_DIST_KM || '10');   // límite de enlace
const DESCENT_TRIGGER_KM = parseFloat(process.env.DESCENT_TRIGGER_KM || '7'); // dispara descenso

// Simulación
const SIMULATE = String(process.env.SIMULATE || 'true').toLowerCase() === 'true';
const SPEED = parseFloat(process.env.SPEED || '1'); // tiempo real 1×

/* -------- Estado -------- */
let serialOK = false;
let usingSim = SIMULATE;
let simLoop = null;
let missionStart = null;
let phase = 'IDLE';
let lastWeather = null;
let lastWeatherAt = 0;
let activeSerialPath = null;
let serialRetryTimer = null;

/* ======= ISA / utilidades ======= */
const L = 0.0065;       // K/m
const P0 = 101325;      // Pa
const g = 9.80665;
const AIR_RHO0 = 1.225; // kg/m3 SL

function pressureAtAltitude(alt) {
  const T = 288.15 - 0.0065 * alt;
  return P0 * Math.pow(T/288.15, 5.255877);
}
function tempAtAltitudeAGL(agl, surfaceTempC = 22) {
  const T = (surfaceTempC + 273.15) - 0.0065 * agl;
  return Math.max(180, T) - 273.15;
}
function airDensityAt(altMetersAMSL) {
  const T = 288.15 - 0.0065 * altMetersAMSL;
  const P = P0 * Math.pow(T/288.15, 5.255877);
  return P / (287.058 * T);
}
const deg2rad = d => d * Math.PI / 180;
const rad2deg = r => r * 180 / Math.PI;
function moveLatLon(lat, lon, dNorth, dEast) {
  const R = 6371000;
  const dLat = dNorth / R;
  const dLon = dEast / (R * Math.cos(deg2rad(lat)));
  return [lat + rad2deg(dLat), lon + rad2deg(dLon)];
}
function windUV_fromDirSpeed(dirDeg, speedMs) {
  // dir meteo = desde donde sopla → vector hacia donde va
  const th = deg2rad(dirDeg);
  const u = speedMs * Math.sin(th) * -1; // +Este
  const v = speedMs * Math.cos(th) * -1; // +Norte
  return { u, v };
}
function haversineKm(lat1, lon1, lat2, lon2) {
  const Rk = 6371;
  const dLat = deg2rad(lat2 - lat1);
  const dLon = deg2rad(lon2 - lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(deg2rad(lat1))*Math.cos(deg2rad(lat2))*Math.sin(dLon/2)**2;
  return 2 * Rk * Math.asin(Math.sqrt(a));
}

/* ===== Parámetros físicos (36" He + 300 g payload) ===== */
const PAYLOAD_MASS_KG = 0.300;
const BALLOON_MASS_KG = 0.070;
const DIA_CHUTE_M     = parseFloat(process.env.DIA_CHUTE_M || '0.44'); // ~5 m/s SL con Cd~1.5
const CD_CHUTE        = 1.5;

// Ascenso de referencia (free-lift ~50 g)
const V_ASCENT0_MS    = 4.2;

// Velocidad de descenso con paracaídas a SL
const A_CHUTE_M2      = Math.PI * Math.pow(DIA_CHUTE_M/2, 2);
const MASS_DESCENT_KG = PAYLOAD_MASS_KG + 0.05; // payload + líneas
const V_DESCENT0_MS   = Math.sqrt((2 * MASS_DESCENT_KG * g) / (AIR_RHO0 * CD_CHUTE * A_CHUTE_M2)); // ≈5 m/s si D=0.44

/* ======= Clima ======= */
async function getWeather(lat, lon) {
  const now = Date.now();
  if (lastWeather && (now - lastWeatherAt) < 10 * 60 * 1000) return lastWeather;
  // Open-Meteo usa km/h por defecto; se solicita m/s porque toda la física
  // de la simulación trabaja en unidades SI.
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_direction_10m&wind_speed_unit=ms`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Weather fetch failed: ${res.status}`);
  const json = await res.json();
  lastWeather = json; lastWeatherAt = now;
  return json;
}
async function ensureWeather() { try { await getWeather(LAT0, LON0); } catch (e) { console.warn('[WX] Error:', e.message); } }

/* Perfil de viento con altura (veering) */
function windProfileAtAltitude(alt_m_agl, tSim_s, wxCurrent) {
  const dir10 = wxCurrent?.current?.wind_direction_10m ?? 270;
  const spd10 = wxCurrent?.current?.wind_speed_10m ?? 5; // m/s

  const alt_km = Math.max(0, alt_m_agl / 1000);
  // velocidad ↑ con altura (cap 35 m/s)
  let speed = spd10 * (1 + 0.18 * Math.sqrt(alt_km) + 0.05 * alt_km);
  speed = Math.min(speed, 35);

  // veering: +7° por km
  let dir = dir10 + 7 * alt_km;

  // oscilación temporal por capas ±10° y ±2 m/s
  dir   += 10 * Math.sin((tSim_s / 300) + alt_km * 0.8);
  speed += 2  * Math.sin((tSim_s / 180) + alt_km * 1.3);

  return windUV_fromDirSpeed(dir, Math.max(0, speed));
}

/* ======= Modo Serial (LoRa real) ======= */
function scheduleSerialRetry() {
  if (serialRetryTimer || SIMULATE) return;
  serialRetryTimer = setTimeout(() => {
    serialRetryTimer = null;
    startSerial();
  }, 5000);
}

async function resolveSerialPath() {
  if (SERIAL_PATH.toLowerCase() !== 'auto') return SERIAL_PATH;

  const ports = await SerialPort.list();
  const receiver = ports.find((port) => {
    const description = `${port.manufacturer || ''} ${port.friendlyName || ''} ${port.pnpId || ''}`.toLowerCase();
    return /usb|arduino|ch340|cp210|ftdi|silicon labs|wch/.test(description)
      && !/active management|intel/.test(description);
  });
  return receiver?.path || null;
}

async function startSerial() {
  if (!SerialPort || !ReadlineParser) {
    console.error('[Serial] Módulos no disponibles. Ejecuta npm install.');
    serialOK = false;
    scheduleSerialRetry();
    return;
  }

  try {
    const detectedPath = await resolveSerialPath();
    if (!detectedPath) {
      console.warn('[Serial] No se detectó un receptor USB LoRa. Reintentando en 5 s.');
      phase = 'WAITING_FOR_RECEIVER';
      scheduleSerialRetry();
      return;
    }

    activeSerialPath = detectedPath;
    const port = new SerialPort({ path: detectedPath, baudRate: SERIAL_BAUD });
    const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));

    port.on('open', () => {
      serialOK = true;
      usingSim = false;
      phase = 'RECEIVING';
      console.log(`[Serial] Abierto ${detectedPath} @ ${SERIAL_BAUD}`);
      io.emit('serial_status', { connected: true, path: detectedPath, baud: SERIAL_BAUD });
    });
    port.on('error', (err) => {
      console.error('[Serial][ERROR]', err.message);
      serialOK = false;
      io.emit('serial_status', { connected: false, message: err.message });
      scheduleSerialRetry();
    });
    port.on('close', () => {
      serialOK = false;
      activeSerialPath = null;
      phase = 'WAITING_FOR_RECEIVER';
      io.emit('serial_status', { connected: false, message: 'Receptor desconectado' });
      scheduleSerialRetry();
    });

    parser.on('data', (lineRaw) => {
      const line = lineRaw.toString().trim();
      let csv = line;
      const rxIdx = line.indexOf(']');
      if (line.startsWith('[RX]')) csv = line.substring(rxIdx + 1).trim();
      const parts = csv.split(',').map(s => s.trim());
      if (parts.length < 11) return;
      const data = {
        ms: Number(parts[0]), tempC: Number(parts[1]), hum: Number(parts[2]),
        pressPa: Number(parts[3]), altM: Number(parts[4]), gx: Number(parts[5]),
        gy: Number(parts[6]), gz: Number(parts[7]), bmp_ok: parseInt(parts[8], 10),
        gps_ok: parseInt(parts[9], 10), gyro_ok: parseInt(parts[10], 10), ts: Date.now()
      };
      if (![data.ms, data.tempC, data.hum, data.pressPa, data.altM, data.gx, data.gy, data.gz].every(Number.isFinite)) {
        console.warn('[Serial] Trama inválida descartada:', line);
        return;
      }
      io.emit('telemetry', data);
    });
  } catch (e) {
    console.error('[Serial] No se pudo abrir el puerto:', e.message);
    serialOK = false;
    activeSerialPath = null;
    phase = 'WAITING_FOR_RECEIVER';
    scheduleSerialRetry();
  }
}

/* ======= Modo Simulación ======= */
function startSimulation() {
  if (simLoop) return;
  console.log(`[SIM] ${SPEED}× desde UTA ${LAT0},${LON0} @ ${dayjs().format('YYYY-MM-DD HH:mm:ss')}`);
  missionStart = Date.now();
  phase = 'ASCENT';

  const alt0 = GROUND_ALT;
  const altChute = alt0 + 2800; // abrir paracaídas ~2.8 km AGL

  // Estado
  let lat = LAT0, lon = LON0;
  let alt = alt0;
  let burstClock = 0;

  // Tiempo
  let t0 = Date.now(), msMission = 0, seq = 0;

  // Meandros OU + ráfagas
  let me_u = 0, me_v = 0;
  const OU_tau = 60, OU_sigma = 0.8, gustAmp = 1.2;

  simLoop = setInterval(async () => {
    const now = Date.now();
    const dtReal = (now - t0) / 1000; t0 = now;
    const dtSim = dtReal * SPEED;
    msMission += dtSim * 1000;
    const tSim = msMission / 1000;

    // Clima
    await ensureWeather();
    const wx = lastWeather;

    // Densidad local
    const rho = airDensityAt(alt);

    // Velocidades verticales
    const vAscent = V_ASCENT0_MS * Math.sqrt(AIR_RHO0 / rho);
    const vChute  = V_DESCENT0_MS * Math.sqrt(AIR_RHO0 / rho);
    const vFast   = 30; // m/s aprox en caída rápida

    // Si ya recorrió >= DESCENT_TRIGGER_KM desde UTA, forzar descenso
    const distFromUTA_km = haversineKm(LAT0, LON0, lat, lon);
    if (phase === 'ASCENT' && distFromUTA_km >= DESCENT_TRIGGER_KM) {
      phase = 'BURST'; burstClock = 0;
    }

    // Fases
    switch (phase) {
      case 'ASCENT':
        alt += vAscent * dtSim;
        break;
      case 'BURST':
        burstClock += dtSim;
        alt = Math.max(alt0 + 50, alt - 30 * Math.sin((burstClock / 20) * Math.PI));
        if (burstClock >= 20) phase = 'DESCENT_FAST';
        break;
      case 'DESCENT_FAST':
        alt -= vFast * dtSim;
        if (alt <= altChute) { alt = altChute; phase = 'DESCENT_CHUTE'; }
        break;
      case 'DESCENT_CHUTE':
        alt -= vChute * dtSim;
        if (alt <= alt0) { alt = alt0; phase = 'LANDING'; }
        break;
      case 'LANDING':
        alt = alt0; break;
    }

    const agl = Math.max(0, alt - alt0);

    // Viento
    const prof = windProfileAtAltitude(agl, tSim, wx);
    // OU + gusts
    const dt = Math.max(1e-3, dtSim);
    me_u += (-me_u / OU_tau) * dt + OU_sigma * Math.sqrt(dt) * randN();
    me_v += (-me_v / OU_tau) * dt + OU_sigma * Math.sqrt(dt) * randN();
    const gust_u = gustAmp * Math.sin(tSim / 25);
    const gust_v = gustAmp * Math.cos(tSim / 33);
    const u = prof.u + me_u + gust_u;
    const v = prof.v + me_v + gust_v;

    // Movimiento horizontal
    const dEast = u * dtSim;
    const dNorth = v * dtSim;
    [lat, lon] = moveLatLon(lat, lon, dNorth, dEast);

    // Alcance
    const dist_km = haversineKm(LAT0, LON0, lat, lon);
    const link_ok = dist_km <= LINK_MAX_DIST_KM;

    // Entorno (sensores)
    const tempC = tempAtAltitudeAGL(agl, wx?.current?.temperature_2m ?? 22) + randN(0, 0.3);
    const pressPa = pressureAtAltitude(alt) + randN(0, 50);
    const hum = Math.max(10, Math.min(95, (wx?.current?.relative_humidity_2m ?? 40) + randN(0, 3)));

    // IMU
    const gx = randN(0, phase === 'DESCENT_FAST' ? 0.06 : 0.02);
    const gy = randN(0, phase === 'DESCENT_FAST' ? 0.06 : 0.02);
    const gz = randN(1.0, phase === 'DESCENT_FAST' ? 0.1 : 0.03);

    // Telemetría real SOLO si hay enlace
    seq += 1000;
    if (link_ok) {
      io.emit('telemetry', {
        ms: seq,
        tempC: round(tempC, 2),
        hum: round(hum, 2),
        pressPa: Math.round(pressPa),
        altM: round(alt, 2),
        gx: round(gx, 3),
        gy: round(gy, 3),
        gz: round(gz, 3),
        bmp_ok: 1, gps_ok: 1, gyro_ok: 1,
        ts: Date.now()
      });
    }

    // Extensión HUD (siempre, con predicción)
    const vvert =
      phase === 'ASCENT' ? +vAscent :
      phase === 'DESCENT_FAST' ? -vFast :
      phase === 'DESCENT_CHUTE' ? -vChute : 0;

    io.emit('telemetry_ext', {
      phase,
      lat: round(lat, 6),
      lon: round(lon, 6),
      v_vert_ms: round(vvert, 2),
      v_wind_ms: round(Math.hypot(u, v), 2),
      wind_dir_deg: Math.round((Math.atan2(-u, -v) * 180/Math.PI + 360) % 360),
      mission_time_s: Math.round(msMission / 1000),
      speed_factor: SPEED,
      link_ok,
      link_dist_km: round(dist_km, 2),
      env_pred: {                       // >>> SIEMPRE enviamos predicción
        tempC: round(tempC, 2),
        hum: round(hum, 2),
        pressPa: Math.round(pressPa),
        altM: round(alt, 2)
      }
    });

    if (phase === 'LANDING') {
      console.log('[SIM] Aterrizado. Fin de misión.');
      clearInterval(simLoop); simLoop = null;
    }
  }, 1000);
}

/* -------- Helpers -------- */
function randN(mu = 0, sigma = 1) {
  const u1 = Math.random() || 1e-9;
  const u2 = Math.random() || 1e-9;
  const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mu + z0 * sigma;
}
function round(x, d) { const k = Math.pow(10, d); return Math.round(x * k) / k; }

/* -------- API -------- */
app.get('/api/mission', (req, res) => {
  const now = Date.now();
  const t = missionStart ? (now - missionStart) / 1000 : 0;
  res.json({ ok: true, mode: usingSim ? 'simulation' : 'serial', phase, speed: usingSim ? SPEED : 1, mission_time_s: Math.max(0, t * (usingSim ? SPEED : 1)) });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    mode: usingSim ? 'simulation' : 'serial',
    serialOK,
    phase,
    origin: { lat: LAT0, lon: LON0, ground_alt_m: GROUND_ALT }
  });
});

/* -------- Sockets -------- */
io.on('connection', (socket) => {
  console.log('[IO] Cliente conectado:', socket.id);
  socket.emit('hello', {
    serialOK,
    SERIAL_PATH: activeSerialPath || SERIAL_PATH,
    SERIAL_BAUD,
    mode: usingSim ? 'simulation' : 'serial'
  });
  socket.on('disconnect', () => console.log('[IO] Cliente desconectado:', socket.id));
});

/* -------- Start -------- */
server.listen(PORT, () => {
  console.log(`Servidor en http://localhost:${PORT}`);
  console.log(`Serie: ${SERIAL_PATH} @ ${SERIAL_BAUD}`);
  if (usingSim) startSimulation(); else startSerial();
});
