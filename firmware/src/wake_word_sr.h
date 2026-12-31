#pragma once
/**
 * ============================================================================
 * Edge AI Wake-Word "Alexa" (Espressif ESP-SR WakeNet9 - wn9_alexa)
 * - Chay 100% tren chip ESP32-S3 (Core 0, stack 16 KB), 0 byte gui mang luc cho
 * - Tai su dung truc tiep kenh I2S RX (g_i2sRx) tu audio_es8311.h
 * - clean() chi chay tren Core 0 (qua co g_wakeNeedClean) tranh xung dot 2 nhan
 * - Co khu DC offset + AGC muot + log nhip kiem tra moi 5 giay
 * ============================================================================
 */

#include <Arduino.h>
#include "audio_es8311.h"

extern "C" {
#include "model_path.h"
#include "esp_wn_iface.h"
#include "esp_wn_models.h"
}

static srmodel_list_t* g_srModels = nullptr;
static const esp_wn_iface_t* g_wnIface = nullptr;
static model_iface_data_t* g_wnData = nullptr;
static int g_wnChunkSamples = 480;
static TaskHandle_t g_wakeTaskHandle = nullptr;

static volatile bool g_wakeReady = false;
static volatile bool g_wakeEnabled = true;
static volatile bool g_wakePaused = false;
static volatile bool g_wakeIsPaused = true;
static volatile bool g_wakeDetected = false;
static volatile bool g_wakeNeedClean = false;
static volatile unsigned long g_wakeCooldownUntilMs = 0;

static void wakeWordTask(void* /*pv*/) {
  int16_t* stereoBuf = (int16_t*)malloc((size_t)g_wnChunkSamples * 2 * sizeof(int16_t));
  int16_t* monoBuf = (int16_t*)malloc((size_t)g_wnChunkSamples * sizeof(int16_t));
  if (!stereoBuf || !monoBuf) {
    Serial.println("[WAKE] Khong du RAM cap phat buffer cho WakeNet!");
    free(stereoBuf);
    free(monoBuf);
    g_wakeIsPaused = true;
    vTaskDelete(nullptr);
    return;
  }

  const size_t needBytes = (size_t)g_wnChunkSamples * 2 * sizeof(int16_t);
  float agcGain = 3.5f;
  unsigned long frames = 0;
  int maxRawPeak = 0;
  int maxBoostPeak = 0;
  unsigned long lastStatMs = millis();

  while (true) {
    if (!g_wakeReady || !g_wakeEnabled || g_wakePaused || !audioIsReady() || !g_i2sRx) {
      g_wakeIsPaused = true;
      vTaskDelay(pdMS_TO_TICKS(20));
      continue;
    }

    if (g_wakeNeedClean) {
      g_wakeNeedClean = false;
      // Khong goi g_wnIface->clean() vi esp-sr 2.6.2 co loi LoadProhibited trong dl_convq_queue_bzero (0xbaad567c)!
      // Thay vao do bom 6 khung im lang qua detect() de xoa bo dem cu an toan 100%.
      if (g_wnIface && g_wnData && g_wnIface->detect) {
        memset(monoBuf, 0, (size_t)g_wnChunkSamples * sizeof(int16_t));
        for (int k = 0; k < 6; k++) {
          g_wnIface->detect(g_wnData, monoBuf);
        }
      }
    }

    g_wakeIsPaused = false;
    size_t gotBytes = 0;
    esp_err_t err = i2s_channel_read(g_i2sRx, stereoBuf, needBytes, &gotBytes, pdMS_TO_TICKS(200));
    if (err != ESP_OK || gotBytes < needBytes) {
      vTaskDelay(pdMS_TO_TICKS(5));
      continue;
    }

    // 1. Tach kenh mono va khu DC offset
    int64_t sum = 0;
    for (int i = 0; i < g_wnChunkSamples; i++) {
      int16_t s = stereoBuf[i * 2 + g_micSlotOffset];
      monoBuf[i] = s;
      sum += s;
    }
    int32_t mean = (int32_t)(sum / g_wnChunkSamples);

    int32_t rawPeak = 0;
    for (int i = 0; i < g_wnChunkSamples; i++) {
      int32_t v = (int32_t)monoBuf[i] - mean;
      monoBuf[i] = (int16_t)constrain(v, -32767, 32767);
      int32_t av = (v < 0) ? -v : v;
      if (av > rawPeak) rawPeak = av;
    }

    // 2. Smooth running AGC de giong noi cach xa 0.5-1.5m dat muc WakeNet9 mong doi
    if (rawPeak > 0 && (float)rawPeak * agcGain > 22000.0f) {
      agcGain = max(1.0f, 16000.0f / (float)rawPeak);
    } else if (rawPeak > 350) {
      float target = min(7.0f, 14000.0f / (float)rawPeak);
      agcGain = agcGain * 0.85f + target * 0.15f;
    } else {
      agcGain = agcGain * 0.90f + 3.5f * 0.10f; // Hoi nhanh (~0.5s) sau tieng on manh
    }

    int32_t boostPeak = 0;
    for (int i = 0; i < g_wnChunkSamples; i++) {
      int32_t bv = (int32_t)((float)monoBuf[i] * agcGain);
      bv = constrain(bv, -32767, 32767);
      monoBuf[i] = (int16_t)bv;
      int32_t abv = (bv < 0) ? -bv : bv;
      if (abv > boostPeak) boostPeak = abv;
    }

    frames++;
    if (rawPeak > maxRawPeak) maxRawPeak = rawPeak;
    if (boostPeak > maxBoostPeak) maxBoostPeak = boostPeak;

    if (millis() - lastStatMs >= 5000UL) {
      Serial.printf("[WAKE] listening: frames=%lu, rawPeak=%d, boostPeak=%d, gain=%.1fx\n",
                    frames, maxRawPeak, maxBoostPeak, agcGain);
      maxRawPeak = 0;
      maxBoostPeak = 0;
      lastStatMs = millis();
    }

    // Kiem tra lai co pause truoc khi suy luan tranh xung dot voi Core 1
    if (g_wakePaused || !g_wakeEnabled) {
      g_wakeIsPaused = true;
      continue;
    }

    wakenet_state_t st = g_wnIface->detect(g_wnData, monoBuf);
    if (st != WAKENET_NO_DETECT) {
      Serial.printf("[WAKE] state=%d (rawPeak=%d, boostPeak=%d, gain=%.1fx)\n",
                    (int)st, rawPeak, boostPeak, agcGain);
    }
    if (st == WAKENET_DETECTED) {
      if (millis() < g_wakeCooldownUntilMs) {
        Serial.println("[WAKE] Ignored trigger during cooldown");
        g_wakeNeedClean = true;
        continue;
      }
      Serial.println("[WAKE] >>> Wake word DETECTED! <<<");
      g_wakeNeedClean = true;
      g_wakePaused = true;
      g_wakeIsPaused = true;
      g_wakeDetected = true;
    }
  }
}

inline bool wakeWordInit() {
  if (g_wakeReady) return true;

  g_srModels = esp_srmodel_init("model");
  if (!g_srModels || g_srModels->num <= 0) {
    Serial.println("[WAKE] Khong tim thay mo hinh trong phan vung 'model' (chay flash_wake_model.py)!");
    return false;
  }

  char* modelName = esp_srmodel_filter(g_srModels, ESP_WN_PREFIX, nullptr);
  if (!modelName) {
    Serial.println("[WAKE] Khong tim thay mo hinh WakeNet (wn*) trong srmodels.bin!");
    return false;
  }

  g_wnIface = esp_wn_handle_from_name(modelName);
  if (!g_wnIface) {
    Serial.printf("[WAKE] Khong lay duoc handle WakeNet cho '%s'!\n", modelName);
    return false;
  }

  g_wnData = g_wnIface->create(modelName, DET_MODE_90);
  if (!g_wnData) {
    Serial.printf("[WAKE] Tao instance WakeNet '%s' THAT BAI!\n", modelName);
    return false;
  }

  // Nguong 0.56 giam kich hoat nham tu TV/tieng on nen nhung van nhay voi giong that "Alexa"
  int setOk = g_wnIface->set_det_threshold(g_wnData, 0.56f, 1);

  g_wnChunkSamples = g_wnIface->get_samp_chunksize(g_wnData);
  int rate = g_wnIface->get_samp_rate(g_wnData);
  char* word = g_wnIface->get_word_name(g_wnData, 1);
  float thresh = g_wnIface->get_det_threshold(g_wnData, 1);

  Serial.printf("[WAKE] Ready: model=%s, word=%s, chunk=%d, rate=%d Hz, thresh=%.3f (setOk=%d)\n",
                modelName, word ? word : "?", g_wnChunkSamples, rate, thresh, setOk);

  g_wakeReady = true;
  g_wakePaused = false;
  g_wakeIsPaused = false;
  g_wakeNeedClean = false;

  BaseType_t rc = xTaskCreatePinnedToCore(
    wakeWordTask,
    "wake_word_sr",
    16384, // Tang stack len 16 KB tranh tran stack tren Core 0 khi chay wakenet9l
    nullptr,
    2,
    &g_wakeTaskHandle,
    0 // Core 0 de khong chan UI / MQTT o Core 1
  );
  if (rc != pdPASS) {
    Serial.println("[WAKE] Tao task FreeRTOS wake_word_sr THAT BAI!");
    g_wakeReady = false;
    return false;
  }
  return true;
}

inline void wakeWordPause() {
  if (!g_wakeReady) return;
  g_wakePaused = true;
  unsigned long start = millis();
  while (!g_wakeIsPaused && (millis() - start < 250UL)) {
    delay(5);
  }
}

inline void wakeWordResume() {
  if (!g_wakeReady) return;
  g_wakeNeedClean = true;
  g_wakeDetected = false;
  g_wakeCooldownUntilMs = millis() + 900UL;
  g_wakePaused = false;
}

inline bool wakeWordConsumeDetected() {
  if (!g_wakeDetected) return false;
  g_wakeDetected = false;
  return true;
}

inline void wakeWordSetEnabled(bool en) {
  g_wakeEnabled = en;
  if (!en) {
    wakeWordPause();
    g_wakeDetected = false;
  } else if (g_wakeReady) {
    wakeWordResume();
  }
  Serial.printf("[WAKE] Enabled = %s\n", en ? "ON" : "OFF");
}
