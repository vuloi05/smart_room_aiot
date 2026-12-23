# Hợp đồng giao tiếp hệ thống (MQTTS mTLS, REST API, WebSocket & DB)

Tài liệu chuẩn chung cho 3 thành viên nhóm `smart_room_aiot`. Mọi thay đổi định dạng payload hoặc bảo mật đều phải cập nhật tại đây trước khi sửa code.

---

## 1. Giao tiếp MQTTS (`mqtts://<HOST>:8883` — bắt buộc mTLS)

> Theo **IT4735 `v2026_Ch4` mục 4.4.3** (tr. 46–54) và **OWASP I2/I7**: cổng `1883` và `9001` không mã hóa đã được **đóng hoàn toàn**. Broker `eclipse-mosquitto:2` chỉ lắng nghe cổng **`8883`** với `tls_version tlsv1.2`, `require_certificate true`, `use_identity_as_username true`, `allow_anonymous false`.
>
> Bộ chứng thư CA nội bộ X.509 (`SAN` đủ DNS/IP) được sinh bằng script: `./infra/mosquitto/gen_certs.sh` (mọi khóa riêng `*.key`, `infra/mosquitto/certs/`, `firmware/src/certs.h` đều đã `.gitignore`).

### Quy ước Topic phân cấp (`IT4735 v2026_Ch2` mục 2.4.3, tr. 74)
`smartroom/<deviceId>/<channel>` (dùng `deviceId` bất biến: `es3c28p-01`, `esp32-sensor-01`). Mọi bản tin có `schemaVersion: 1` và `ts` chuẩn **UTC epoch giây** (đồng bộ qua NTP trên ESP32 trước khi bắt tay TLS).

### 1.1. `smartroom/<deviceId>/telemetry` — ESP32 → Server (định kỳ mỗi 3 giây, QoS 0)
```json
{
  "schemaVersion": 1,
  "deviceId": "es3c28p-01",
  "temp": 29.4,
  "humid": 63.2,
  "lux": 185,
  "motion": 1,
  "light": true,
  "fan": false,
  "mode": "AUTO",
  "mock": false,
  "ts": 1797664500
}
```

### 1.2. `smartroom/<deviceId>/cmd` — Server → ESP32 (QoS 1, khử trùng bằng `cmdId`)
Các trường điều khiển đều là tùy chọn (chỉ gửi trường cần thay đổi):
```json
{
  "schemaVersion": 1,
  "cmdId": "8f12c9f1-82d2-4d30-a56e-91c2a9b56a01",
  "ts": 1797664512,
  "light": true,
  "fan": false,
  "mode": "MANUAL",
  "tempThreshold": 30.0,
  "luxThreshold": 120,
  "pirTimeoutSec": 15,
  "source": "web"
}
```

### 1.3. `smartroom/<deviceId>/state` — ESP32 → Server (đổi trạng thái, heartbeat 5s & LWT)
```json
{
  "schemaVersion": 1,
  "deviceId": "es3c28p-01",
  "light": true,
  "fan": false,
  "mode": "MANUAL",
  "sensorsConnected": false,
  "online": true,
  "source": "touch",
  "ts": 1797664512
}
```
- `source`: `"touch"` | `"auto"` | `"web"` | `"voice"` | `"schedule"` | `"boot"` | `"heartbeat"` | `"lwt"`.
- **Last Will and Testament (LWT)**: `{"schemaVersion":1,"deviceId":"es3c28p-01","online":false,"source":"lwt"}` (QoS 1).

### 1.4. `smartroom/<deviceId>/alert` — ESP32 → Server (khi vượt ngưỡng cảnh báo)
```json
{
  "schemaVersion": 1,
  "deviceId": "es3c28p-01",
  "type": "OVER_TEMP",
  "severity": "warning",
  "message": "Nhiet do vuot nguong 30.0 C",
  "value": 33.4,
  "ts": 1797664525
}
```

### 1.5. `smartroom/<deviceId>/meta` — ESP32 → Server (retained khi kết nối)
```json
{
  "schemaVersion": 1,
  "deviceId": "es3c28p-01",
  "fwVersion": "2.0.0-mtls",
  "chip": "ESP32-S3",
  "mac": "AA:BB:CC:DD:EE:FF",
  "ip": "192.168.1.xxx",
  "tls": "mTLS-8883",
  "ts": 1797664500
}
```

> Lưu ý: Server vẫn tạm thời subscribe tương thích ngược các topic cũ `room/{telemetry,state,alert}` trong lúc chuyển đổi phần cứng; mọi lệnh phát ra đều dùng `smartroom/<deviceId>/cmd` với QoS 1.

---

## 2. REST API (`http://<HOST>:3000/api` | Tailscale HTTPS `https://<tailnet>/api`)

### 2.1. Xác thực JWT (`iss`/`aud`/TTL 1h + Refresh), RBAC (`401` vs `403`) & TOTP 2FA (`Ch4 4.4.1–4.4.2`)

| Method & Path | Quyền | Mô tả |
| :--- | :--- | :--- |
| `POST /api/auth/login` | Public (Rate Limit) | Đăng nhập; trả `{ token, refreshToken, user }` hoặc `{ requires2fa: true, tempToken }` |
| `POST /api/auth/2fa/verify` | Public (Rate Limit) | Xác thực bước 2 bằng `tempToken` + mã 6 số RFC 6238 (chống replay + lockout 5 lần) |
| `POST /api/auth/refresh` | Refresh Token | Gia hạn cặp access token (`1h`) + refresh token (`7d`) |
| `GET /api/auth/me` | `admin` / `viewer` | Thông tin tài khoản hiện tại kèm `totpEnabled`, `mustChangePassword` |
| `POST /api/auth/change-password` | `admin` / `viewer` | Đổi mật khẩu (`>= 8` ký tự, chặn dùng lại `smartroom2026`), gỡ cờ `mustChangePassword` |
| `POST /api/auth/2fa/setup` | `admin` / `viewer` | Sinh secret Base32 (mã hóa AES-256-GCM trong DB) & URI `otpauth://totp/...` |
| `POST /api/auth/2fa/enable` | `admin` / `viewer` | Xác nhận mã 6 số đầu tiên để kích hoạt TOTP 2FA |
| `POST /api/auth/2fa/disable` | `admin` / `viewer` | Tắt 2FA (yêu cầu mật khẩu + mã 2FA hiện tại) |

- JWT HS256 bắt buộc kiểm tra: `alg === 'HS256'`, `iss === 'smart-room-aiot'`, `aud === 'smart-room-clients'`, `tokenType`, `exp`.
- Thiếu/hết hạn token → **`401 Unauthorized`**. Đúng token nhưng sai vai trò (`viewer` gọi API ghi/điều khiển) → **`403 Forbidden`**.

### 2.2. Giám sát, Điều khiển, Hẹn giờ, Voice AI & Quyền riêng tư

| Method & Path | Quyền | Mô tả & Payload |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Kiểm tra `{ ok, mongo, mqtt, uptimeSec }` |
| `GET /api/config` | Public (ESP32 boot) | Tải cấu hình ngưỡng `{ tempThreshold, luxThreshold, pirTimeoutSec, mode }` |
| `GET /api/state` | `admin` / `viewer` | Lấy đồng thời `{ state, config }` mới nhất |
| `PUT /api/config` | **`admin`** | Cập nhật ngưỡng tự động → lưu MongoDB + publish `smartroom/<id>/cmd` |
| `POST /api/command` | **`admin`** | Gửi lệnh điều khiển `{ light?, fan?, mode?, source? }` → xác nhận 2 chiều |
| `GET /api/telemetry?range=&limit=&bucket=&before=` | `admin` / `viewer` | Time-Series API (`15m`/`1h`/`24h`/`all`, downsampling `$avg`/`$max`, keyset `before`) |
| `POST /api/telemetry/batch` | ESP32 (MicroSD) | Nạp bù idempotent theo `{deviceId, ts}` |
| `GET /api/alerts?limit=25` | `admin` / `viewer` | Lấy danh sách cảnh báo |
| `POST /api/alerts/:id/ack` / `clear` | **`admin`** | Xác nhận / xóa cảnh báo |
| `GET /api/audit-logs?limit=30` | `admin` / `viewer` | Nhật ký điều khiển |
| `GET /api/schedules` | `admin` / `viewer` | Danh sách lịch hẹn giờ |
| `POST /api/schedules` / `DELETE /api/schedules/:id` | **`admin`** | Tạo / xóa lịch hẹn giờ |
| `POST /api/voice-command` | **`admin`** | Trợ lý giọng nói tiếng Việt đa mệnh đề / ngữ cảnh / hẹn giờ / hỏi đáp CSDL |
| `GET /api/voice-logs?limit=20` | `admin` / `viewer` | Lịch sử lệnh giọng nói |
| `DELETE /api/privacy/voice-logs` | **`admin`** | Quyền xóa dữ liệu giọng nói (Luật BVDLCN 2025 & ETSI 5.8 / 5.11) |
| `DELETE /api/privacy/my-data` | **`admin`** | Xóa theo `scopes: ['voice', 'telemetry', 'audit']` |

---

## 3. WebSocket Realtime (`ws://<HOST>:3000/ws?token=<JWT>` | `wss://.../ws?token=<JWT>`)

Từ chối kết nối thiếu/sai JWT bằng mã đóng `4001`. Các sự kiện đẩy xuống client:
`telemetry | state | config | alert | alert_update | audit | schedules_changed | voice | voice_cleared | data_cleared`.

---

## 4. Lược đồ MongoDB (`smart_room_aiot`)

- **`telemetry_logs`**: `{ schemaVersion, deviceId, temp, humid, lux, motion, light, fan, mode, mock, ts, createdAt }` — Compound index `{ deviceId: 1, ts: -1 }` + **TTL 30 ngày**.
- **`device_states`**: `{ deviceId, light, fan, mode, online, sensorsConnected, lastSeen, latestTelemetry, meta }`
- **`room_configs`**: `{ key: "default", tempThreshold, luxThreshold, pirTimeoutSec, mode, updatedAt }`
- **`alerts`**: `{ deviceId, type, severity, status, message, value, acknowledgedAt, clearedAt, createdAt }`
- **`voice_logs`**: `{ deviceId, transcript, actions, replyCode, replyText, provider, createdAt }` — **TTL 30 ngày**.
- **`audit_logs`**: `{ deviceId, source, actor, summary, light, fan, mode, createdAt }` — **TTL 30 ngày**.
- **`schedules`**: `{ deviceId, title, kind, target, action, runAt, timeOfDay, enabled, lastRunKey, createdBy }`
- **`auth_users`**: `{ username, passwordHash, displayName, role, mustChangePassword, totpEnabled, totpSecretEnc, totpPendingSecretEnc, totpLastUsedStep, failedLoginAttempts, lockedUntil }`
- **`app_meta`**: `{ key, value }`
