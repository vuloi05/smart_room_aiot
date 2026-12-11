/**
 * ============================================================================
 * Rule Engine (Slide 3.4.3.11 — Bo may luat & Chuoi luat: Create / Clear Alarm)
 * ============================================================================
 * Tach rieng logic danh gia nguong canh bao khoi tầng HTTP/MQTT:
 * - OVER_TEMP Create Alarm: khi temp >= tempThreshold (co chong trung lap)
 * - OVER_TEMP Clear Alarm : khi temp < tempThreshold - 0.5 C (hysteresis chong dao dong)
 */
import { Alert } from './models.js';

const TEMP_HYSTERESIS = 0.5;

export async function evaluateTelemetryRules({ deviceId, entry, config, broadcast }) {
  if (!config || !entry || !Number.isFinite(entry.temp)) return null;

  const threshold = Number(config.tempThreshold ?? 30.0);
  const openAlarm = await Alert.findOne({
    deviceId,
    type: 'OVER_TEMP',
    status: { $in: ['ACTIVE', 'ACKNOWLEDGED'] }
  }).sort({ createdAt: -1 });

  // Nhánh 1: Vượt ngưỡng -> Tạo mới cảnh báo (hoặc cập nhật giá trị nếu đã mở)
  if (entry.temp >= threshold) {
    if (!openAlarm) {
      const created = await Alert.create({
        deviceId,
        type: 'OVER_TEMP',
        severity: 'warning',
        status: 'ACTIVE',
        message: `Nhiệt độ phòng đạt ${entry.temp.toFixed(1)} °C (vượt ngưỡng ${threshold.toFixed(1)} °C)`,
        value: entry.temp
      });
      broadcast('alert', created);
      return { action: 'CREATED', alert: created };
    }

    openAlarm.value = entry.temp;
    openAlarm.message = `Nhiệt độ phòng đạt ${entry.temp.toFixed(1)} °C (vượt ngưỡng ${threshold.toFixed(1)} °C)`;
    await openAlarm.save();
    broadcast('alert_update', openAlarm);
    return { action: 'UPDATED', alert: openAlarm };
  }

  // Nhánh 2: Hạ xuống dưới ngưỡng có trễ 0.5°C -> Clear Alarm tự động
  if (openAlarm && entry.temp <= threshold - TEMP_HYSTERESIS) {
    openAlarm.status = 'CLEARED';
    openAlarm.clearedAt = new Date();
    openAlarm.message = `Nhiệt độ đã hạ xuống ${entry.temp.toFixed(1)} °C (dưới ngưỡng ${threshold.toFixed(1)} °C)`;
    await openAlarm.save();
    broadcast('alert_update', openAlarm);
    return { action: 'CLEARED', alert: openAlarm };
  }

  return null;
}

export async function recordDeviceAlert({ deviceId, type, severity, message, value, broadcast }) {
  const existing = await Alert.findOne({
    deviceId,
    type: type || 'DEVICE_ALERT',
    status: { $in: ['ACTIVE', 'ACKNOWLEDGED'] }
  }).sort({ createdAt: -1 });

  if (existing) {
    return existing;
  }

  const created = await Alert.create({
    deviceId,
    type: type || 'DEVICE_ALERT',
    severity: severity || 'warning',
    status: 'ACTIVE',
    message: message || 'Cảnh báo từ thiết bị IoT',
    value: value ?? null
  });
  broadcast('alert', created);
  return created;
}
