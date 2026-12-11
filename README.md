# Smart Room Control Panel (AIoT) — IT4735 HUST

Đồ án môn học **IoT và Ứng dụng (IT4735)**: Bảng điều khiển phòng thông minh tích hợp **ESP32-S3 Touch (`ES3C28P` 2.8")**, **MQTT Broker**, **REST API**, **Node.js + MongoDB**, **Web Dashboard** và **điều khiển giọng nói AI**.

## 1. Kiến trúc tổng thể

```text
[Sensors] ──▶ [ESP32-S3 ES3C28P] ◀── MQTT ──▶ [Mosquitto Broker] ◀── MQTT ──▶ [Node.js Server] ◀──▶ [MongoDB]
                     │                                                                 ▲    ▲
                     └─────────────── REST API (Config, Batch, Voice) ─────────────────┘    │
                                                                                            ▼
                                                                             [Web Client: HTML/CSS/JS]
```

- **MQTT (Realtime 2 chiều):** Gửi telemetry cảm biến (`room/telemetry`), đồng bộ trạng thái thiết bị (`room/state`), đẩy cảnh báo (`room/alert`) và nhận lệnh điều khiển (`room/command`).
- **REST API:** Tải ngưỡng tự động hóa lúc khởi động (`GET /api/config`), đẩy bù dữ liệu lưu đệm offline từ MicroSD (`POST /api/telemetry/batch`), truy vấn lịch sử cho Web (`GET /api/telemetry`, `GET /api/alerts`), và xử lý lệnh giọng nói AI (`POST /api/voice-command`).

## 2. Phân công 3 thành viên & Quy ước nhánh Git

| Thành viên | Nhánh Git | Thư mục phụ trách | Nhiệm vụ chính |
| :--- | :--- | :--- | :--- |
| **TV1 — IoT Core** | `feat/firmware-core` | `firmware/src/hal_sensors.h`, MQTT/REST/SD | Kết nối SHT30/BH1750/PIR/Relay, chế độ `AUTO/MANUAL`, Store-and-Forward MicroSD |
| **TV2 — Touch UI & Audio** | `feat/firmware-ui-audio` | `firmware/src/display_driver.h`, LVGL/Audio | Giao diện cảm ứng 2.8", nút bấm Đèn/Quạt/Voice, thu âm Mic & phát loa `ES8311` |
| **TV3 — Backend & Web** | `feat/backend-web` | `infra/`, `server/`, `web/` | Docker Mosquitto + MongoDB, Express REST + WebSocket, Gemini Voice AI, Web Dashboard |

> Đọc kỹ [docs/CONTRACT.md](./docs/CONTRACT.md) và [docs/HARDWARE_PINOUT.md](./docs/HARDWARE_PINOUT.md) trước khi code để đảm bảo cả 3 nhánh ghép khớp nhau ngay từ đầu. Xem thêm bảng theo dõi độ phủ kiến thức bài giảng tại [docs/LECTURE_ALIGNMENT.md](./docs/LECTURE_ALIGNMENT.md).

## 3. Khởi chạy nhanh (Quick Start)

### Bước 1: Bật Mosquitto MQTT Broker & MongoDB bằng Docker
```bash
docker compose -f infra/docker-compose.yml up -d
```

### Bước 2: Chạy Backend Server & Web Dashboard
```bash
cd server
cp .env.example .env   # có thể đổi ADMIN_USERNAME/ADMIN_PASSWORD hoặc thêm GEMINI_API_KEY
npm install
npm start
# Mở trình duyệt tại http://localhost:3000 (tài khoản mặc định: admin / smartroom2026)
```

### Bước 3: Chạy giả lập ESP32 (nếu chưa có mạch) hoặc nạp Firmware thật
- **Chạy thiết bị ảo để test Backend/Web:**
  ```bash
  cd server && npm run mock-esp32
  ```
- **Biên dịch & nạp vào mạch ESP32-S3 (`ES3C28P`):**
  ```bash
  cd firmware
  cp src/secrets.example.h src/secrets.h   # điền Wi-Fi và IP máy chạy Server/Broker
  ~/.platformio/penv/bin/pio run -t upload
  ```
- **Cập nhật bảng đối chiếu giáo trình (`%` độ phủ kiến thức):**
  ```bash
  # Sửa trạng thái trong docs/lecture_matrix.json rồi chạy:
  cd server && npm run audit-lecture
  ```

### Bước 4: Truy cập từ xa an toàn qua điện thoại 4G (Tailscale VPN + HTTPS nội bộ)
Để điều khiển phòng từ xa mà vẫn giữ 100% dữ liệu ở máy chủ tại nhà (không đẩy lên Cloud bên thứ 3 và không mở cổng router):
```bash
# Cài đặt và đăng nhập Tailscale trên máy chủ Linux
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

# Bật MagicDNS + HTTPS Certificates tại https://login.tailscale.com/admin/dns
# Sau đó bọc HTTPS/WSS riêng tư trong Tailnet cho cổng 3000 (hỗ trợ Micro & PWA trên điện thoại):
sudo tailscale serve --bg 3000
```
Cài app **Tailscale** trên điện thoại (đăng nhập cùng tài khoản Tailnet) và mở đường dẫn `https://<host>.<tailnet>.ts.net` để giám sát/điều khiển qua 4G.
