#pragma once

// ============================================================================
// Che do gia lap cam bien khi chua gan cam bien roi:
// - 0: Phan cung thuc te (mac dinh; hien "Chua co du lieu" neu chua gan cam bien)
// - 1: Gia lap nhiet do, do am, anh sang, PIR tren mach de kiem thu giao dien
// ============================================================================
#define USE_MOCK_SENSORS 0

// ============================================================================
// Cam bien chuyen dong PIR tren cong Expansion IO2:
// - 0: Chua gan cam bien PIR (tranh nhieu pin troi)
// - 1: Da gan cam bien PIR vao GPIO 2
// ============================================================================
#define HAS_PIR_SENSOR 0

#define DEVICE_ID "es3c28p-01"

// --- LCD 2.8" ILI9341V (SPI) ---
#define PIN_LCD_MOSI 11
#define PIN_LCD_SCLK 12
#define PIN_LCD_MISO 13
#define PIN_LCD_CS   10
#define PIN_LCD_DC   46
#define PIN_LCD_BL   45
#define PIN_LCD_RST  -1

// --- Cam ung dien dung FT6336G (I2C 0x38) & I2C mo rong ---
#define PIN_I2C_SDA   16
#define PIN_I2C_SCL   15
#define PIN_TOUCH_INT 17
#define PIN_TOUCH_RST 18

// --- Audio Codec ES8311 (I2C 0x18 + I2S Full-Duplex) ---
// Theo schematic chinh thuc LCDWiki ES3C28P (2.8inch_ESP32-S3_Display_Schematic.pdf):
// - IO6 (I2S_DO) -> ES8311 pin 7 (ASDOUT) = DIN (Mic vao ESP32-S3)
// - IO8 (I2S_DI) -> ES8311 pin 9 (DSDIN)  = DOUT (Loa ra tu ESP32-S3)
#define PIN_AUDIO_PA_EN 1 // Muc LOW de bat khuech dai loa SC8002B (SHUTDOWN active-LOW)
#define PIN_I2S_MCLK    4 // ES8311 pin 2 (MCLK)
#define PIN_I2S_BCLK    5 // ES8311 pin 6 (SCLK)
#define PIN_I2S_DIN     6 // ES8311 pin 7 (ASDOUT - Mic -> ESP32-S3)
#define PIN_I2S_LRCK    7 // ES8311 pin 8 (LRCK)
#define PIN_I2S_DOUT    8 // ES8311 pin 9 (DSDIN  - ESP32-S3 -> Loa)

// --- Khe the nho MicroSD (SDIO) ---
#define PIN_SD_CLK 38
#define PIN_SD_D0  39
#define PIN_SD_CMD 40
#define PIN_SD_D1  41
#define PIN_SD_D2  48
#define PIN_SD_D3  47

// --- Tien ich tren board ---
#define PIN_BOARD_RGB_LED 42
#define PIN_BAT_ADC       9
#define PIN_BOOT_BTN      0

// --- Cong mo rong Expansion (IO2, IO3, IO14, IO21 - muc logic 3.3V) ---
#define PIN_PIR         2
#define PIN_RELAY_LIGHT 3
#define PIN_RELAY_FAN   14
#define PIN_EXP_EXTRA   21
