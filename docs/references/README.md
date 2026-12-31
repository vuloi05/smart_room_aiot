# Tài liệu tham khảo phần cứng & driver (`docs/references/`)

Thư mục này lưu các tài liệu gốc chính thức dùng để đối chiếu sửa lỗi phần cứng và trình điều khiển trong dự án **Smart Room AIoT**.

| Tệp | Nguồn chính thức | Mục đích & thông tin đã đối chiếu |
| :--- | :--- | :--- |
| **`2.8inch_ESP32-S3_Display_Schematic.pdf`** | [LCDWiki ES3C28P Resources](https://www.lcdwiki.com/res/ES3C28P/) ([link tải trực tiếp](https://www.lcdwiki.com/res/ES3C28P/2.8inch_ESP32-S3_Display_Schematic.pdf)) | Sơ đồ nguyên lý bo mạch `ES3C28P` (2.8" ILI9341V + FT6336G + ES8311 + SC8002B).<br>• Xác nhận chân I2S **ngược với nhiều tài liệu mạng**: `GPIO 6` (`I2S_DO`) → `ES8311 pin 7 (ASDOUT)` là **`DIN` (Mic vào ESP32-S3)**; `GPIO 8` (`I2S_DI`) → `ES8311 pin 9 (DSDIN)` là **`DOUT` (Loa ra từ ESP32-S3)**.<br>• Xác nhận mạch khuếch đại loa dùng **`SC8002B`**, chân `AUDIO_EN = GPIO 1` (**active-LOW**), có tụ **`BYPASS C41 = 1 µF`** cần warm-up ~`140 ms` dữ liệu im lặng trước khi phát tiếng. |
| **`es8311_espressif_reference.c`** | [Espressif `esp-bsp` `es8311.c`](https://github.com/espressif/esp-bsp/blob/master/components/es8311/es8311.c) (Apache-2.0) | Mã nguồn tham chiếu chính chủ cho codec `ES8311` (không dùng làm thư viện biên dịch trực tiếp; chỉ đối chiếu chuỗi thanh ghi trong `firmware/src/audio_es8311.h`).<br>• Xác nhận thứ tự reset & bật nguồn: `0x00 = 0x1F` → chờ 20 ms → `0x00 = 0x00` → **`0x00 = 0x80` ngay trước khi cấu hình clock/format**.<br>• Xác nhận hệ số clock `MCLK = 4.096 MHz`, `Fs = 16 kHz` (`0x02..0x08`) và bảng enum gain mic `0x16` (`0x04` = 24 dB, `0x06` = 36 dB). |

> Khi gặp lỗi phần cứng/giao tiếp mới, lưu tài liệu gốc (datasheet/schematic/driver tham chiếu) vào thư mục này và bổ sung dòng ghi chú nguồn để tiện tra cứu và trích dẫn vào báo cáo.
