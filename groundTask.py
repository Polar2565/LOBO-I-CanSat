import time, math, board, busio
from digitalio import DigitalInOut
import microcontroller

# Sensores
import adafruit_mpu6050
import adafruit_ahtx0
import adafruit_bmp280

# LoRa (RFM9x / SX127x)
import adafruit_rfm9x

# ---------------- Configuración ----------------
LORA_FREQ_MHZ = 915.0        # Cambia a 868.0 o 433.0 si aplica
SEA_LEVEL_PRESSURE_PA = 101325.0  # Ajusta a tu presión local para altitud

# I2C0 -> AHT20 + BMP280  (GP8/GP9)
i2c0 = busio.I2C(scl=board.GP9, sda=board.GP8)

# Los tres sensores tienen direcciones distintas y pueden compartir I2C0.
# Esto evita la pareja inválida GP21/GP22 y el conflicto de GP21 con RST LoRa.
i2c_sensors = i2c0

# SPI + LoRa
spi = busio.SPI(clock=board.GP20, MOSI=board.GP17, MISO=board.GP19)
CS  = DigitalInOut(board.GP16)  # NSS
RST = DigitalInOut(board.GP21)  # RESET

# ---------------- Inicialización sensores ----------------
# AHT20
try:
    aht = adafruit_ahtx0.AHTx0(i2c0)
    aht_ok = True
except Exception as e:
    print("[WARN] AHT20 no disponible:", e)
    aht = None
    aht_ok = False

# BMP280
bmp = None
bmp_ok = False
for addr in (0x76, 0x77):
    try:
        bmp = adafruit_bmp280.Adafruit_BMP280_I2C(i2c0, address=addr)
        bmp_ok = True
        break
    except Exception:
        pass
if bmp_ok:
    bmp.sea_level_pressure = SEA_LEVEL_PRESSURE_PA / 100.0  # en hPa
    bmp.pressure_oversampling = adafruit_bmp280.OVERSCAN_X16
    bmp.temperature_oversampling = adafruit_bmp280.OVERSCAN_X2
    bmp.filter = adafruit_bmp280.FILTER_X16

# MPU6050
try:
    mpu = adafruit_mpu6050.MPU6050(i2c_sensors, address=0x68)  # AD0 a GND => 0x68
    mpu_ok = True
except Exception as e:
    print("[WARN] MPU6050 no disponible:", e)
    mpu = None
    mpu_ok = False

# ---------------- Inicialización LoRa ----------------
try:
    rfm9x = adafruit_rfm9x.RFM9x(spi, CS, RST, LORA_FREQ_MHZ)
    # Parámetros compatibles con tu receptor Arduino
    rfm9x.tx_power = 17               # 2..23 dBm según módulo
    rfm9x.signal_bandwidth = 125000   # 125 kHz
    rfm9x.coding_rate = 5             # 4/5
    rfm9x.spreading_factor = 9        # SF9
    print("[READY] LoRa OK @ %.0f MHz" % LORA_FREQ_MHZ)
except Exception as e:
    print("[ERR] Fallo LoRa:", e)
    rfm9x = None

print("AHT20:", "OK" if aht_ok else "FALLO")
print("BMP280:", "OK" if bmp_ok else "FALLO")
print("MPU6050:", "OK" if mpu_ok else "FALLO")

t0 = time.monotonic()

def altitude_m_from_pa(pressure_pa, sea_level_pa=SEA_LEVEL_PRESSURE_PA):
    if pressure_pa is None or pressure_pa <= 0 or math.isnan(pressure_pa):
        return float("nan")
    return 44330.0 * (1.0 - (pressure_pa / sea_level_pa) ** 0.1903)

while True:
    ms = int((time.monotonic() - t0) * 1000)

    # ---- AHT20 ----
    temp_c = float("nan")
    hum = float("nan")
    if aht_ok:
        try:
            temp_c = aht.temperature
            hum = aht.relative_humidity
        except Exception:
            pass

    # ---- BMP280 ----
    press_pa = float("nan")
    alt_m = float("nan")
    if bmp_ok:
        try:
            press_pa = bmp.pressure * 100.0  # hPa -> Pa
            alt_m = altitude_m_from_pa(press_pa, SEA_LEVEL_PRESSURE_PA)
        except Exception:
            pass

    # ---- MPU6050 ----
    gx = gy = gz = float("nan")
    if mpu_ok:
        try:
            # adafruit_mpu6050: gyro en rad/s
            gx, gy, gz = mpu.gyro
        except Exception:
            pass

    bmp_status  = 1 if bmp_ok else 0
    gps_status  = 0
    gyro_status = 1 if mpu_ok else 0

    csv = "{},{:.2f},{:.2f},{:.0f},{:.2f},{:.3f},{:.3f},{:.3f},{},{},{}".format(
        ms, temp_c, hum, press_pa, alt_m, gx, gy, gz, bmp_status, gps_status, gyro_status
    )

    print("[TX]", csv)
    if rfm9x:
        try:
            rfm9x.send(bytes(csv, "utf-8"))
        except Exception as e:
            print("[WARN] Fallo TX LoRa:", e)

    time.sleep(0.5)

    #SCL GP5
    #SDA GP6
    #
