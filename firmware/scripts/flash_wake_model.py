#!/usr/bin/env python3
"""
Tai mo hinh chinh chu Espressif WakeNet9 (mac dinh: wn9_alexa - "Alexa"),
dong goi thanh srmodels.bin dung dinh dang ESP-SR va nap vao phan vung
'model' (dia chi 0xC10000 trong bang phan vung esp_sr_16.csv) tren ES3C28P.

Vi du:
  python3 flash_wake_model.py --model wn9_alexa --port /dev/ttyACM0
  python3 flash_wake_model.py --model wn9_hiesp --port /dev/ttyACM0
  python3 flash_wake_model.py --model wn9_jarvis_tts --port /dev/ttyACM0
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

WAKENET_BASE_URL = "https://raw.githubusercontent.com/espressif/esp-sr/master/model/wakenet_model"
PACK_SCRIPT_URL = "https://raw.githubusercontent.com/espressif/esp-sr/master/model/pack_model.py"
MODEL_FILES = ("_MODEL_INFO_", "wn9_data", "wn9_index")
MODEL_OFFSET = "0xC10000"


def download_file(url: str, dest: Path) -> None:
    print(f"[DL] {url} -> {dest}")
    req = urllib.request.Request(url, headers={"User-Agent": "smart-room-aiot/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        dest.write_bytes(resp.read())


def find_esptool() -> list[str]:
    pio_esptool = Path.home() / ".platformio/packages/tool-esptoolpy/esptool.py"
    pio_python = Path.home() / ".platformio/penv/bin/python"
    if pio_esptool.exists():
        py = str(pio_python) if pio_python.exists() else sys.executable
        return [py, str(pio_esptool)]
    return [sys.executable, "-m", "esptool"]


def main() -> None:
    parser = argparse.ArgumentParser(description="Download, pack and flash an ESP-SR WakeNet9 model to ES3C28P")
    parser.add_argument("--model", default="wn9_alexa", help="WakeNet9 model name (default: wn9_alexa)")
    parser.add_argument("--port", default="/dev/ttyACM0", help="Serial port (default: /dev/ttyACM0)")
    parser.add_argument("--baud", default="921600", help="Upload baud rate")
    parser.add_argument("--skip-flash", action="store_true", help="Only download and pack srmodels.bin")
    args = parser.parse_args()

    model_name = args.model.strip()
    base_url = f"{WAKENET_BASE_URL}/{model_name}"

    firmware_dir = Path(__file__).resolve().parent.parent
    models_root = firmware_dir / "models"
    model_dir = models_root / model_name
    pack_script = models_root / "pack_model.py"
    out_bin = models_root / "srmodels.bin"

    model_dir.mkdir(parents=True, exist_ok=True)

    # 1. Download official Espressif model files
    for fname in MODEL_FILES:
        dest = model_dir / fname
        if not dest.exists() or dest.stat().st_size == 0:
            download_file(f"{base_url}/{fname}", dest)
        else:
            print(f"[OK] Cached: {dest} ({dest.stat().st_size} bytes)")

    info_text = (model_dir / "_MODEL_INFO_").read_text(encoding="utf-8", errors="replace").strip()
    print(f"[INFO] _MODEL_INFO_: {info_text}")

    # 2. Download official pack_model.py and stage ONLY the selected model
    if not pack_script.exists() or pack_script.stat().st_size == 0:
        download_file(PACK_SCRIPT_URL, pack_script)

    pack_src = models_root / "_pack_src"
    if pack_src.exists():
        shutil.rmtree(pack_src)
    stage_model = pack_src / model_name
    stage_model.mkdir(parents=True, exist_ok=True)
    for fname in MODEL_FILES:
        (stage_model / fname).write_bytes((model_dir / fname).read_bytes())

    if out_bin.exists():
        out_bin.unlink()

    print(f"[PACK] Packing {model_name} -> {out_bin}")
    subprocess.run(
        [sys.executable, str(pack_script), "-m", str(pack_src), "-o", str(out_bin)],
        check=True,
    )
    if not out_bin.exists() or out_bin.stat().st_size == 0:
        raise RuntimeError(f"Failed to create {out_bin}")
    print(f"[OK] Packed {out_bin} ({out_bin.stat().st_size} bytes)")

    if args.skip_flash:
        return

    # 3. Flash to 'model' partition at 0xC10000
    cmd = [
        *find_esptool(),
        "--chip", "esp32s3",
        "--port", args.port,
        "--baud", str(args.baud),
        "write-flash",
        MODEL_OFFSET,
        str(out_bin),
    ]
    print(f"[FLASH] {' '.join(cmd)}")
    subprocess.run(cmd, check=True)
    print(f"[DONE] Flashed {model_name} ({out_bin.stat().st_size} bytes) to {MODEL_OFFSET} on {args.port}")


if __name__ == "__main__":
    main()
