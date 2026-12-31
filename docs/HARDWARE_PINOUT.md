# Sơ đồ chân phần cứng — ESP32-S3 `ES3C28P` (2.8" Capacitive Touch)

Tài liệu đối chiếu từ boot log thực tế qua USB (`SKU=freenove-esp32s3-display-2.8-lcd`) và thông số phần cứng của dòng **LCDWIKI ES3C28P**:
> Xem hướng dẫn **cắm dây từng cổng, từng màu dây thực tế** (gồm cả `SHT30`, `BH1750`, `PIR`, `Relay CW-026`, `LED MKE-M01`, `Quạt DC 12V`) tại [WIRING_GUIDE.md](WIRING_GUIDE.md).
- **MCU:** ESP32-S3 (rev `v0.2`, Dual-Core Xtensa LX7 240 MHz)
- **Bộ nhớ:** **16 MB QSPI Flash** + **8 MB Octal (OPI) PSRAM** → trong `platformio.ini` bắt buộc dùng `board_build.arduino.memory_type = qio_opi`.
- **Nạp & Debug:** USB Type-C nối trực tiếp USB-Serial/JTAG nội (`GPIO 19/20`, `ARDUINO_USB_CDC_ON_BOOT=1`).

---

## 1. Bảng chân tích hợp trên mạch `ES3C28P`

| Khối ngoại vi | IC / Chuẩn | Chân GPIO ESP32-S3 | Ghi chú quan trọng |
| :--- | :--- | :--- | :--- |
| **LCD 2.8" IPS (240×320)** | `ILI9341V` (4-wire SPI) | `MOSI = 11`, `SCLK = 12`, `MISO = 13`, `CS = 10`, `DC = 46`, `BL = 45`, `RST = -1` | `GPIO 45` phải kéo `HIGH` (hoặc PWM) để sáng đèn nền |
| **Cảm ứng điện dung** | `FT6336G` (I2C `0x38`) | `SDA = 16`, `SCL = 15`, `INT = 17`, `RST = 18` | Dùng chung bus I2C với `ES8311` và cổng `I2C` ngoài |
| **Audio Codec (Mic + Loa)** | `ES8311` (I2C `0x18` + I2S) + `SC8002B` | `PA_EN = 1`, `MCLK = 4`, `BCLK = 5`, `DIN = 6` (`ASDOUT` - Mic), `LRCK = 7`, `DOUT = 8` (`DSDIN` - Loa) | Đã đối chiếu [schematic gốc](references/2.8inch_ESP32-S3_Display_Schematic.pdf); **`GPIO 1` kéo `LOW`** bật ampli `SC8002B` (tụ `C41 = 1 µF` cần warm-up ~`140 ms`) |
| **Khe thẻ nhớ MicroSD** | SDIO 4-bit | `CLK = 38`, `D0 = 39`, `CMD = 40`, `D1 = 41`, `D2 = 48`, `D3 = 47` | Dùng lưu đệm offline (*Store-and-Forward*) & file âm thanh |
| **Tiện ích trên board** | GPIO / ADC | `RGB LED (WS2812) = 42`, `Battery ADC = 9`, `BOOT = 0` | `GPIO 9` đo điện áp pin Li-Po qua cầu chia áp 1/2 |

---

## 2. Hai cổng mở rộng ngoài (logic **3.3V**)

### Cổng `I2C Peripheral Port` (JST 4-pin)
- Thứ tự chân in trên mạch: `3.3V` | `GND` | `IO15 (SCL)` | `IO16 (SDA)`
- Thiết bị đã chiếm địa chỉ trên bus này:
  - `0x18`: Audio Codec `ES8311`
  - `0x38`: Cảm ứng `FT6336G`

> [!CAUTION]
> **KHÔNG mua cảm biến `AHT20` hoặc `AHT10` để cắm vào cổng I2C!**
> `AHT20`/`AHT10` dùng địa chỉ I2C cứng là **`0x38`**, trùng trực tiếp với chip cảm ứng `FT6336G` trên màn hình và sẽ gây xung đột bus I2C làm liệt cảm ứng.

### Cổng `Expansion Pins` (JST 4-pin — 4 GPIO trống hoàn toàn)
- Thứ tự chân in trên mạch: `IO21` | `IO14` | `IO3` | `IO2`

---

## 3. Gợi ý đấu nối cảm biến & tải demo cho đồ án

| Linh kiện | Chân nối trên `ES3C28P` | Địa chỉ / Mức logic | Vai trò trong Smart Room |
| :--- | :--- | :--- | :--- |
| **SHT30 / SHT31** *(hoặc BME280)* | Cổng `I2C` (`SDA=16`, `SCL=15`, `3.3V`, `GND`) | `0x44` *(hoặc `0x76`)* | Đo nhiệt độ & độ ẩm chính xác, không trùng bus |
| **BH1750** | Nối song song cổng `I2C` (`SDA=16`, `SCL=15`) | `0x23` | Đo cường độ ánh sáng (Lux) |
| **PIR AM312** | `IO2` (`Expansion`) + `3.3V` + `GND` | Digital `HIGH/LOW` (3.3V) | Phát hiện có người trong phòng |
| **Relay 2 kênh (kích 3.3V)** | Kênh 1: `IO3` (Đèn 5V)<br>Kênh 2: `IO14` (Quạt 5V) | Digital `OUTPUT` | Đóng/ngắt đèn bàn 5V và quạt mini 5V an toàn |
| **Dự phòng / Gas MQ-2** | `IO21` (`Expansion`) | ADC1 / Digital | Mở rộng cảm biến khí gas hoặc nút nhấn ngoài |

---

## 4. Sơ đồ đấu nối thực tế Nút 2 (`ESP32 DEVKITV1` — `esp32-sensor-01`)

Nút 2 chạy độc lập ở `firmware_node2/` (kết nối MQTTS `8883` mTLS bằng chứng thư `esp32-sensor-01`), tách rời cảm biến nhiệt/ẩm khỏi vỏ màn hình `ES3C28P` để tránh sai số nhiệt.

| Linh kiện | Chân / màu dây thực tế | Nối vào `ESP32 DEVKITV1` | Ghi chú |
| :--- | :--- | :--- | :--- |
| **`SHT30-IIC`** | Dây **Nâu** (`VCC`) / **Đen** (`GND`) | `3V3` / `GND` | Đúng theo tem `SHT30 传感器` gắn trên dây |
| *(I2C `0x44`)* | Dây **Vàng** (`DATA/SDA`) / **Xanh dương** (`CLK/SCL`) | `D21` (`GPIO 21`) / `D22` (`GPIO 22`) | Tự đọc CRC-8 mỗi 3 giây |
| **`BH1750`** *(I2C `0x23`)* | `VCC` / `GND` / `SDA` / `SCL` (`ADDR` bỏ trống) | `3V3` / `GND` / `D21` / `D22` | Đã hàn chân header và hoạt động thực tế (`hasBh1750: true`, đọc cường độ sáng lux) |
| **`PIR HC-SR501`** | `VCC` (sát diode cam) / `OUT` (giữa) / `GND` | `VIN (5V)` / `D27` (`GPIO 27`) / `GND` | Jumper vàng ở vị trí `H`; kiểm tra nhãn dưới chụp cầu trắng trước khi cấp nguồn |
| **`2 Relay CW-026`** | `DC+` / `DC-` / `IN1` (Đèn) / `IN2` (Quạt) | `VIN (5V)` / `GND` / `D25` / `D26` | Jumper `S1`/`S2` giữ ở **`High`** (`RELAY_ACTIVE_HIGH = 1`) |
| **`LED MKE-M01`** | Đen (`-`) / Đỏ (`+`) / Vàng (`S` qua Relay 1) | `GND` / `3V3` / `COM1 → 3V3`, `NO1 → Vàng (S)` | Giả lập đèn phòng an toàn qua tiếp điểm Relay 1 |
| **`Quạt DC 12V Usongshine`** | Đỏ (`+`) qua Relay 2 / Đen (`-`) về nguồn 12V | `Adapter 12V (+) → COM2`, `NO2 → Quạt (+)`, `Quạt (-) → Adapter 12V (-)` | Cấp nguồn riêng bằng Adapter `12V 2A` (Model `YL-1220`), đóng/ngắt qua tiếp điểm thường mở **`NO2`** |

> [!WARNING]
> **Breadboard 830 lỗ bị ngắt đôi đường nguồn đỏ/xanh ở hàng số 30.** Hãy cắm toàn bộ nguồn vào cùng 1 nửa (hoặc bắc cầu 2 dây ngắn nối qua khoảng trống ở giữa).
