#!/usr/bin/env python3
"""
Dịch vụ Local STT Offline (faster-whisper) cho Smart Room AIoT — IT4735 HUST.
- Chỉ lắng nghe trên loopback 127.0.0.1:5005 (không mở ra mạng LAN/Internet).
- Tự động dùng GPU CUDA (float16) nếu khả dụng, hoặc tự rơi về CPU (int8).
- Chuẩn hóa mọi định dạng âm thanh (webm/mp4/ogg/wav) về 16 kHz mono WAV bằng ffmpeg.
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel

STT_HOST = os.environ.get("STT_HOST", "127.0.0.1")
STT_PORT = int(os.environ.get("STT_PORT", "5005"))
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "small")
MAX_AUDIO_BYTES = 5 * 1024 * 1024  # 5 MB

SMART_ROOM_PROMPT = (
    "Bật đèn, tắt đèn, bật quạt, tắt quạt, mở đèn, mở quạt, tắt quạt bật đèn, bật quạt tắt đèn. "
    "Tắt tất cả, bật tất cả, tắt toàn bộ thiết bị, bật toàn bộ thiết bị, tắt tất cả các thiết bị. "
    "Chế độ tự động, chế độ thủ công, đi ngủ, ra khỏi phòng, về nhà rồi. "
    "Trời nóng quá, trời lạnh quá, trời tối quá, trời sáng quá. "
    "Nhiệt độ trên 25 độ C thì bật quạt, nhiệt độ dưới 20 độ C thì tắt quạt, đặt ngưỡng nhiệt độ 28 độ C, ngưỡng ánh sáng 120 lux. "
    "Hẹn giờ tắt đèn sau 15 phút, bật quạt lúc 17 giờ 30, hủy hẹn giờ. "
    "Phòng đang bật gì, nhiệt độ độ ẩm ánh sáng bao nhiêu, có ai trong phòng không."
)

_model: WhisperModel | None = None
_model_lock = threading.Lock()
_meta = {
    "ready": False,
    "model": WHISPER_MODEL,
    "device": "unknown",
    "computeType": "unknown",
    "error": "",
}


def read_wav_float32(wav_path: str) -> np.ndarray:
    """Đọc file WAV 16 kHz mono PCM16 thành numpy float32 [-1, 1] (tránh lỗi PyAV 19)."""
    with wave.open(wav_path, "rb") as wf:
        pcm = wf.readframes(wf.getnframes())
    return np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0


def normalize_audio_float32(audio_np: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Khử DC offset và chuẩn hóa biên độ để mic đặt xa vẫn rõ lời cho Whisper."""
    if audio_np.size == 0:
        return audio_np, 0.0, 1.0
    audio_np = audio_np - float(np.mean(audio_np))
    peak = float(np.max(np.abs(audio_np)))
    gain = 1.0
    if peak >= 0.002:
        target_gain = min(20.0, 0.85 / peak)
        if target_gain > 1.05 or peak > 0.98:
            gain = target_gain
            audio_np = np.clip(audio_np * gain, -1.0, 1.0).astype(np.float32)
    return audio_np.astype(np.float32), peak, gain


def load_model() -> None:
    global _model
    cpu_threads = min(8, max(2, (os.cpu_count() or 4)))
    candidates = [
        ("cuda", "float16"),
        ("cpu", "int8"),
    ]
    forced_device = os.environ.get("WHISPER_DEVICE", "").strip().lower()
    if forced_device == "cpu":
        candidates = [("cpu", "int8")]

    last_err = ""
    for device, compute_type in candidates:
        try:
            print(f"[STT] Loading faster-whisper '{WHISPER_MODEL}' on {device} ({compute_type})...", flush=True)
            t0 = time.monotonic()
            model = WhisperModel(
                WHISPER_MODEL,
                device=device,
                compute_type=compute_type,
                cpu_threads=cpu_threads if device == "cpu" else 0,
            )
            # Thử khởi tạo ngắn bằng numpy array để phát hiện sớm lỗi thiếu cuBLAS/cuDNN khi dùng CUDA
            if device == "cuda":
                probe = np.zeros(8000, dtype=np.float32)
                segs, _ = model.transcribe(probe, language="vi", beam_size=1)
                list(segs)

            _model = model
            _meta.update({
                "ready": True,
                "device": device,
                "computeType": compute_type,
                "error": "",
            })
            print(
                f"[STT] Ready in {time.monotonic() - t0:.2f}s (model={WHISPER_MODEL}, device={device}, compute={compute_type})",
                flush=True,
            )
            return
        except Exception as exc:  # noqa: BLE001
            last_err = f"{device}/{compute_type}: {exc}"
            print(f"[STT] Fallback from {last_err}", flush=True)

    _meta["error"] = last_err
    raise RuntimeError(f"Cannot load Whisper model: {last_err}")


def ext_from_mime(content_type: str) -> str:
    ct = (content_type or "").split(";")[0].strip().lower()
    mapping = {
        "audio/webm": ".webm",
        "audio/ogg": ".ogg",
        "audio/mp4": ".m4a",
        "audio/m4a": ".m4a",
        "audio/aac": ".aac",
        "audio/mpeg": ".mp3",
        "audio/wav": ".wav",
        "audio/x-wav": ".wav",
        "audio/wave": ".wav",
    }
    return mapping.get(ct, ".bin")


def transcribe_audio_bytes(raw_bytes: bytes, content_type: str) -> dict:
    if _model is None or not _meta["ready"]:
        raise RuntimeError("Model is not ready")

    in_suffix = ext_from_mime(content_type)
    in_path = ""
    wav_path = ""
    t0 = time.monotonic()

    try:
        with tempfile.NamedTemporaryFile(suffix=in_suffix, delete=False) as tf_in:
            tf_in.write(raw_bytes)
            in_path = tf_in.name

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf_out:
            wav_path = tf_out.name

        proc = subprocess.run(
            [
                "/usr/bin/ffmpeg",
                "-y",
                "-i", in_path,
                "-ar", "16000",
                "-ac", "1",
                "-c:a", "pcm_s16le",
                wav_path,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=15,
        )
        if proc.returncode != 0:
            err_tail = proc.stderr.decode("utf-8", errors="replace")[-240:]
            raise ValueError(f"ffmpeg decode failed: {err_tail}")

        audio_np = read_wav_float32(wav_path)
        audio_np, peak, gain = normalize_audio_float32(audio_np)
        with _model_lock:
            segments, info = _model.transcribe(
                audio_np,
                language="vi",
                beam_size=5,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 300, "threshold": 0.35},
                initial_prompt=SMART_ROOM_PROMPT,
                condition_on_previous_text=False,
            )
            text = " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()

        elapsed_ms = int((time.monotonic() - t0) * 1000)
        return {
            "ok": True,
            "text": text,
            "language": getattr(info, "language", "vi"),
            "durationSec": round(float(getattr(info, "duration", 0.0)), 2),
            "elapsedMs": elapsed_ms,
            "peak": round(peak, 4),
            "gain": round(gain, 2),
            "model": WHISPER_MODEL,
            "device": _meta["device"],
        }
    finally:
        if in_path:
            Path(in_path).unlink(missing_ok=True)
        if wav_path:
            Path(wav_path).unlink(missing_ok=True)


class SttHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        print(f"[STT HTTP] {self.address_string()} - {fmt % args}", flush=True)

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path.split("?")[0] == "/health":
            self._send_json(200 if _meta["ready"] else 503, {"ok": _meta["ready"], **_meta})
            return
        self._send_json(404, {"ok": False, "error": "NOT_FOUND"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path.split("?")[0] != "/transcribe":
            self._send_json(404, {"ok": False, "error": "NOT_FOUND"})
            return

        if not _meta["ready"]:
            self._send_json(503, {"ok": False, "error": "MODEL_LOADING"})
            return

        try:
            content_len = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            content_len = 0

        if content_len <= 0:
            self._send_json(400, {"ok": False, "error": "EMPTY_AUDIO"})
            return
        if content_len > MAX_AUDIO_BYTES:
            self._send_json(413, {"ok": False, "error": "AUDIO_TOO_LARGE"})
            return

        raw = self.rfile.read(content_len)
        content_type = self.headers.get("Content-Type", "audio/wav")

        try:
            result = transcribe_audio_bytes(raw, content_type)
            print(
                f"[STT] ({result['elapsedMs']}ms, {result['device']}, peak={result['peak']:.2f}, gain={result['gain']:.1f}x) -> {result['text']!r}",
                flush=True,
            )
            self._send_json(200, result)
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": "INVALID_AUDIO", "message": str(exc)})
        except Exception as exc:  # noqa: BLE001
            self._send_json(500, {"ok": False, "error": "TRANSCRIBE_FAILED", "message": str(exc)})


def main() -> None:
    server = ThreadingHTTPServer((STT_HOST, STT_PORT), SttHandler)
    loader = threading.Thread(target=load_model, daemon=True)
    loader.start()
    print(f"[STT] Listening locally at http://{STT_HOST}:{STT_PORT} (loopback only)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
