/**
 * Dich vu phan tich lenh giong noi cho Kich ban 4:
 * - Uu tien goi Gemini API (ho tro ca am thanh WAV/WebM va van ban tieng Viet)
 *   khi co GEMINI_API_KEY trong server/.env.
 * - Tu dong du phong bang bo phan tich tu khoa tieng Viet khi chua cau hinh API key.
 */

const SYSTEM_INSTRUCTION = [
  'Bạn là trợ lý điều khiển Smart Room IoT bằng tiếng Việt.',
  'Từ câu nói hoặc đoạn ghi âm, hãy trích xuất ý định điều khiển và trả về DUY NHẤT một JSON hợp lệ đúng schema:',
  '{',
  '  "transcript": "nội dung người dùng vừa nói",',
  '  "actions": { "light": true|false|null, "fan": true|false|null, "mode": "AUTO"|"MANUAL"|null },',
  '  "reply_code": "FAN_ON|FAN_OFF|LIGHT_ON|LIGHT_OFF|ALL_ON|ALL_OFF|MODE_AUTO|MODE_MANUAL|UNKNOWN",',
  '  "reply_text": "câu phản hồi ngắn gọn bằng tiếng Việt"',
  '}',
  'Quy tắc:',
  '- Nếu bật/tắt đèn hoặc quạt cụ thể, đặt actions.mode = "MANUAL" trừ khi người dùng yêu cầu "tự động".',
  '- Câu kiểu "nóng quá" => bật quạt (fan: true, mode: "MANUAL").',
  '- Câu kiểu "tối quá" => bật đèn (light: true, mode: "MANUAL").',
  '- Không trả thêm markdown hay giải thích ngoài JSON.'
].join('\n');

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function parseVietnameseRule(rawText) {
  const transcript = String(rawText || '').trim();
  const s = stripAccents(transcript);

  const actions = { light: null, fan: null, mode: null };
  let replyCode = 'UNKNOWN';
  const replies = [];

  if (!s) {
    return {
      transcript: '(trống)',
      actions,
      reply_code: 'UNKNOWN',
      reply_text: 'Chưa nhận được nội dung câu lệnh.',
      provider: 'rule-fallback'
    };
  }

  const wantsAll = /\b(tat ca|het|toan bo|ca hai|all)\b/.test(s);
  const wantsOn = /\b(bat|mo|on|len)\b/.test(s);
  const wantsOff = /\b(tat|ngat|dong|off|xuong)\b/.test(s);
  const mentionsLight = /\b(den|bong|light)\b/.test(s);
  const mentionsFan = /\b(quat|fan|gio)\b/.test(s);

  if (/\b(tu dong|auto)\b/.test(s)) {
    actions.mode = 'AUTO';
    replyCode = 'MODE_AUTO';
    replies.push('Đã chuyển phòng sang chế độ tự động');
  } else if (/\b(thu cong|manual|bang tay)\b/.test(s)) {
    actions.mode = 'MANUAL';
    replyCode = 'MODE_MANUAL';
    replies.push('Đã chuyển sang chế độ điều khiển thủ công');
  }

  if (wantsAll && wantsOn && !wantsOff) {
    actions.light = true;
    actions.fan = true;
    actions.mode = actions.mode || 'MANUAL';
    replyCode = 'ALL_ON';
    replies.push('Đã bật cả đèn và quạt');
  } else if (wantsAll && wantsOff) {
    actions.light = false;
    actions.fan = false;
    actions.mode = actions.mode || 'MANUAL';
    replyCode = 'ALL_OFF';
    replies.push('Đã tắt cả đèn và quạt');
  } else {
    if (mentionsLight) {
      if (wantsOff && !wantsOn) {
        actions.light = false;
        actions.mode = actions.mode || 'MANUAL';
        replyCode = 'LIGHT_OFF';
        replies.push('Đã tắt đèn phòng');
      } else if (wantsOn) {
        actions.light = true;
        actions.mode = actions.mode || 'MANUAL';
        replyCode = 'LIGHT_ON';
        replies.push('Đã bật đèn phòng');
      }
    } else if (/\b(toi qua|khong thay duong)\b/.test(s)) {
      actions.light = true;
      actions.mode = actions.mode || 'MANUAL';
      replyCode = 'LIGHT_ON';
      replies.push('Đã bật đèn giúp bạn');
    }

    if (mentionsFan) {
      if (wantsOff && !wantsOn) {
        actions.fan = false;
        actions.mode = actions.mode || 'MANUAL';
        replyCode = mentionsLight ? replyCode : 'FAN_OFF';
        replies.push('Đã tắt quạt phòng');
      } else if (wantsOn) {
        actions.fan = true;
        actions.mode = actions.mode || 'MANUAL';
        replyCode = mentionsLight ? replyCode : 'FAN_ON';
        replies.push('Đã bật quạt phòng');
      }
    } else if (/\b(nong qua|oi buc|ngot ngat)\b/.test(s)) {
      actions.fan = true;
      actions.mode = actions.mode || 'MANUAL';
      replyCode = 'FAN_ON';
      replies.push('Đã bật quạt làm mát phòng');
    }
  }

  if (replies.length === 0) {
    return {
      transcript,
      actions,
      reply_code: 'UNKNOWN',
      reply_text: 'Chưa nhận diện được thiết bị. Hãy thử: "Bật đèn", "Tắt quạt", hoặc "Chế độ tự động".',
      provider: 'rule-fallback'
    };
  }

  return {
    transcript,
    actions,
    reply_code: replyCode,
    reply_text: replies.join(' và ') + '.',
    provider: 'rule-fallback'
  };
}

export async function parseVoiceCommand({ text, audioBase64, mimeType }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();

  if (apiKey && (audioBase64 || text)) {
    try {
      const parts = [{ text: SYSTEM_INSTRUCTION }];
      if (audioBase64) {
        parts.push({
          inline_data: {
            mime_type: mimeType || 'audio/wav',
            data: audioBase64
          }
        });
      } else {
        parts.push({ text: `Câu lệnh của người dùng: "${text}"` });
      }

      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            response_mime_type: 'application/json',
            temperature: 0.1
          }
        })
      });

      if (resp.ok) {
        const payload = await resp.json();
        const rawJson = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawJson) {
          const parsed = JSON.parse(rawJson);
          return {
            transcript: parsed.transcript || text || '(audio)',
            actions: {
              light: typeof parsed.actions?.light === 'boolean' ? parsed.actions.light : null,
              fan: typeof parsed.actions?.fan === 'boolean' ? parsed.actions.fan : null,
              mode: parsed.actions?.mode === 'AUTO' || parsed.actions?.mode === 'MANUAL' ? parsed.actions.mode : null
            },
            reply_code: parsed.reply_code || 'UNKNOWN',
            reply_text: parsed.reply_text || 'Đã xử lý câu lệnh.',
            provider: 'gemini-2.5-flash'
          };
        }
      }
    } catch (err) {
      console.warn('[VoiceAI] Gemini fallback to rule parser:', err.message);
    }
  }

  if (text) {
    return parseVietnameseRule(text);
  }

  return {
    transcript: '(audio chưa có GEMINI_API_KEY)',
    actions: { light: null, fan: null, mode: null },
    reply_code: 'UNKNOWN',
    reply_text: 'Để phân tích trực tiếp tệp âm thanh, hãy cấu hình GEMINI_API_KEY trong server/.env hoặc nhập lệnh văn bản.',
    provider: 'rule-fallback'
  };
}
