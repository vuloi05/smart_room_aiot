/**
 * ============================================================================
 * Dich vu phan tich lenh giong noi thong minh — Smart Room AIoT (Kich ban 4)
 * ============================================================================
 * Ho tro 100% noi bo (khong can API key) va tuy chon Gemini API khi co key:
 * 1. Cau ghep thiet bi trai nguoc ("Bat den nhung tat quat", "Tat den, mo quat")
 * 2. Kich ban ngu canh 1 cau ("Di ngu", "Ra khoi phong", "Nong qua", "Toi qua", "Lanh qua")
 * 3. Hen gio & doi nguong bang 1 cau ("Tat den sau 15 phut", "Bat quat luc 17 gio 30", "Dat nguong 28 do")
 * 4. Hoi - dap trang thai thuc te tu MongoDB ("Phong dang bat gi?", "Nhiet do bao nhieu?")
 */

const SYSTEM_INSTRUCTION = [
  'Bạn là trợ lý điều khiển Smart Room IoT bằng tiếng Việt.',
  'Từ câu nói hoặc đoạn ghi âm, hãy trích xuất ý định điều khiển và trả về DUY NHẤT một JSON hợp lệ đúng schema:',
  '{',
  '  "transcript": "nội dung người dùng vừa nói",',
  '  "intent": "CONTROL|SCENE|SCHEDULE_CREATE|SCHEDULE_CLEAR|CONFIG_UPDATE|QUERY|UNKNOWN",',
  '  "actions": { "light": true|false|null, "fan": true|false|null, "mode": "AUTO"|"MANUAL"|null },',
  '  "reply_code": "FAN_ON|FAN_OFF|LIGHT_ON|LIGHT_OFF|ALL_ON|ALL_OFF|COMBO|MODE_AUTO|MODE_MANUAL|SCENE_SLEEP|SCENE_AWAY|QUERY|UNKNOWN",',
  '  "reply_text": "câu phản hồi ngắn gọn bằng tiếng Việt"',
  '}',
  'Không trả thêm markdown hay giải thích ngoài JSON.'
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

function normalizeSpokenVietnamese(s) {
  let out = s
    .replace(/\blanh quat\b/g, 'lanh qua')
    .replace(/\bnong quat\b/g, 'nong qua')
    .replace(/\btoi quai\b/g, 'toi qua')
    .replace(/\btoi quat\b/g, 'tat quat')
    .replace(/\b(toan vo|con bo|toan bo)\b/g, 'toan bo')
    .replace(/\b(chet bi|tiet bi)\b/g, 'thiet bi')
    .replace(/\bquac\b/g, 'quat')
    .replace(/\btap\s+(?=(den|quat|bong|het|tat ca|toan bo|thiet bi)\b)/g, 'tat ')
    .replace(/\bnua tieng\b/g, '30 phut')
    .replace(/\bnua gio\b/g, '30 phut')
    .replace(/\b(mot|1)\s*(tieng|gio)\s*ruoi\b/g, '90 phut')
    .replace(/\b(hai|2)\s*(tieng|gio)\s*ruoi\b/g, '150 phut')
    .replace(/\b(\d{1,2})\s*(gio|h)\s*ruoi\b/g, '$1:30');

  const wordToNum = [
    ['sau muoi', '60'],
    ['bon muoi lam', '45'],
    ['ba muoi', '30'],
    ['hai muoi lam', '25'],
    ['hai muoi', '20'],
    ['muoi lam', '15'],
    ['muoi hai', '12'],
    ['muoi mot', '11'],
    ['muoi', '10'],
    ['chin', '9'],
    ['tam', '8'],
    ['bay', '7'],
    ['sau', '6'],
    ['nam', '5'],
    ['bon', '4'],
    ['tu', '4'],
    ['ba', '3'],
    ['hai', '2'],
    ['mot', '1']
  ];

  // Chi thay so bang chu khi dung ngay truoc don vi thoi gian / nhiet do
  for (const [word, num] of wordToNum) {
    const re = new RegExp(`\\b${word}\\s+(?=(phut|tieng|gio|giay|do|lux))`, 'g');
    out = out.replace(re, `${num} `);
  }
  return out;
}

function detectTarget(s) {
  const mentionsAll = /\b(tat ca|het|toan bo|ca hai|ca den va quat|ca quat va den|thiet bi|all)\b/.test(s);
  const mentionsLight = /\b(den|bong|light)\b/.test(s);
  const mentionsFan = /\b(quat|fan|gio)\b/.test(s);
  if (mentionsAll || (mentionsLight && mentionsFan)) return 'all';
  if (mentionsLight) return 'light';
  if (mentionsFan) return 'fan';
  return null;
}

function buildQueryReply(s, context = {}) {
  const state = context.state || {};
  const config = context.config || {};
  const schedules = Array.isArray(context.schedules) ? context.schedules : [];
  const tele = state.latestTelemetry || null;

  const asksSchedule = /\b(lich|hen gio)\b/.test(s);
  const asksClimate = /\b(nhiet do|do am|anh sang|may do|nong khong|lanh khong|co nguoi|co ai|hien dien)\b/.test(s);
  const asksDevices = /\b(den|quat|thiet bi|dang bat|dang tat|co gi|trang thai|kiem tra|the nao|ra sao)\b/.test(s);

  const parts = [];

  if (asksSchedule) {
    if (schedules.length === 0) {
      parts.push('Hiện chưa có lịch hẹn giờ nào đang hoạt động.');
    } else {
      const titles = schedules.slice(0, 3).map((item) => item.title).join('; ');
      parts.push(`Đang có ${schedules.length} lịch hẹn giờ: ${titles}.`);
    }
  }

  if (asksClimate) {
    if (tele && typeof tele.temp === 'number') {
      const motionText = Number(tele.motion) === 1 ? 'có người trong phòng' : 'phòng đang trống';
      const lightText =
        typeof tele.lux === 'number'
          ? `ánh sáng ${Math.round(tele.lux)} lux`
          : 'chưa có cảm biến ánh sáng';
      parts.push(
        `Nhiệt độ phòng là ${tele.temp.toFixed(1)} độ C, độ ẩm ${Number(tele.humid ?? 0).toFixed(0)}%, ${lightText}, ${motionText}.`
      );
    } else {
      const thresh = Number(config.tempThreshold ?? 30);
      parts.push(
        `Hiện chưa có dữ liệu cảm biến môi trường do chưa gắn cảm biến rời. Ngưỡng tự động bật quạt đang đặt ở ${thresh} độ C.`
      );
    }
  }

  if (asksDevices || parts.length === 0) {
    const connText = state.online ? 'Hệ thống phòng đang trực tuyến' : 'Hệ thống phòng đang ngoại tuyến';
    const lightText = state.light ? 'đèn phòng đang bật' : 'đèn phòng đang tắt';
    const fanText = state.fan ? 'quạt làm mát đang bật' : 'quạt làm mát đang tắt';
    const modeText = state.mode === 'AUTO' ? 'chế độ tự động' : 'chế độ thủ công';
    parts.push(`${connText}: ${lightText}, ${fanText}, đang ở ${modeText}.`);
    if (!asksSchedule && schedules.length > 0) {
      parts.push(`Ngoài ra có ${schedules.length} lịch hẹn giờ đang chờ.`);
    }
  }

  return parts.join(' ');
}

export function parseVietnameseRule(rawText, context = {}) {
  const transcript = String(rawText || '').trim();
  // Thay "tất cả" trước khi bỏ dấu để không đụng độ với động từ "tắt" (cùng thành "tat")
  const safeTranscript = transcript.replace(/\btất\s+cả\b/gi, 'toàn bộ');
  const base = stripAccents(safeTranscript);
  const s = normalizeSpokenVietnamese(base);

  const emptyResult = {
    transcript: transcript || '(trống)',
    intent: 'UNKNOWN',
    actions: { light: null, fan: null, mode: null },
    schedule: null,
    clearSchedules: false,
    configPatch: null,
    reply_code: 'UNKNOWN',
    reply_text: 'Chưa nhận được nội dung câu lệnh.',
    provider: 'smart-rule-v2'
  };

  if (!s) return emptyResult;

  // --------------------------------------------------------------------------
  // 1. Hủy lịch hẹn giờ ("Hủy tất cả hẹn giờ", "Xóa lịch hẹn")
  // --------------------------------------------------------------------------
  if (/\b(huy|xoa|bo|don)\b.*\b(hen gio|lich hen|lich)\b/.test(s)) {
    return {
      ...emptyResult,
      intent: 'SCHEDULE_CLEAR',
      clearSchedules: true,
      reply_code: 'SCHEDULE_CLEAR',
      reply_text: 'Đã hủy toàn bộ lịch hẹn giờ đang hoạt động.'
    };
  }

  // --------------------------------------------------------------------------
  // 2. Tạo lịch hẹn giờ bằng 1 câu ("Tắt đèn sau 15 phút", "Bật quạt lúc 17 giờ 30")
  // --------------------------------------------------------------------------
  const countdownMatch = s.match(/\b(?:sau|trong)\s+(\d{1,4})\s*(phut|tieng|gio)\b/);
  const dailyMatch = s.match(/\b(?:luc|vao luc|vao|lúc)?\s*(\d{1,2})\s*(?::|gio|h)\s*(\d{1,2})?\b/);
  const hasScheduleCue = Boolean(countdownMatch) || /\b(hen gio|hen|hang ngay|moi ngay|luc|vao luc)\b/.test(s);

  if (hasScheduleCue && (countdownMatch || dailyMatch)) {
    const schedTarget = detectTarget(s);
    const wantsOff = /\b(tat(?!\s+ca\b(?!\s+hai\b))|ngat|dong|off)\b/.test(s);
    const wantsOn = /\b(bat|mo|on)\b/.test(s);
    const schedAction = wantsOff && !wantsOn ? 'OFF' : wantsOn ? 'ON' : null;

    if (schedTarget && schedAction) {
      const targetText =
        schedTarget === 'all' ? 'đèn và quạt' : schedTarget === 'light' ? 'đèn phòng' : 'quạt làm mát';
      const actionText = schedAction === 'ON' ? 'bật' : 'tắt';

      if (countdownMatch) {
        const rawNum = Number(countdownMatch[1]);
        const unit = countdownMatch[2];
        const minutes = unit === 'phut' ? rawNum : rawNum * 60;
        if (minutes >= 1 && minutes <= 1440) {
          return {
            ...emptyResult,
            intent: 'SCHEDULE_CREATE',
            schedule: { kind: 'countdown', target: schedTarget, action: schedAction, minutes },
            reply_code: 'SCHEDULE_CREATED',
            reply_text: `Đã hẹn giờ ${actionText} ${targetText} sau ${minutes} phút.`
          };
        }
      } else if (dailyMatch) {
        let hour = Number(dailyMatch[1]);
        const minute = dailyMatch[2] ? Number(dailyMatch[2]) : 0;
        if (/\b(chieu|toi|dem)\b/.test(s) && hour >= 1 && hour < 12) {
          hour += 12;
        } else if (/\bsang\b/.test(s) && hour === 12) {
          hour = 0;
        }
        if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
          const timeOfDay = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
          return {
            ...emptyResult,
            intent: 'SCHEDULE_CREATE',
            schedule: { kind: 'daily', target: schedTarget, action: schedAction, timeOfDay },
            reply_code: 'SCHEDULE_CREATED',
            reply_text: `Đã đặt lịch hằng ngày ${actionText} ${targetText} lúc ${timeOfDay}.`
          };
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. Chỉnh ngưỡng tự động hóa ("Đặt ngưỡng bật quạt 28 độ", "Nhiệt độ trên 20 độ C thì bật quạt")
  // --------------------------------------------------------------------------
  const explicitCfg = /\b(dat|cai|chinh|doi|sua|thiet lap)\b.*\b(nguong|nhiet do|anh sang|thoi gian vang)\b/.test(s);
  const naturalTempRule =
    /\bnhiet do\b.*\b(tren|tu|vuot|lon hon|duoi|thap hon)\b.*\d{2}/.test(s) &&
    /\b(bat|tat|mo)\b.*\bquat\b/.test(s);
  const naturalLuxRule =
    /\banh sang\b.*\b(duoi|thap hon|tren|tu|vuot)\b.*\d{2,4}\s*(?:lux|lx)\b/.test(s) &&
    /\b(bat|tat|mo)\b.*\bden\b/.test(s);

  if (explicitCfg || naturalTempRule || naturalLuxRule) {
    const configPatch = {};
    const cfgNotes = [];

    const tempMatch = s.match(/(\d{2}(?:[.,]\d)?)\s*(?:do|c\b)/);
    if (tempMatch) {
      const val = Number(tempMatch[1].replace(',', '.'));
      if (val >= 15 && val <= 50) {
        configPatch.tempThreshold = val;
        cfgNotes.push(`ngưỡng bật/tắt quạt ${val} °C`);
      }
    }

    const luxMatch = s.match(/(\d{2,4})\s*(?:lux|lx)\b/);
    if (luxMatch) {
      const val = Number(luxMatch[1]);
      if (val >= 10 && val <= 1000) {
        configPatch.luxThreshold = val;
        cfgNotes.push(`ngưỡng ánh sáng ${val} lux`);
      }
    }

    const pirMatch = s.match(/(\d{1,3})\s*(?:giay|s\b)/);
    if (pirMatch) {
      const val = Number(pirMatch[1]);
      if (val >= 5 && val <= 600) {
        configPatch.pirTimeoutSec = val;
        cfgNotes.push(`tắt đèn khi vắng sau ${val} giây`);
      }
    }

    if (cfgNotes.length > 0) {
      const autoHint = !explicitCfg ? ' (áp dụng khi ở chế độ tự động)' : '';
      return {
        ...emptyResult,
        intent: 'CONFIG_UPDATE',
        configPatch,
        reply_code: 'CONFIG_UPDATED',
        reply_text: `Đã cập nhật ${cfgNotes.join(', ')}${autoHint}.`
      };
    }
  }

  // --------------------------------------------------------------------------
  // 4. Kịch bản ngữ cảnh 1 câu ("Đi ngủ", "Ra khỏi phòng", "Về nhà rồi")
  // --------------------------------------------------------------------------
  if (/\b(di ngu|ngu thoi|chuc ngu ngon|gio di ngu)\b/.test(s)) {
    return {
      ...emptyResult,
      intent: 'SCENE',
      actions: { light: false, fan: false, mode: 'MANUAL' },
      reply_code: 'SCENE_SLEEP',
      reply_text: 'Chúc bạn ngủ ngon. Đã tắt đèn và quạt làm mát.'
    };
  }

  if (/\b(ra khoi phong|ra ngoai|di ra ngoai|roi phong)\b/.test(s)) {
    return {
      ...emptyResult,
      intent: 'SCENE',
      actions: { light: false, fan: false, mode: 'MANUAL' },
      reply_code: 'SCENE_AWAY',
      reply_text: 'Đã kích hoạt chế độ ra ngoài: tắt toàn bộ đèn và quạt.'
    };
  }

  if (/\b(ve nha roi|toi ve roi|ve phong roi|mo phong)\b/.test(s)) {
    return {
      ...emptyResult,
      intent: 'SCENE',
      actions: { light: true, fan: true, mode: 'MANUAL' },
      reply_code: 'SCENE_HOME',
      reply_text: 'Chào mừng bạn về phòng. Đã bật đèn và quạt làm mát.'
    };
  }

  // --------------------------------------------------------------------------
  // 5. Hỏi - Đáp trạng thái phòng ("Phòng đang bật gì?", "Nhiệt độ bao nhiêu?")
  // --------------------------------------------------------------------------
  const looksLikeQuestion =
    /\b(bao nhieu|may do|the nao|ra sao|co dang|dang bat|dang tat|co gi|kiem tra|trang thai|xem lich|co lich|nhiet do|do am|anh sang|co nguoi khong|co ai khong|co ai trong phong)\b/.test(
      s
    ) && !/\b(bat den|tat den|bat quat|tat quat|mo den|mo quat|tat het|bat tat ca|tat ca)\b/.test(s);

  if (looksLikeQuestion) {
    return {
      ...emptyResult,
      intent: 'QUERY',
      reply_code: 'QUERY_STATUS',
      reply_text: buildQueryReply(s, context)
    };
  }

  // --------------------------------------------------------------------------
  // 6. Tách mệnh đề độc lập cho câu ghép thiết bị trái ngược
  //    Ví dụ: "Bật đèn nhưng tắt quạt", "Tắt đèn, mở quạt", "Bật quạt giữ đèn tắt"
  // --------------------------------------------------------------------------
  const actions = { light: null, fan: null, mode: null };

  // Chuyển chế độ AUTO / MANUAL
  if (/\b(tu dong|auto)\b/.test(s)) {
    actions.mode = 'AUTO';
  } else if (/\b(thu cong|manual|bang tay)\b/.test(s)) {
    actions.mode = 'MANUAL';
  }

  // Tách mệnh đề theo dấu câu, từ nối, hoặc ranh giới "thiết bị + hành động" ("tắt quạt bật đèn")
  const clauseSource = s.replace(
    /\b(den|bong|quat|thiet bi)\s+(?=(?:bat|mo|tat|ngat|dong|khong|dung|giu)\b)/g,
    '$1, '
  );
  const clauses = clauseSource
    .split(/(?:[,;.]|\b(?:nhung|con|ma|roi|va)\b)/)
    .map((c) => c.trim())
    .filter(Boolean);

  let lastPolarity = null; // true = ON, false = OFF (cho trường hợp "bật đèn và quạt")

  for (const clause of clauses) {
    const negatedOn = /\b(khong|dung|khoi|giu)\b.*\b(bat|mo|on)\b/.test(clause) || /\bgiu\b.*\btat\b/.test(clause);
    const hasOff = negatedOn || /\b(tat(?!\s+ca\b(?!\s+hai\b))|ngat|dong|off|xuong)\b/.test(clause);
    const hasOn = !negatedOn && /\b(bat|mo|on|len)\b/.test(clause);

    const polarity = hasOff && !hasOn ? false : hasOn && !hasOff ? true : lastPolarity;
    if (hasOff && !hasOn) lastPolarity = false;
    else if (hasOn && !hasOff) lastPolarity = true;

    const cAll = /\b(tat ca|het|toan bo|ca hai|thiet bi|all)\b/.test(clause);
    const cLight = /\b(den|bong|light)\b/.test(clause);
    const cFan = /\b(quat|fan|gio)\b/.test(clause);

    if (cAll && polarity !== null) {
      actions.light = polarity;
      actions.fan = polarity;
    } else {
      if (cLight && polarity !== null) actions.light = polarity;
      if (cFan && polarity !== null) actions.fan = polarity;
    }

    // Ngữ cảnh tự nhiên trong mệnh đề (cho phép cả khi kèm từ khóa thiết bị như "lạnh quá tắt quạt")
    if (/\b(toi qua|hoi toi|khong thay duong|thieu sang)\b/.test(clause) && !hasOff) {
      actions.light = true;
    }
    if (/\b(sang qua|choi qua)\b/.test(clause) && !hasOn) {
      actions.light = false;
    }
    if (/\b(nong qua|hoi nong|nong that|oi buc|ngot ngat)\b/.test(clause) && !hasOff) {
      actions.fan = true;
    }
    if (/\b(lanh qua|hoi lanh|ret qua|mat roi)\b/.test(clause) && !hasOn) {
      actions.fan = false;
    }
  }

  // Nếu có điều khiển đèn/quạt cụ thể mà chưa nêu chế độ -> tự chuyển MANUAL
  if ((actions.light !== null || actions.fan !== null) && actions.mode === null) {
    actions.mode = 'MANUAL';
  }

  const replies = [];
  if (actions.light === true && actions.fan === true) {
    replies.push('Đã bật cả đèn phòng và quạt làm mát');
  } else if (actions.light === false && actions.fan === false) {
    replies.push('Đã tắt cả đèn phòng và quạt làm mát');
  } else {
    if (actions.light === true) replies.push('đã bật đèn phòng');
    if (actions.light === false) replies.push('đã tắt đèn phòng');
    if (actions.fan === true) replies.push('đã bật quạt làm mát');
    if (actions.fan === false) replies.push('đã tắt quạt làm mát');
  }

  if (actions.mode === 'AUTO') {
    replies.push('chuyển sang chế độ tự động');
  } else if (actions.mode === 'MANUAL' && actions.light === null && actions.fan === null) {
    replies.push('chuyển sang chế độ thủ công');
  }

  if (replies.length === 0) {
    return {
      ...emptyResult,
      intent: 'UNKNOWN',
      reply_code: 'UNKNOWN',
      reply_text: 'Chưa hiểu câu lệnh.'
    };
  }

  let replyCode = 'COMBO';
  if (actions.light !== null && actions.fan !== null) {
    replyCode = actions.light && actions.fan ? 'ALL_ON' : !actions.light && !actions.fan ? 'ALL_OFF' : 'COMBO';
  } else if (actions.light !== null) {
    replyCode = actions.light ? 'LIGHT_ON' : 'LIGHT_OFF';
  } else if (actions.fan !== null) {
    replyCode = actions.fan ? 'FAN_ON' : 'FAN_OFF';
  } else if (actions.mode) {
    replyCode = actions.mode === 'AUTO' ? 'MODE_AUTO' : 'MODE_MANUAL';
  }

  const joined = replies.join(' và ');
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1) + '.';

  return {
    ...emptyResult,
    intent: 'CONTROL',
    actions,
    reply_code: replyCode,
    reply_text: capitalized
  };
}

const LOCAL_STT_URL = (process.env.LOCAL_STT_URL || 'http://127.0.0.1:5005/transcribe').trim();

async function transcribeWithLocalWhisper(audioBase64, mimeType) {
  const audioBuf = Buffer.from(audioBase64, 'base64');
  if (audioBuf.length === 0) {
    return { ok: true, text: '', elapsedMs: 0, device: 'local' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(LOCAL_STT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': (mimeType || 'audio/wav').split(';')[0].trim()
      },
      body: audioBuf,
      signal: controller.signal
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      return { ok: false, error: `HTTP_${resp.status}`, detail: errBody.slice(0, 160) };
    }
    const data = await resp.json();
    return {
      ok: true,
      text: String(data.text || '').trim(),
      elapsedMs: Number(data.elapsedMs || 0),
      device: data.device || 'local',
      model: data.model || 'whisper'
    };
  } catch (err) {
    return { ok: false, error: 'UNAVAILABLE', detail: err.message };
  } finally {
    clearTimeout(timer);
  }
}

export async function parseVoiceCommand({ text, audioBase64, mimeType, context = {} }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();

  // 1. Có âm thanh -> ưu tiên tuyệt đối Local Whisper STT (100% nội bộ, không gửi lên mạng)
  if (audioBase64) {
    const stt = await transcribeWithLocalWhisper(audioBase64, mimeType);
    if (stt.ok) {
      if (!stt.text) {
        return {
          transcript: '(không nghe rõ lời nói)',
          intent: 'UNKNOWN',
          actions: { light: null, fan: null, mode: null },
          schedule: null,
          clearSchedules: false,
          configPatch: null,
          reply_code: 'NO_SPEECH',
          reply_text: 'Không nghe rõ lời nói. Hãy nói gần micro hơn và thử lại.',
          provider: 'local-whisper',
          sttMs: stt.elapsedMs
        };
      }
      const parsed = parseVietnameseRule(stt.text, context);
      return {
        ...parsed,
        provider: 'local-whisper+smart-rule',
        sttMs: stt.elapsedMs,
        sttDevice: stt.device,
        sttModel: stt.model
      };
    }

    return {
      transcript: '(chưa kết nối được Local STT)',
      intent: 'UNKNOWN',
      actions: { light: null, fan: null, mode: null },
      schedule: null,
      clearSchedules: false,
      configPatch: null,
      reply_code: 'STT_UNAVAILABLE',
      reply_text: 'Dịch vụ Local STT (Whisper 127.0.0.1:5005) chưa khởi động hoặc đang tải mô hình.',
      provider: 'local-whisper'
    };
  }

  // 2. Có text -> xử lý nhanh nội bộ (0 ms, 100% riêng tư)
  if (text) {
    const localResult = parseVietnameseRule(text, context);
    if (localResult.intent !== 'UNKNOWN' || !apiKey) {
      return localResult;
    }
  }

  if (apiKey && text) {
    try {
      const parts = [
        { text: SYSTEM_INSTRUCTION },
        { text: `Câu lệnh của người dùng: "${text}"` }
      ];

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
          if (parsed.transcript) {
            const ruleFromTranscript = parseVietnameseRule(parsed.transcript, context);
            if (ruleFromTranscript.intent !== 'UNKNOWN') {
              return { ...ruleFromTranscript, provider: 'gemini+smart-rule' };
            }
          }
          return {
            transcript: parsed.transcript || text || '(audio)',
            intent: parsed.intent || 'CONTROL',
            actions: {
              light: typeof parsed.actions?.light === 'boolean' ? parsed.actions.light : null,
              fan: typeof parsed.actions?.fan === 'boolean' ? parsed.actions.fan : null,
              mode: parsed.actions?.mode === 'AUTO' || parsed.actions?.mode === 'MANUAL' ? parsed.actions.mode : null
            },
            schedule: null,
            clearSchedules: false,
            configPatch: null,
            reply_code: parsed.reply_code || 'UNKNOWN',
            reply_text: parsed.reply_text || 'Đã xử lý câu lệnh.',
            provider: 'gemini-2.5-flash'
          };
        }
      }
    } catch (err) {
      console.warn('[VoiceAI] Gemini fallback to smart-rule-v2:', err.message);
    }
  }

  return parseVietnameseRule(text || '', context);
}
