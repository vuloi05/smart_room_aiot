# Hướng dẫn đấu dây phần cứng thực tế — Smart Room AIoT

Tài liệu ghi chú chi tiết toàn bộ cách cắm dây vào đúng cổng, đúng chân của từng linh kiện thực tế (đã kiểm tra hoạt động 100%) để tiện tháo lắp, kiểm tra lại khi mang đi bảo vệ hoặc đưa vào báo cáo.

Xem thêm bảng phân bổ chân MCU gốc và tài liệu schematic tại [HARDWARE_PINOUT.md](HARDWARE_PINOUT.md) và [`references/`](references/).

---

## Sơ đồ khối đấu nối tổng thể

```text
  [NUT 1 — ES3C28P (es3c28p-01)]          MQTTS 8883 (mTLS)
  ┌──────────────────────────────┐        ┌───────────────┐
  │ USB Type-C (5V)  <-- Nguồn   │◄──────►│ Laptop tuf15  │
  │ SPEAKER (JP3)    <-- Loa rời │        │ Broker + Web  │
  │ Mic tích hợp sẵn (ES8311)    │        │ Whisper Local │
  └──────────────────────────────┘        └───────▲───────┘
                                                  │ MQTTS 8883 (mTLS)
  [NUT 2 — ESP32 DEVKITV1 30 chân (esp32-sensor-01)]
  ┌──────────────────────────────────────────────────────────┐
  │  3V3 / GND / D21 / D22 ──► SHT30 (0x44) + BH1750 (0x23)  │
  │  VIN(5V) / GND / D27   ──► PIR HC-SR501 (jumper H)       │
  │  VIN(5V) / GND / D25   ──► Relay 1 IN1 ──► LED MKE-M01   │
  │  VIN(5V) / GND / D26   ──► Relay 2 IN2 ──► Quạt DC 12V   │
  └──────────────────────────────────────────────────────────┘

  [MACH NGUON 12V CACH LY — KHONG NOI VAO ESP32]
  Adapter 12V 2A ─► Đầu cái DC HS0352V:
    (+) ──► COM2 (Relay 2) | NO2 ──► Dây Đỏ (+) Quạt DC 12V
    (-) ───────────────────────────► Dây Đen (-) Quạt DC 12V
```

---

## Phần 1 — Nút 1 (`ES3C28P`, `es3c28p-01`)

Màn hình, cảm ứng, mic và IC âm thanh đã hàn sẵn trên board; bạn chỉ cần cắm 2 cổng ngoài (và pin nếu dùng di động):

| Cổng / vị trí trên board | Linh kiện cắm vào | Lưu ý |
| :--- | :--- | :--- |
| **`TYPE-C`** | Cáp USB-C 5V (cắm máy tính để nạp/xem log hoặc củ sạc 5V) | Dùng để cấp nguồn và nạp firmware |
| **`SPEAKER` (`JP3`, 2-pin 1.25mm)** | Loa rời đi kèm hộp `ES3C28P` | Cắm đúng chiều giắc trắng vào cổng `SPEAKER` |
| **Mic tích hợp trên board** | *(không cần cắm dây)* | Thu âm qua codec `ES8311` |
| **`BAT` (2-pin 1.25mm)** *(tuỳ chọn)* | Pin Li-Po 3.7V | **Bắt buộc kiểm tra đúng cực `(+)` / `(-)`** trước khi cắm; ngược cực sẽ cháy mạch sạc |

### Tóm tắt chân nội bộ khối âm thanh (để tra cứu firmware)
Theo [2.8inch_ESP32-S3_Display_Schematic.pdf](references/2.8inch_ESP32-S3_Display_Schematic.pdf) và `firmware/src/board_pins.h`:
- `GPIO 1` (`AUDIO_EN`): điều khiển ampli `SC8002B` (**mức `LOW` = bật loa**, cần warm-up ~`140 ms` nạp tụ `C41`).
- `GPIO 4` = `MCLK`, `GPIO 5` = `BCLK`, `GPIO 7` = `LRCK/WS`.
- `GPIO 6` = `DIN` (`ASDOUT` — Mic vào ESP32-S3).
- `GPIO 8` = `DOUT` (`DSDIN` — Loa ra từ ESP32-S3).
- I2C dùng chung: `SDA = GPIO 16`, `SCL = GPIO 15` (`ES8311` ở `0x18`, cảm ứng `FT6336G` ở `0x38`).

---

## Phần 2 — Nút 2 (`ESP32 DEVKITV1 30 chân`, `esp32-sensor-01`)

> [!WARNING]
> **Lưu ý về Breadboard 830 lỗ:** Hai đường nguồn đỏ `(+)` / xanh `(-)` dọc rìa breadboard thường bị **ngắt đôi ở hàng số 30**. Hãy cắm toàn bộ nguồn vào **cùng 1 nửa**, hoặc bắc cầu 2 dây ngắn nối qua khoảng trống ở giữa.
>
> **Quy ước 2 mức nguồn:** Chỉ dùng ray **`3V3`** cho `SHT30`, `BH1750`, `LED MKE-M01`; dùng **`VIN (5V)`** cho `PIR HC-SR501` và cuộn hút `Relay CW-026`. Toàn bộ mass nối chung **`GND`**.

### 2.1. Cảm biến nhiệt độ & độ ẩm `SHT30-IIC` (I2C `0x44`)
Theo đúng tem `SHT30 传感器` gắn trên dây thực tế:

| Màu dây `SHT30` | Ký hiệu trên tem | Cắm vào `ESP32 DEVKITV1` |
| :--- | :--- | :--- |
| **Nâu** *(màu tối/xanh lục tùy ánh sáng — đúng dây `VCC` trên tem)* | `VCC` | **`3V3`** |
| **Đen** | `GND` | **`GND`** |
| **Vàng** | `DATA` (`SDA`) | **`D21`** (`GPIO 21`) |
| **Xanh dương** | `CLK` (`SCL`) | **`D22`** (`GPIO 22`) |

### 2.2. Cảm biến ánh sáng `BH1750` (I2C `0x23`)
Dùng chung bus I2C (`D21`, `D22`) với `SHT30` (khác địa chỉ nên không xung đột):

| Chân trên module `BH1750` | Cắm vào `ESP32 DEVKITV1` | Ghi chú |
| :--- | :--- | :--- |
| **`VCC`** | **`3V3`** | Không cắm vào `5V` |
| **`GND`** | **`GND`** | Chung ray `GND` |
| **`SDA`** | **`D21`** (`GPIO 21`) | Nối song song với dây `DATA` của `SHT30` |
| **`SCL`** | **`D22`** (`GPIO 22`) | Nối song song với dây `CLK` của `SHT30` |
| **`ADDR`** | *(bỏ trống)* | Địa chỉ mặc định là `0x23` |

### 2.3. Cảm biến chuyển động `PIR HC-SR501`
*(Nhìn mặt sau mạch hoặc kiểm tra ký hiệu in dưới nắp nhựa trắng trước khi cắm)*

| Chân trên `PIR HC-SR501` | Cắm vào `ESP32 DEVKITV1` | Ghi chú |
| :--- | :--- | :--- |
| **`VCC`** *(chân sát diode cam)* | **`VIN` (`5V`)** | Cần nguồn 5V để ổn định |
| **`OUT`** *(chân giữa)* | **`D27`** (`GPIO 27`) | Tín hiệu ra `3.3V`, an toàn cho ESP32 |
| **`GND`** *(chân còn lại)* | **`GND`** | Chung ray `GND` |

- **Jumper vàng (Trigger mode):** đặt ở vị trí **`H`** (lặp lại kích hoạt khi còn người trong phòng).
- **2 núm vặn vàng (biến trở tinh chỉnh):**
  - *Time Delay (thời gian giữ mức `HIGH`)*: xoay **ngược chiều kim đồng hồ về thấp nhất** (~3 giây) để hệ thống phản hồi tắt/bật nhạy theo ngưỡng phần mềm.
  - *Sensitivity (độ nhạy/tầm xa)*: đặt ở **mức giữa** (~3–5 m, tránh bắt nhiễu xa ngoài cửa).

### 2.4. Mạch 2 Relay Opto `CW-026` (5VDC)
Đặt jumper **`S1` và `S2`** trên mạch vào vị trí **`Com – High`** (tương ứng `RELAY_ACTIVE_HIGH = 1` trong firmware — mức `HIGH` đóng relay, đèn xanh báo kênh sáng).

**Phía đầu vào điều khiển (cọc vít 4 chân):**

| Cổng ốc trên `CW-026` | Cắm vào `ESP32 DEVKITV1` | Ghi chú |
| :--- | :--- | :--- |
| **`DC+`** | **`VIN` (`5V`)** | Nguồn nuôi cuộn hút relay |
| **`DC-`** | **`GND`** | Chung ray `GND` |
| **`IN1`** | **`D25`** (`GPIO 25`) | Điều khiển Kênh 1 (**Đèn phòng**) |
| **`IN2`** | **`D26`** (`GPIO 26`) | Điều khiển Kênh 2 (**Quạt DC 12V**) |

### 2.5. Đèn phòng mô phỏng `LED MKE-M01` (qua Relay 1)

| Chân / dây | Nối tới | Ghi chú |
| :--- | :--- | :--- |
| Dây **Đỏ (`+`)** trên `LED MKE-M01` | **`3V3`** trên ESP32 | Nguồn nuôi LED |
| Dây **Đen (`-`)** trên `LED MKE-M01` | **`GND`** trên ESP32 | Mass LED |
| Cổng ốc **`COM1`** (Relay 1) | **`3V3`** trên ESP32 | Nguồn đưa vào công tắc relay |
| Cổng ốc **`NO1`** (Relay 1) | Dây **Vàng (`S`)** trên `LED MKE-M01` | Chỉ cấp tín hiệu bật LED khi Relay 1 đóng |
| Cổng ốc **`NC1`** (Relay 1) | *(bỏ trống)* | — |

### 2.6. Quạt `DC 12V Usongshine` + Adapter `12V 2A (YL-1220)` (qua Relay 2)
Dùng đầu chuyển **`DC cái ra 2 cọc vít HS0352V`** để đấu gọn, không cần cắt dây adapter.

| Nguồn / linh kiện | Cổng ốc nối tới | Ghi chú quan trọng |
| :--- | :--- | :--- |
| **Cực `(+)` đầu cái DC `HS0352V`** | **`COM2`** (Relay 2) | Dây dương 12V vào tiếp điểm giữa |
| **Cổng ốc `NO2`** (Relay 2) | Dây **Đỏ (`+`)** của **Quạt DC 12V** | **KHÔNG cắm vào `NC2`!** Nếu cắm nhầm `NC2`, bật quạt trên Web sẽ làm quạt tắt và ngược lại |
| **Cực `(-)` đầu cái DC `HS0352V`** | Dây **Đen (`-`)** của **Quạt DC 12V** | Nối thẳng với nhau, không đi qua relay |
| **Cổng ốc `NC2`** (Relay 2) | *(bỏ trống)* | — |

> [!CAUTION]
> **Mạch 12V của quạt phải cách ly hoàn toàn với ESP32!** Tuyệt đối không nối `+12V` vào `VIN`, `3V3` hoặc bất kỳ chân GPIO nào của `ESP32 DEVKITV1`.

### 2.7. Ghi chú về mạch giảm áp `LM2596S-ADJ` (dự phòng)
Hiện tại dự án **chưa bắt buộc dùng** `LM2596S-ADJ` vì ESP32 được cấp nguồn qua cáp USB 5V. Nếu sau này muốn cấp nguồn 5V trực tiếp từ Adapter 12V cho cả ESP32:
1. Đấu `Adapter 12V (+/-)` → `IN+ / IN-` của `LM2596S-ADJ`.
2. **Dùng đồng hồ VOM đo `OUT+ / OUT-` và vặn biến trở đồng về đúng `5.0V`** trước khi nối vào bất kỳ mạch nào.
3. Sau khi chắc chắn `5.0V` mới nối `OUT+` → `VIN (5V)` và `OUT-` → `GND` trên `ESP32 DEVKITV1` (không vừa cắm USB vừa cắm nguồn ngoài vào `VIN` nếu không cần).

---

## Phần 3 — Bảng tra cứu nhanh chân đang dùng trên `ESP32 DEVKITV1`

| Chân `ESP32 DEVKITV1` | Vai trò | Linh kiện kết nối |
| :--- | :--- | :--- |
| **`3V3`** | Nguồn 3.3V | `SHT30` (`VCC`), `BH1750` (`VCC`), `LED MKE-M01` (`+`), `Relay COM1` |
| **`VIN` (5V)** | Nguồn 5V (từ USB) | `PIR HC-SR501` (`VCC`), `Relay CW-026` (`DC+`) |
| **`GND`** | Mass chung | Tất cả linh kiện mức 3.3V / 5V |
| **`D21`** (`GPIO 21`) | I2C `SDA` | `SHT30` (`DATA` - Vàng), `BH1750` (`SDA`) |
| **`D22`** (`GPIO 22`) | I2C `SCL` | `SHT30` (`CLK` - Xanh dương), `BH1750` (`SCL`) |
| **`D25`** (`GPIO 25`) | Output (`HIGH` = bật) | `Relay CW-026` (`IN1` — Đèn phòng) |
| **`D26`** (`GPIO 26`) | Output (`HIGH` = bật) | `Relay CW-026` (`IN2` — Quạt DC 12V) |
| **`D27`** (`GPIO 27`) | Input (3.3V) | `PIR HC-SR501` (`OUT`) |
| **`D2`** (`GPIO 2`) | LED xanh trên bo | Báo trạng thái nội bộ (không cắm dây ngoài) |

---

## Phần 4 — Checklist 5 bước kiểm tra trước khi cấp nguồn

1. **Rút nguồn 12V và USB trước khi thay đổi dây.**
2. Kiểm tra **2 đường ray `3V3` và `VIN (5V)`** trên breadboard không bị cắm chập sang nhau hoặc chạm `GND`.
3. Kiểm tra `SHT30` và `BH1750` cắm đúng `3V3` (không nhầm sang `VIN 5V`).
4. Kiểm tra jumper `S1`/`S2` trên `CW-026` ở mức **`High`** và dây đỏ quạt 12V nằm ở **`NO2`** (không phải `NC2`).
5. Cắm USB cho **Nút 1 & Nút 2** trước → kiểm tra Serial thấy `SHT30 (0x44)` & `BH1750 (0x23)` online → sau đó mới cắm **Adapter 12V** cho quạt.
