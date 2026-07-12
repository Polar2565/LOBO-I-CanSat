# main.py — MicroPython en Raspberry Pi Pico
# Prueba de sensores: MPU6050 (0x68), AHT20 (0x38), BMP280 (0x76/0x77)
# Conectados al mismo bus I2C0 (SDA=GP4, SCL=GP5)

from machine import Pin, I2C
from time import sleep_ms, ticks_ms
import math

# ===== CONFIGURACIÓN I2C =====
I2C_ID = 0
I2C_SDA = 4   # GP4
I2C_SCL = 5   # GP5
I2C_FREQ = 400_000

# ===== DIRECCIONES =====
ADDR_MPU6050 = 0x68
ADDR_AHT20   = 0x38
ADDR_BMP280_1 = 0x76
ADDR_BMP280_2 = 0x77

# ===== DRIVERS BÁSICOS =====

class MPU6050:
    PWR_MGMT_1 = 0x6B
    ACCEL_XOUT_H = 0x3B
    GYRO_XOUT_H  = 0x43

    def __init__(self, i2c, addr=ADDR_MPU6050):
        self.i2c = i2c
        self.addr = addr
        self.i2c.writeto_mem(self.addr, self.PWR_MGMT_1, b'\x00')
        sleep_ms(50)

    def _read16s(self, reg):
        hi, lo = self.i2c.readfrom_mem(self.addr, reg, 2)
        val = (hi << 8) | lo
        if val & 0x8000:
            val -= 65536
        return val

    def read_accel(self):
        ax = self._read16s(self.ACCEL_XOUT_H)
        ay = self._read16s(self.ACCEL_XOUT_H + 2)
        az = self._read16s(self.ACCEL_XOUT_H + 4)
        return (ax/16384.0, ay/16384.0, az/16384.0)

    def read_gyro(self):
        gx = self._read16s(self.GYRO_XOUT_H)
        gy = self._read16s(self.GYRO_XOUT_H + 2)
        gz = self._read16s(self.GYRO_XOUT_H + 4)
        return (gx/131.0, gy/131.0, gz/131.0)

class AHT20:
    CMD_CALIBRATE = bytes([0xBE, 0x08, 0x00])
    CMD_TRIGGER   = bytes([0xAC, 0x33, 0x00])

    def __init__(self, i2c, addr=ADDR_AHT20):
        self.i2c = i2c
        self.addr = addr
        self.i2c.writeto(self.addr, self.CMD_CALIBRATE)
        sleep_ms(50)

    def read(self):
        self.i2c.writeto(self.addr, self.CMD_TRIGGER)
        sleep_ms(80)
        data = self.i2c.readfrom(self.addr, 6)
        raw_rh  = ((data[1]<<12)|(data[2]<<4)|(data[3]>>4)) & 0xFFFFF
        raw_t   = (((data[3]&0x0F)<<16)|(data[4]<<8)|data[5]) & 0xFFFFF
        rh = (raw_rh/(1<<20))*100
        t  = (raw_t /(1<<20))*200 - 50
        return t, rh

class BMP280:
    REG_CALIB00 = 0x88
    REG_CTRL_MEAS = 0xF4
    REG_CONFIG    = 0xF5
    REG_PRESS_MSB = 0xF7

    def __init__(self, i2c, addr=ADDR_BMP280_1):
        self.i2c = i2c
        self.addr = addr
        calib = self.i2c.readfrom_mem(self.addr, self.REG_CALIB00, 24)
        self._parse_calib(calib)
        self.i2c.writeto_mem(self.addr, self.REG_CTRL_MEAS, bytes([0b00100111]))
        self.i2c.writeto_mem(self.addr, self.REG_CONFIG, bytes([0b00000000]))
        self.t_fine = 0

    def _u16(self, b0,b1): return b0 | (b1<<8)
    def _s16(self, b0,b1):
        v=self._u16(b0,b1)
        if v&0x8000: v-=65536
        return v

    def _parse_calib(self,c):
        self.dig_T1=self._u16(c[0],c[1])
        self.dig_T2=self._s16(c[2],c[3])
        self.dig_T3=self._s16(c[4],c[5])
        self.dig_P1=self._u16(c[6],c[7])
        self.dig_P2=self._s16(c[8],c[9])
        self.dig_P3=self._s16(c[10],c[11])
        self.dig_P4=self._s16(c[12],c[13])
        self.dig_P5=self._s16(c[14],c[15])
        self.dig_P6=self._s16(c[16],c[17])
        self.dig_P7=self._s16(c[18],c[19])
        self.dig_P8=self._s16(c[20],c[21])
        self.dig_P9=self._s16(c[22],c[23])

    def _read_raw(self):
        d=self.i2c.readfrom_mem(self.addr,self.REG_PRESS_MSB,6)
        adc_p=(d[0]<<12)|(d[1]<<4)|(d[2]>>4)
        adc_t=(d[3]<<12)|(d[4]<<4)|(d[5]>>4)
        return adc_t,adc_p

    def read_temperature(self):
        adc_t,_=self._read_raw()
        var1=((adc_t/16384.0)-(self.dig_T1/1024.0))*self.dig_T2
        var2=(((adc_t/131072.0)-(self.dig_T1/8192.0))*((adc_t/131072.0)-(self.dig_T1/8192.0)))*self.dig_T3
        self.t_fine=int(var1+var2)
        return (var1+var2)/5120.0

    def read_pressure(self):
        if self.t_fine==0:self.read_temperature()
        _,adc_p=self._read_raw()
        var1=self.t_fine/2.0-64000.0
        var2=var1*var1*self.dig_P6/32768.0
        var2=var2+var1*self.dig_P5*2.0
        var2=var2/4.0+self.dig_P4*65536.0
        var1=(self.dig_P3*var1*var1/524288.0+self.dig_P2*var1)/524288.0
        var1=(1.0+var1/32768.0)*self.dig_P1
        if var1==0:return None
        p=1048576.0-adc_p
        p=(p-var2/4096.0)*6250.0/var1
        var1=self.dig_P9*p*p/2147483648.0
        var2=p*self.dig_P8/32768.0
        p=p+(var1+var2+self.dig_P7)/16.0
        return p

    def read(self):
        T=self.read_temperature()
        P=self.read_pressure()
        return T,P

def pressure_to_altitude(pa,p0=101325.0):
    if pa is None or pa<=0:return None
    return 44330.0*(1.0-(pa/p0)**(1/5.255))

# ===== INICIALIZACIÓN =====
i2c = I2C(I2C_ID, sda=Pin(I2C_SDA), scl=Pin(I2C_SCL), freq=I2C_FREQ)
print("I2C scan:", [hex(x) for x in i2c.scan()])

mpu=aht=bmp=None
devs=i2c.scan()

if ADDR_MPU6050 in devs:
    mpu=MPU6050(i2c)
    print("MPU6050 listo en 0x68")

if ADDR_AHT20 in devs:
    aht=AHT20(i2c)
    print("AHT20 listo en 0x38")

bmp_addr = ADDR_BMP280_1 if ADDR_BMP280_1 in devs else (ADDR_BMP280_2 if ADDR_BMP280_2 in devs else None)
if bmp_addr:
    bmp=BMP280(i2c,bmp_addr)
    print("BMP280 listo en",hex(bmp_addr))

if not any([mpu,aht,bmp]):
    print("No se detectaron sensores.")
    while True: sleep_ms(1000)

# ===== LOOP =====
print("\nLeyendo sensores cada segundo...\n")
while True:
    try:
        if mpu:
            ax,ay,az=mpu.read_accel()
            gx,gy,gz=mpu.read_gyro()
        if aht:
            ta,rh=aht.read()
        if bmp:
            tb,p=bmp.read()
            alt=pressure_to_altitude(p)
        print("---")
        if aht: print("AHT20  -> Temp: {:.2f}°C  Hum: {:.1f}%".format(ta,rh))
        if bmp: print("BMP280 -> Temp: {:.2f}°C  Pres: {:.0f}Pa  Alt: {:.1f}m".format(tb,p,alt))
        if mpu: print("MPU6050-> A[g]:{:+.2f},{:+.2f},{:+.2f}  G[dps]:{:+.1f},{:+.1f},{:+.1f}".format(ax,ay,az,gx,gy,gz))
        sleep_ms(1000)
    except KeyboardInterrupt:
        print("Fin de prueba.")
        break
    except Exception as e:
        print("Error:", e)
        sleep_ms(500)
