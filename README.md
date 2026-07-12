# LOBO I - CanSat y estación terrestre

<p align="center">
  <img src="docs/media/02-parche-mision/parche.png" alt="Parche de misión LOBO I" width="260">
</p>

<p align="center">
  Sistema de telemetría para una misión CanSat, desarrollado por el equipo LOBO I de la Universidad Tecnológica de Aguascalientes.
</p>

## Segundo lugar en Misiones Espaciales

LOBO I obtuvo el **segundo lugar en el concurso de Misiones Espaciales**, realizado dentro del **Encuentro de Jóvenes en la Ingeniería y el Espacio**, en Aguascalientes el 10 de octubre de 2025.

El reconocimiento fue otorgado por el Gobierno del Estado de Aguascalientes, a través del Instituto de Educación de Aguascalientes. El encuentro reunió a instituciones educativas, científicas y tecnológicas; entre las organizaciones visibles en el reconocimiento se encuentra IEEE.

<p align="center">
  <img src="docs/media/reconocimiento-segundo-lugar.jpg" alt="Reconocimiento de segundo lugar en el concurso de Misiones Espaciales" width="780">
</p>

## La misión

El objetivo fue diseñar, construir y probar un sistema tipo CanSat capaz de:

- Medir temperatura, humedad, presión, altitud barométrica y movimiento angular.
- Transmitir la telemetría desde la carga útil mediante radio LoRa.
- Recibir tramas en una estación terrestre conectada por USB.
- Mostrar los datos en tiempo real en un dashboard web.
- Integrar una estructura física compacta, un sistema de descenso y una identidad de misión.

## Arquitectura

```text
AHT20 + BMP280 + MPU6050
           |
           v
Raspberry Pi Pico + RFM9x/SX127x
           |
           | LoRa 915 MHz
           v
Receptor LoRa + microcontrolador USB
           |
           | Serial 115200 baudios
           v
Node.js + Socket.IO
           |
           v
Dashboard web en tiempo real
```

El servidor está configurado para trabajar con hardware real (`SIMULATE=false`). Si el receptor no está conectado, no inventa datos: informa `WAITING_FOR_RECEIVER` y vuelve a buscar un adaptador USB-serial cada cinco segundos.

## Evidencias del desarrollo

### Equipo y sistema de vuelo

<table>
  <tr>
    <td width="50%"><img src="docs/media/03-equipo/equipo-con-cansat.jpg" alt="Equipo LOBO I con el CanSat y sistema de descenso"></td>
    <td width="50%"><img src="docs/media/03-equipo/equipo-con-globo.jpg" alt="Equipo LOBO I durante la preparación del globo"></td>
  </tr>
  <tr>
    <td align="center">Equipo con la carga útil y el sistema de descenso.</td>
    <td align="center">Preparación del sistema de vuelo con globo.</td>
  </tr>
</table>

### Diseño e integración

<table>
  <tr>
    <td width="50%"><img src="docs/media/04-diseno-3d/render-cansat.jpg" alt="Diseño 3D del CanSat LOBO I"></td>
    <td width="50%"><img src="docs/media/05-construccion/prototipo-electronico.jpg" alt="Integración electrónica del prototipo CanSat"></td>
  </tr>
  <tr>
    <td align="center">Modelo 3D de la envolvente y distribución exterior.</td>
    <td align="center">Prototipo electrónico apilado durante la integración.</td>
  </tr>
</table>

### Telemetría y pruebas

<p align="center">
  <img src="docs/media/06-pruebas-tierra/telemetria.jpeg" alt="Dashboard de telemetría LOBO I durante pruebas" width="780">
</p>

La estación terrestre presenta las variables ambientales e inerciales recibidas, el estado del enlace y el historial de mediciones. La fotografía documenta la operación del dashboard durante las pruebas del equipo.

### Prueba del paracaídas

https://github.com/user-attachments/assets/651109e5-1fc3-4abc-8919-78091ae6f218

### Lanzamiento del globo y CanSat

https://github.com/user-attachments/assets/8f07ed42-425e-4852-9d42-f6bcc1a11dc4

No se incluye una sección de recuperación porque esa etapa no se realizó durante la evidencia disponible. Esta documentación distingue entre lo diseñado, lo probado y lo pendiente.

## Sensores y variables

| Componente | Función | Datos |
| --- | --- | --- |
| AHT20 | Sensor ambiental | Temperatura y humedad relativa |
| BMP280 | Sensor barométrico | Presión y altitud estimada |
| MPU6050 | Unidad de medición inercial | Velocidad angular X, Y y Z |
| RFM9x/SX127x | Radio LoRa | Transmisión de telemetría a 915 MHz |
| Raspberry Pi Pico | Control de misión | Lectura, empaquetado y transmisión |
| Node.js + Socket.IO | Estación terrestre | Recepción serial y actualización web |

## Hardware y cableado

Los sensores comparten el bus I2C porque utilizan direcciones distintas.

| Señal | Pin Raspberry Pi Pico |
| --- | --- |
| I2C SDA | GP8 |
| I2C SCL | GP9 |
| LoRa NSS/CS | GP16 |
| LoRa MOSI | GP17 |
| LoRa MISO | GP19 |
| LoRa SCK | GP20 |
| LoRa RESET | GP21 |

Antes de energizar, verifica tierra común, alimentación de 3.3 V y el pinout específico de cada módulo.

## Configuración LoRa

| Parámetro | Valor |
| --- | --- |
| Frecuencia | 915 MHz |
| Potencia TX | 17 dBm |
| Ancho de banda | 125 kHz |
| Coding rate | 4/5 |
| Spreading factor | SF9 |

El transmisor y el receptor deben usar exactamente la misma configuración.

## Formato de telemetría

El receptor debe entregar una trama CSV por línea, con el prefijo `[RX]` opcional:

```text
ms,tempC,hum,pressPa,altM,gx,gy,gz,bmp_ok,gps_ok,gyro_ok
```

Ejemplo:

```text
[RX] 12500,24.31,41.20,82015,1650.42,0.013,-0.021,0.998,1,0,1
```

El servidor descarta tramas incompletas o con mediciones no numéricas.

## Instalación

Requisitos:

- Node.js 20 o posterior.
- Receptor LoRa conectado mediante un adaptador USB-serial.
- CircuitPython y librerías de Adafruit en la Raspberry Pi Pico del CanSat.

Instala la estación terrestre:

```bash
npm install
```

Copia `.env.example` como `.env`. La configuración real recomendada es:

```dotenv
PORT=3000
SIMULATE=false
SERIAL_PATH=auto
SERIAL_BAUD=115200
```

`SERIAL_PATH=auto` busca adaptadores Arduino, CH340, CP210x, FTDI y similares, evitando puertos internos de Windows. También puedes indicar un puerto confirmado, por ejemplo `COM4`.

## Ejecución

1. Carga `groundTask.py` en la placa CircuitPython del CanSat junto con sus librerías.
2. Conecta y enciende el receptor LoRa terrestre.
3. Conecta el receptor a la computadora mediante USB.
4. Inicia el dashboard:

   ```bash
   npm start
   ```

5. Abre `http://localhost:3000`.
6. Comprueba el estado en `http://localhost:3000/api/health`.

Cuando el receptor esté disponible, la respuesta debe incluir:

```json
{
  "mode": "serial",
  "serialOK": true,
  "phase": "RECEIVING"
}
```

## Estructura del repositorio

```text
LOBO_I/
├── docs/media/          # Fotografías, videos y reconocimiento
├── public/              # Dashboard web
├── groundTask.py        # Firmware CircuitPython del CanSat
├── prueba.py            # Diagnóstico MicroPython de sensores I2C
├── server.js            # Servidor, serial y Socket.IO
├── .env.example         # Configuración segura de referencia
├── package.json
└── README.md
```

## Estado verificable

- Diseño 3D y prototipo electrónico documentados.
- Lectura de sensores y transmisión LoRa implementadas en el firmware.
- Dashboard y servidor validados localmente.
- Operación configurada para telemetría real, sin sustitución automática por datos simulados.
- Prueba de paracaídas y lanzamiento documentados en video.
- Segundo lugar acreditado mediante reconocimiento.
- Pendiente para reproducibilidad total: incorporar el firmware exacto del receptor terrestre.
- El firmware actual reporta `gps_ok=0`; por tanto, una trayectoria GPS real requiere integrar un módulo GPS y ampliar la trama.

## Autoría

Proyecto del **equipo LOBO I**, Universidad Tecnológica de Aguascalientes. Para preservar la autoría completa, agrega en esta sección los nombres de todos los integrantes, sus responsabilidades y enlaces profesionales.

## Licencia

El paquete declara licencia ISC. Antes de publicar, agrega un archivo `LICENSE` con el nombre del titular o del equipo y confirma que todos los integrantes autorizan la publicación del código y las fotografías.
