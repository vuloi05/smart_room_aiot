# Ngân sách năng lượng & Tính toán thời lượng pin (`IT4735 v2026_Ch2` mục 2.5)

Tài liệu tính toán ngân sách năng lượng cho hệ thống **Smart Room Control Panel (AIoT)** gồm 2 nút không dây theo công thức trong slide **IT4735 `v2026_Ch2` (tr. 75–81)**:

$$
T_{\text{pin}} \approx \frac{C_{\text{pin}} \times \eta}{I_{\text{tb}}}
$$

Trong đó:
- $C_{\text{pin}}$: dung lượng danh định của pin (mAh).
- $\eta \in [0.70, 0.80]$: hệ số suy giảm thực tế (hiệu suất mạch sạc/ổn áp, tự xả, nhiệt độ và lão hóa pin; lấy chuẩn **$\eta = 0.75$**).
- $I_{\text{tb}}$: dòng tiêu thụ trung bình của nút (mA).

---

## 1. Nút 1 — `ES3C28P` (HMI cảm ứng 2.8" + Micro + Loa + Wi-Fi/MQTTS)

### Thông số nguồn & pin dự kiến
- **Nguồn chính**: USB Type-C 5V / 1–2A (cắm thường trực khi gắn bàn/treo tường để duy trì kết nối MQTTS 8883 nhận lệnh tức thì, khớp khuyến nghị `Ch3 tr. 139`).
- **Pin dự phòng/di động**: LiPo 3.7V dạng dẹt **`103450`** (`10 × 34 × 50 mm`, dung lượng **$C = 2000\text{ mAh} \approx 7.4\text{ Wh}$**, giắc JST MX 1.25 mm 2 chân — vừa khoang pin `52.6 × 34.8 × 11.55 mm` của vỏ 3D SolidCraft).
- **Mạch sạc tích hợp trên `ES3C28P`**: dòng sạc thực tế `290 mA` (tối đa `500 mA`), điện áp đầy `4.24 V`, nhiệt độ sạc tối đa thực tế **`62 °C`**.

### Bảng ước tính thời lượng pin theo 3 kịch bản vận hành

| Kịch bản vận hành | Dòng trung bình $I_{\text{tb}}$ | Công suất (~5V / 3.7V) | Thời lượng ($\eta = 0.70$) | Thời lượng chuẩn ($\eta = 0.75$) | Thời lượng ($\eta = 0.80$) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **KB1 — Chế độ chờ / giảm đèn nền 20%** + giữ Wi-Fi MQTTS | `75 mA` | ~0.28 W | **18.7 giờ** | **20.0 giờ** | **21.3 giờ** |
| **KB2 — Màn hình sáng liên tục** (`79 mA` đèn nền + MCU/Wi-Fi = `140 mA` theo NSX) | `140 mA` | ~0.70 W | **10.0 giờ** | **10.7 giờ** | **11.4 giờ** |
| **KB3 — Màn hình sáng + phát loa ngoài liên tục** (ước tính đỉnh âm thanh) | `320 mA` | ~1.18 W | **4.4 giờ** | **4.7 giờ** | **5.0 giờ** |
| *Tải cực đại (màn hình + loa + đang sạc pin, theo NSX)* | `560 mA` (từ USB 5V) | **2.80 W** | *(chỉ khi cắm USB)* | — | — |

### Thời gian sạc đầy & Lưu ý nhiệt học vỏ 3D
- **Thời gian sạc đầy** (từ 0% lên 100% ở dòng thực `290 mA`, tính hệ số nạp CV ~1.15):
  $$
  T_{\text{sạc}} \approx \frac{2000 \times 1.15}{290} \approx 7.9\text{ giờ}
  $$
- **An toàn nhiệt vỏ in 3D**: Nhiệt độ mạch sạc đạt tới `62 °C` (sát ngưỡng biến dạng nhiệt `~55–60 °C` của nhựa PLA), do đó **bắt buộc ưu tiên in vỏ bằng PETG** (chịu nhiệt `~75–80 °C`), có vách ngăn `2.0 mm` tách khoang pin khỏi lỗ treo tường và khe thông gió.

---

## 2. Nút 2 — `ESP32-D0WD-V3` (Cảm biến môi trường & 2 Relay 5V)

| Thành phần | Điện áp | Dòng điển hình / đỉnh | Ghi chú |
| :--- | :---: | :---: | :--- |
| `ESP32-D0WD-V3` (Wi-Fi STA + MQTTS) | 3.3 V | ~80 mA (TB) / ~240 mA (phát đỉnh TX) | Không dùng Deep Sleep do cần nhận lệnh bật/tắt đèn & quạt tức thì |
| `SHT30-IIC` (nhiệt độ/độ ẩm) | 3.3 V | ~0.6 mA (đo chu kỳ 3 s) | Rất nhỏ |
| `BH1750` (ánh sáng lux) | 3.3 V | ~0.12 mA | Rất nhỏ |
| `PIR HC-SR501` (hiện diện) | 5 V | ~0.065 mA | Rất nhỏ |
| `2 × Relay Opto 5V` (khi đóng cả 2 cuộn hút) | 5 V | ~140–160 mA (`~75 mA/kênh`) | Tải lớn nhất ở nút 2 |
| **Tổng dòng cực đại nút 2** | **5 V** | **~270–300 mA** (~1.5 W; đỉnh tức thời ~400 mA) | — |

### Kết luận cấp nguồn Nút 2
- Nút 2 có cuộn hút Relay luôn sẵn sàng đóng/ngắt và kết nối MQTTS thường trực → **cấp nguồn Adapter 5V / 2A** qua Jack DC cái `5.5 × 2.1 mm` (dư biên độ an toàn gấp >5 lần tải đỉnh).
- Khớp hoàn toàn với **Slide `Ch3 tr. 139`**: thiết bị luôn bật để nhận lệnh điều khiển dùng nguồn lưới liên tục; Deep Sleep chỉ phù hợp node cảm biến chạy pin gửi thưa.
