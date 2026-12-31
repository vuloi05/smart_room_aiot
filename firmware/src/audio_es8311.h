#pragma once
/**
 * ============================================================================
 * Driver Audio Codec ES8311 (I2C 0x18 + ESP-IDF I2S STD Full-Duplex) cho ES3C28P
 * - Dung truc tiep driver/i2s_std.h (tranh loi wrapper ESP_I2S tren IDF 5.5+/6.x)
 * - Khoi tao thanh ghi ES8311 bam sat driver chinh thuc Espressif es8311.c
 * - Thu am Mic: 16 kHz, 16-bit mono PCM (luu tam trong PSRAM 8 MB)
 * - Phat Loa  : Am bao mem qua SC8002B (PA_EN LOW + warm-up 140ms cho tu C41)
 * ============================================================================
 */

#include <Arduino.h>
#include <Wire.h>
#include <driver/i2s_std.h>
#include <esp_err.h>
#include <math.h>
#include "board_pins.h"

#define ES8311_I2C_ADDR     0x18
#define AUDIO_SAMPLE_RATE   16000
#define AUDIO_MAX_REC_SEC   4
#define AUDIO_MAX_SAMPLES   (AUDIO_SAMPLE_RATE * AUDIO_MAX_REC_SEC) // 64000 mau = 128 KB
#define AUDIO_FRAME_SAMPLES 640                                      // 40 ms / khung

static i2s_chan_handle_t g_i2sTx = nullptr;
static i2s_chan_handle_t g_i2sRx = nullptr;
static bool g_i2sStarted = false;
static bool g_es8311Ready = false;
static int16_t* g_recBuf = nullptr;
static int g_micSlotOffset = 0; // 0 = Left (L), 1 = Right (R)

inline bool es8311WriteReg(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(ES8311_I2C_ADDR);
  Wire.write(reg);
  Wire.write(val);
  return (Wire.endTransmission() == 0);
}

inline int es8311ReadReg(uint8_t reg) {
  Wire.beginTransmission(ES8311_I2C_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return -1;
  if (Wire.requestFrom((uint8_t)ES8311_I2C_ADDR, (uint8_t)1) != 1) return -1;
  return Wire.read();
}

inline bool es8311WriteRegChecked(uint8_t reg, uint8_t val) {
  if (!es8311WriteReg(reg, val)) {
    Serial.printf("[AUDIO] Write reg 0x%02X=0x%02X FAILED!\n", reg, val);
    return false;
  }
  return true;
}

inline bool audioIsReady() {
  return g_i2sStarted && g_es8311Ready && (g_recBuf != nullptr);
}

inline int16_t* audioGetRecBuffer() {
  return g_recBuf;
}

inline bool audioStartI2S() {
  if (g_i2sStarted) return true;

  i2s_chan_config_t chan_cfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  chan_cfg.auto_clear_after_cb = true;

  esp_err_t errNew = i2s_new_channel(&chan_cfg, &g_i2sTx, &g_i2sRx);
  Serial.printf("[AUDIO] i2s_new_channel: %s\n", esp_err_to_name(errNew));
  if (errNew != ESP_OK) return false;

  i2s_std_config_t std_cfg = {
    .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(AUDIO_SAMPLE_RATE),
    .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
    .gpio_cfg = {
      .mclk = (gpio_num_t)PIN_I2S_MCLK,
      .bclk = (gpio_num_t)PIN_I2S_BCLK,
      .ws   = (gpio_num_t)PIN_I2S_LRCK,
      .dout = (gpio_num_t)PIN_I2S_DOUT,
      .din  = (gpio_num_t)PIN_I2S_DIN,
      .invert_flags = {
        .mclk_inv = false,
        .bclk_inv = false,
        .ws_inv   = false,
      },
    },
  };
  std_cfg.clk_cfg.mclk_multiple = I2S_MCLK_MULTIPLE_256;

  // Khoi tao CA HAI kenh TX va RX truoc khi enable bat ky kenh nao (chuan full-duplex ESP-IDF)
  esp_err_t errInitTx = i2s_channel_init_std_mode(g_i2sTx, &std_cfg);
  Serial.printf("[AUDIO] i2s_channel_init_std_mode(TX): %s\n", esp_err_to_name(errInitTx));
  esp_err_t errInitRx = i2s_channel_init_std_mode(g_i2sRx, &std_cfg);
  Serial.printf("[AUDIO] i2s_channel_init_std_mode(RX): %s\n", esp_err_to_name(errInitRx));
  if (errInitTx != ESP_OK || errInitRx != ESP_OK) {
    return false;
  }

  esp_err_t errEnTx = i2s_channel_enable(g_i2sTx);
  Serial.printf("[AUDIO] i2s_channel_enable(TX): %s\n", esp_err_to_name(errEnTx));
  esp_err_t errEnRx = i2s_channel_enable(g_i2sRx);
  Serial.printf("[AUDIO] i2s_channel_enable(RX): %s\n", esp_err_to_name(errEnRx));
  if (errEnTx != ESP_OK || errEnRx != ESP_OK) {
    return false;
  }

  g_i2sStarted = true;
  Serial.printf("[AUDIO] I2S Full-Duplex started (%d Hz, 16-bit stereo, MCLK=IO%d, BCLK=IO%d, WS=IO%d, DIN=IO%d, DOUT=IO%d)\n",
                AUDIO_SAMPLE_RATE, PIN_I2S_MCLK, PIN_I2S_BCLK, PIN_I2S_LRCK, PIN_I2S_DIN, PIN_I2S_DOUT);
  return true;
}

/**
 * Khoi tao thanh ghi ES8311 bam sat trinh tu chinh thuc Espressif es8311.c
 * (MCLK = 4.096 MHz, Fs = 16 kHz, 16-bit Philips I2S Slave, analog MIC1P/MIC1N).
 */
inline bool audioInitEs8311OnWire() {
  if (!g_i2sStarted) return false;

  int id1 = es8311ReadReg(0xFD);
  int id2 = es8311ReadReg(0xFE);
  if (id1 < 0 || id2 < 0) {
    Serial.println("[AUDIO] Khong doc duoc ES8311 tai I2C 0x18!");
    return false;
  }
  Serial.printf("[AUDIO] ES8311 Chip ID: 0x%02X%02X\n", id1 & 0xFF, id2 & 0xFF);

  bool ok = true;

  // 1. Reset & Power-on CSM ngay sau reset (khop es8311_init)
  ok &= es8311WriteRegChecked(0x00, 0x1F);
  delay(20);
  ok &= es8311WriteRegChecked(0x00, 0x00);
  ok &= es8311WriteRegChecked(0x00, 0x80); // Power-on CSM, I2S Slave mode

  // 2. Clock config: MCLK tu chan MCLK pin, bat toan bo clock (0x3F)
  ok &= es8311WriteRegChecked(0x01, 0x3F);

  // 3. Read-modify-write 0x02: pre_div=1 (0), pre_multi=1x (0)
  int r02 = es8311ReadReg(0x02);
  if (r02 < 0) {
    Serial.println("[AUDIO] Read reg 0x02 FAILED!");
    ok = false;
  } else {
    ok &= es8311WriteRegChecked(0x02, (uint8_t)((r02 & 0x07) | 0x00));
  }

  // 4. ADC/DAC OSR & clock div cho MCLK=4.096 MHz, Fs=16 kHz
  ok &= es8311WriteRegChecked(0x03, 0x10);
  ok &= es8311WriteRegChecked(0x04, 0x10);
  ok &= es8311WriteRegChecked(0x05, 0x00);

  // 5. Read-modify-write 0x06: bclk_div=4 (0x03), sclk_inv=0
  int r06 = es8311ReadReg(0x06);
  if (r06 < 0) {
    Serial.println("[AUDIO] Read reg 0x06 FAILED!");
    ok = false;
  } else {
    ok &= es8311WriteRegChecked(0x06, (uint8_t)((r06 & 0xC0) | 0x03));
  }

  // 6. Read-modify-write 0x07: lrck_h=0
  int r07 = es8311ReadReg(0x07);
  if (r07 < 0) {
    Serial.println("[AUDIO] Read reg 0x07 FAILED!");
    ok = false;
  } else {
    ok &= es8311WriteRegChecked(0x07, (uint8_t)((r07 & 0xC0) | 0x00));
  }

  // 7. lrck_l = 0xFF (/256 -> 16 kHz)
  ok &= es8311WriteRegChecked(0x08, 0xFF);

  // 8. SDP In / Out: 16-bit Philips I2S
  ok &= es8311WriteRegChecked(0x09, 0x0C);
  ok &= es8311WriteRegChecked(0x0A, 0x0C);

  // 9. Power & system blocks (khop es8311_init)
  ok &= es8311WriteRegChecked(0x0D, 0x01); // Power up analog circuitry
  ok &= es8311WriteRegChecked(0x0E, 0x02); // Enable analog PGA, enable ADC modulator
  ok &= es8311WriteRegChecked(0x12, 0x00); // Power up DAC
  ok &= es8311WriteRegChecked(0x13, 0x10); // Enable output to HP drive
  ok &= es8311WriteRegChecked(0x1C, 0x6A); // ADC EQ bypass, DC offset cancel
  ok &= es8311WriteRegChecked(0x37, 0x08); // Bypass DAC EQ

  // 10. Analog MIC1P/MIC1N + PGA + ADC gain (tang gain cho khoang cach noi trong phong)
  ok &= es8311WriteRegChecked(0x14, 0x1A); // Analog MIC, 30 dB PGA gain
  ok &= es8311WriteRegChecked(0x16, 0x06); // ES8311_MIC_GAIN_36DB
  ok &= es8311WriteRegChecked(0x17, 0xD4); // ADC digital volume cao hon, tranh be tieng

  // 11. DAC unmute + am luong vua phai (0xAE) giam dong dinh SC8002B tranh sut ap USB
  ok &= es8311WriteRegChecked(0x31, 0x00); // Unmute DAC
  ok &= es8311WriteRegChecked(0x32, 0xAE); // DAC volume (~-8.5 dB so voi 0xBF)

  if (!g_recBuf) {
    if (psramFound()) {
      g_recBuf = (int16_t*)ps_malloc(AUDIO_MAX_SAMPLES * sizeof(int16_t));
    }
    if (!g_recBuf) {
      g_recBuf = (int16_t*)malloc(AUDIO_MAX_SAMPLES * sizeof(int16_t));
    }
  }

  if (!g_recBuf) {
    Serial.println("[AUDIO] Cap phat bo dem ghi am THAT BAI!");
    return false;
  }

  g_es8311Ready = ok;
  delay(100); // Cho VMID & ADC on dinh
  Serial.printf("[AUDIO] Regs: 00=%02X 01=%02X 09=%02X 0A=%02X 0D=%02X 0E=%02X 12=%02X 13=%02X 14=%02X 16=%02X 17=%02X 31=%02X 32=%02X\n",
                es8311ReadReg(0x00) & 0xFF, es8311ReadReg(0x01) & 0xFF,
                es8311ReadReg(0x09) & 0xFF, es8311ReadReg(0x0A) & 0xFF,
                es8311ReadReg(0x0D) & 0xFF, es8311ReadReg(0x0E) & 0xFF,
                es8311ReadReg(0x12) & 0xFF, es8311ReadReg(0x13) & 0xFF,
                es8311ReadReg(0x14) & 0xFF, es8311ReadReg(0x16) & 0xFF,
                es8311ReadReg(0x17) & 0xFF, es8311ReadReg(0x31) & 0xFF,
                es8311ReadReg(0x32) & 0xFF);
  Serial.printf("[AUDIO] ES8311 ready=%s, recBuf=%u bytes (%s)\n",
                g_es8311Ready ? "YES" : "NO",
                (unsigned)(AUDIO_MAX_SAMPLES * sizeof(int16_t)),
                psramFound() ? "PSRAM" : "SRAM");
  return g_es8311Ready;
}

/**
 * Doc 1 khung am thanh mono 16-bit tu I2S RX va tra ve RMS (dung cho VAD).
 */
inline int audioReadMicFrame(int16_t* monoOut, size_t samples) {
  if (!g_i2sRx) return 0;
  static int16_t stereoTmp[AUDIO_FRAME_SAMPLES * 2];
  size_t remaining = samples;
  size_t written = 0;
  int64_t sumSq = 0;

  while (remaining > 0) {
    size_t chunk = (remaining > AUDIO_FRAME_SAMPLES) ? AUDIO_FRAME_SAMPLES : remaining;
    size_t needBytes = chunk * 2 * sizeof(int16_t);
    size_t gotBytes = 0;
    esp_err_t err = i2s_channel_read(g_i2sRx, stereoTmp, needBytes, &gotBytes, pdMS_TO_TICKS(500));
    if (err != ESP_OK || gotBytes == 0) {
      Serial.printf("[AUDIO] i2s_channel_read err=%s gotBytes=%u\n", esp_err_to_name(err), (unsigned)gotBytes);
      break;
    }
    size_t gotSamples = gotBytes / (2 * sizeof(int16_t));
    if (gotSamples == 0) break;

    for (size_t i = 0; i < gotSamples; i++) {
      int16_t s = stereoTmp[i * 2 + g_micSlotOffset];
      monoOut[written + i] = s;
      sumSq += (int32_t)s * (int32_t)s;
    }
    written += gotSamples;
    remaining -= gotSamples;
  }

  if (written == 0) return 0;
  return (int)sqrtf((float)sumSq / (float)written);
}

inline int audioProbeMicRms() {
  if (!audioIsReady()) return -1;
  static int16_t stereoTmp[AUDIO_FRAME_SAMPLES * 2];
  size_t needBytes = AUDIO_FRAME_SAMPLES * 2 * sizeof(int16_t);
  size_t gotBytes = 0;
  esp_err_t err = ESP_OK;

  // Bo 4 khung dau de bo loc ADC & MCLK on dinh
  for (int k = 0; k < 5; k++) {
    gotBytes = 0;
    err = i2s_channel_read(g_i2sRx, stereoTmp, needBytes, &gotBytes, pdMS_TO_TICKS(500));
  }
  size_t gotSamples = gotBytes / (2 * sizeof(int16_t));
  int64_t sumL = 0, sumR = 0;
  int32_t minL = 32767, maxL = -32768, minR = 32767, maxR = -32768;
  for (size_t i = 0; i < gotSamples; i++) {
    int32_t sL = stereoTmp[i * 2];
    int32_t sR = stereoTmp[i * 2 + 1];
    sumL += sL * sL;
    sumR += sR * sR;
    if (sL < minL) minL = sL;
    if (sL > maxL) maxL = sL;
    if (sR < minR) minR = sR;
    if (sR > maxR) maxR = sR;
  }
  int rmsL = (gotSamples > 0) ? (int)sqrtf((float)sumL / (float)gotSamples) : 0;
  int rmsR = (gotSamples > 0) ? (int)sqrtf((float)sumR / (float)gotSamples) : 0;
  if (rmsR > rmsL * 2) {
    g_micSlotOffset = 1;
  } else {
    g_micSlotOffset = 0;
  }
  Serial.printf("[AUDIO] Mic self-test: rmsL=%d [%ld..%ld], rmsR=%d [%ld..%ld], gotBytes=%u, err=%s, slot=%s, raw=[%d,%d,%d,%d]\n",
                rmsL, (long)minL, (long)maxL, rmsR, (long)minR, (long)maxR,
                (unsigned)gotBytes, esp_err_to_name(err), g_micSlotOffset == 0 ? "L" : "R",
                (gotSamples >= 2) ? (int)stereoTmp[0] : 0,
                (gotSamples >= 2) ? (int)stereoTmp[1] : 0,
                (gotSamples >= 2) ? (int)stereoTmp[2] : 0,
                (gotSamples >= 2) ? (int)stereoTmp[3] : 0);
  return max(rmsL, rmsR);
}

inline void audioWriteSilenceMs(int ms) {
  if (!g_i2sTx || ms <= 0) return;
  static int16_t zeros[128 * 2];
  memset(zeros, 0, sizeof(zeros));
  int totalSamples = (AUDIO_SAMPLE_RATE * ms) / 1000;
  int sent = 0;
  while (sent < totalSamples) {
    int count = min(128, totalSamples - sent);
    size_t written = 0;
    i2s_channel_write(g_i2sTx, zeros, count * 2 * sizeof(int16_t), &written, pdMS_TO_TICKS(500));
    sent += count;
  }
}

/**
 * Bat ampli SC8002B va day 140ms du lieu im lang de nap tu BYPASS C41 (1uF) chong pop/mute.
 */
inline void audioPaOn() {
  digitalWrite(PIN_AUDIO_PA_EN, LOW);
  audioWriteSilenceMs(140);
}

inline void audioPaOff() {
  audioWriteSilenceMs(30);
  digitalWrite(PIN_AUDIO_PA_EN, HIGH);
}

/**
 * Phat 1 not sin mem ra loa ngoai (goi ben trong audioPaOn()/audioPaOff()).
 */
inline void audioPlayToneRaw(float freqHz, int durationMs, float amp = 0.36f) {
  if (!g_i2sStarted || !g_es8311Ready || !g_i2sTx) return;
  const int totalSamples = (AUDIO_SAMPLE_RATE * durationMs) / 1000;
  const int fadeSamples = min(totalSamples / 4, (AUDIO_SAMPLE_RATE * 8) / 1000);
  static int16_t stereoChunk[128 * 2];

  int produced = 0;
  while (produced < totalSamples) {
    int count = min(128, totalSamples - produced);
    for (int i = 0; i < count; i++) {
      int idx = produced + i;
      float env = 1.0f;
      if (fadeSamples > 0 && idx < fadeSamples) {
        env = (float)idx / (float)fadeSamples;
      } else if (fadeSamples > 0 && idx > totalSamples - fadeSamples) {
        env = (float)(totalSamples - idx) / (float)fadeSamples;
      }
      float val = sinf(2.0f * (float)M_PI * freqHz * ((float)idx / (float)AUDIO_SAMPLE_RATE));
      int16_t s = (int16_t)(val * env * amp * 32767.0f);
      stereoChunk[i * 2] = s;
      stereoChunk[i * 2 + 1] = s;
    }
    size_t written = 0;
    i2s_channel_write(g_i2sTx, stereoChunk, count * 2 * sizeof(int16_t), &written, pdMS_TO_TICKS(500));
    produced += count;
  }
}

inline void audioChimeBoot() {
  if (!g_i2sStarted || !g_es8311Ready) return;
  audioPaOn();
  audioPlayToneRaw(523.25f, 95, 0.22f); // C5
  audioWriteSilenceMs(25);
  audioPlayToneRaw(783.99f, 130, 0.24f); // G5
  audioPaOff();
}

inline void audioChimeStart() {
  if (!g_i2sStarted || !g_es8311Ready) return;
  audioPaOn();
  audioPlayToneRaw(660.0f, 85, 0.22f); // E5
  audioWriteSilenceMs(20);
  audioPlayToneRaw(880.0f, 110, 0.24f); // A5
  audioPaOff();
}

inline void audioChimeStop() {
  if (!g_i2sStarted || !g_es8311Ready) return;
  audioPaOn();
  audioPlayToneRaw(620.0f, 95, 0.22f);
  audioPaOff();
}

inline void audioChimeOk() {
  if (!g_i2sStarted || !g_es8311Ready) return;
  audioPaOn();
  audioPlayToneRaw(587.33f, 80, 0.22f); // D5
  audioWriteSilenceMs(18);
  audioPlayToneRaw(783.99f, 80, 0.24f); // G5
  audioWriteSilenceMs(18);
  audioPlayToneRaw(1046.5f, 130, 0.26f); // C6
  audioPaOff();
}

inline void audioChimeError() {
  if (!g_i2sStarted || !g_es8311Ready) return;
  audioPaOn();
  audioPlayToneRaw(330.0f, 115, 0.22f); // E4
  audioWriteSilenceMs(35);
  audioPlayToneRaw(246.94f, 150, 0.24f); // B3
  audioPaOff();
}
