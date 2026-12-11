# Hợp đồng giao tiếp hệ thống (MQTT, REST API, WebSocket & DB)

Tài liệu chuẩn chung cho 3 thành viên nhóm `smart_room_aiot`. Mọi thay đổi định dạng payload đều phải cập nhật tại đây trước khi sửa code.

---

## 1. Giao tiếp MQTT (`tcp://<HOST>:1883` | `ws://<HOST>:9001`)

### 1.1. `room/telemetry` — ESP32-S3 → Server (định kỳ mỗi 3 giây)
```json
{
  "deviceId": "es3c28p-01",
  "temp": 29.4,
  "humid": 63.2,
  "lux": 185,
  "motion": 1,
  "light": true,
  "fan": false,
  "mode": "AUTO",
  "mock": true,
  "ts": 1795840000
}
```

### 1.2. `room/command` — Server → ESP32-S3 (khi có lệnh từ Web hoặc Voice AI)
Các trường đều là tùy chọn (chỉ gửi trường cần thay đổi):
```json
{
  "light": true,
  "fan": false,
  "mode": "MANUAL",
  "tempThreshold": 30.0,
  "luxThreshold": 120,
  "pirTimeoutSec": 15,
  "source": "web"
}
```

### 1.3. `room/state` — ESP32-S3 → Server (gửi ngay khi trạng thái Đèn/Quạt/Mode đổi)
```json
{
  "deviceId": "es3c28p-01",
  "light": true,
  "fan": false,
  "mode": "MANUAL",
  "source": "touch",
  "ts": 1795840012
}
```
- `source`: `"touch"` | `"auto"` | `"web"` | `"voice"`.

### 1.4. `room/alert` — ESP32-S3 → Server (khi vượt ngưỡng cảnh báo)
```json
{
  "deviceId": "es3c28p-01",
  "type": "OVER_TEMP",
  "severity": "warning",
  "message": "Nhiet do vuot nguong 30.0 C (hien tai 33.4 C)",
  "value": 33.4,
  "ts": 1795840025
}
```

---

## 2. REST API (`http://<HOST>:3000/api`)

| Method & Path | Người gọi | Mô tả & Payload |
| :--- | :--- | :--- |
| `GET /api/health` | Web / DevOps | Kiểm tra trạng thái `{ ok, mongo, mqtt, uptimeSec }` |
| `GET /api/state` | Web | Lấy đồng thời `{ state, config }` mới nhất |
| `GET /api/config` | ESP32 / Web | Tải cấu hình ngưỡng `{ tempThreshold, luxThreshold, pirTimeoutSec, mode }` |
| `PUT /api/config` | Web | Cập nhật ngưỡng tự động → lưu MongoDB + publish sang `room/command` |
| `POST /api/command` | Web | Gửi lệnh điều khiển `{ light?, fan?, mode?, source? }` → publish `room/command` |
| `GET /api/telemetry?limit=60` | Web | Lấy lịch sử cảm biến theo thứ tự thời gian tăng dần để vẽ biểu đồ |
| `POST /api/telemetry/batch` | ESP32 (MicroSD) | Nạp bù mảng dữ liệu lưu đệm khi mất mạng: `{ deviceId, items: [...] }` |
| `GET /api/alerts?limit=30` | Web | Lấy danh sách cảnh báo mới nhất |
| `POST /api/voice-command` | ESP32 / Web | Nhận `{ text }` hoặc `{ audioBase64, mimeType }` hoặc raw `audio/wav`; phân tích lệnh AI → bắn `room/command` → trả `{ transcript, actions, reply_code, reply_text }` |
| `GET /api/voice-logs?limit=20` | Web | Lịch sử các câu lệnh giọng nói đã thực thi |

### Định dạng JSON chuẩn cho Kịch bản 4 (Voice AI)
```json
{
  "transcript": "Nóng quá, bật quạt lên giúp tôi",
  "actions": {
    "light": null,
    "fan": true,
    "mode": "MANUAL"
  },
  "reply_code": "FAN_ON",
  "reply_text": "Đã bật quạt phòng và chuyển sang chế độ thủ công."
}
```

---

## 3. WebSocket Realtime (`ws://<HOST>:3000/ws`)

Mọi thông điệp đẩy từ Server xuống Web Client có dạng:
```json
{
  "event": "telemetry | state | config | alert | voice",
  "data": { }
}
```

---

## 4. Lược đồ MongoDB (`smart_room_aiot`)

- **`telemetry_logs`**: `{ deviceId, temp, humid, lux, motion, light, fan, mode, mock, ts, createdAt }`
- **`device_states`**: `{ deviceId, light, fan, mode, online, lastSeen, latestTelemetry }`
- **`room_configs`**: `{ key: "default", tempThreshold, luxThreshold, pirTimeoutSec, mode, updatedAt }`
- **`alerts`**: `{ deviceId, type, severity, message, value, createdAt }`
- **`voice_logs`**: `{ deviceId, transcript, actions, replyCode, replyText, provider, createdAt }`
