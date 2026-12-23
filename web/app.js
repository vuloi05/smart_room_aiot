const API_BASE = '/api';
const TOKEN_STORAGE_KEY = 'smart_room_jwt';
const REFRESH_TOKEN_STORAGE_KEY = 'smart_room_refresh_jwt';

const el = {
  authScreen: document.getElementById('authScreen'),
  appShell: document.getElementById('appShell'),
  loginForm: document.getElementById('loginForm'),
  loginUsername: document.getElementById('loginUsername'),
  loginPassword: document.getElementById('loginPassword'),
  totpStep: document.getElementById('totpStep'),
  loginTotpCode: document.getElementById('loginTotpCode'),
  btnLoginBack: document.getElementById('btnLoginBack'),
  loginError: document.getElementById('loginError'),
  btnLoginSubmit: document.getElementById('btnLoginSubmit'),
  btnSecurity: document.getElementById('btnSecurity'),
  btnLogout: document.getElementById('btnLogout'),
  securityModal: document.getElementById('securityModal'),
  btnCloseSecurity: document.getElementById('btnCloseSecurity'),
  securityUserMeta: document.getElementById('securityUserMeta'),
  defaultPwdBanner: document.getElementById('defaultPwdBanner'),
  changePasswordForm: document.getElementById('changePasswordForm'),
  secCurrentPwd: document.getElementById('secCurrentPwd'),
  secNewPwd: document.getElementById('secNewPwd'),
  btnChangePwd: document.getElementById('btnChangePwd'),
  pwdStatus: document.getElementById('pwdStatus'),
  totpStatusBadge: document.getElementById('totpStatusBadge'),
  totpOffControls: document.getElementById('totpOffControls'),
  totpOnControls: document.getElementById('totpOnControls'),
  btnSetupTotp: document.getElementById('btnSetupTotp'),
  totpSetupBox: document.getElementById('totpSetupBox'),
  totpSecretText: document.getElementById('totpSecretText'),
  totpEnableCode: document.getElementById('totpEnableCode'),
  btnEnableTotp: document.getElementById('btnEnableTotp'),
  totpDisablePwd: document.getElementById('totpDisablePwd'),
  totpDisableCode: document.getElementById('totpDisableCode'),
  btnDisableTotp: document.getElementById('btnDisableTotp'),
  totpFeedback: document.getElementById('totpFeedback'),
  privacySection: document.getElementById('privacySection'),
  btnClearVoiceLogs: document.getElementById('btnClearVoiceLogs'),
  btnClearAllData: document.getElementById('btnClearAllData'),
  privacyFeedback: document.getElementById('privacyFeedback'),
  currentUserLabel: document.getElementById('currentUserLabel'),
  connBadge: document.getElementById('connBadge'),
  connText: document.getElementById('connText'),
  deviceBadge: document.getElementById('deviceBadge'),
  deviceText: document.getElementById('deviceText'),
  btnModeAuto: document.getElementById('btnModeAuto'),
  btnModeManual: document.getElementById('btnModeManual'),
  rgbLedStatus: document.getElementById('rgbLedStatus'),
  rgbLedText: document.getElementById('rgbLedText'),
  btnLight: document.getElementById('btnLight'),
  lightStateLabel: document.getElementById('lightStateLabel'),
  btnFan: document.getElementById('btnFan'),
  fanStateLabel: document.getElementById('fanStateLabel'),
  controlFeedback: document.getElementById('controlFeedback'),
  btnVoiceTts: document.getElementById('btnVoiceTts'),
  voiceTtsLabel: document.getElementById('voiceTtsLabel'),
  btnMic: document.getElementById('btnMic'),
  micBtnLabel: document.getElementById('micBtnLabel'),
  voiceFeedback: document.getElementById('voiceFeedback'),
  voiceTranscript: document.getElementById('voiceTranscript'),
  voiceReplyText: document.getElementById('voiceReplyText'),
  configForm: document.getElementById('configForm'),
  tabAutoConfig: document.getElementById('tabAutoConfig'),
  tabAutoSchedule: document.getElementById('tabAutoSchedule'),
  scheduleCount: document.getElementById('scheduleCount'),
  schedulePane: document.getElementById('schedulePane'),
  scheduleForm: document.getElementById('scheduleForm'),
  schedAction: document.getElementById('schedAction'),
  schedTarget: document.getElementById('schedTarget'),
  schedKind: document.getElementById('schedKind'),
  schedMinutes: document.getElementById('schedMinutes'),
  schedTime: document.getElementById('schedTime'),
  btnAddSchedule: document.getElementById('btnAddSchedule'),
  scheduleStatus: document.getElementById('scheduleStatus'),
  schedulesList: document.getElementById('schedulesList'),
  cfgTemp: document.getElementById('cfgTemp'),
  cfgLux: document.getElementById('cfgLux'),
  cfgPirTimeout: document.getElementById('cfgPirTimeout'),
  btnSaveConfig: document.getElementById('btnSaveConfig'),
  configStatus: document.getElementById('configStatus'),
  climateHero: document.getElementById('climateHero'),
  metricTemp: document.getElementById('metricTemp'),
  metricTempNote: document.getElementById('metricTempNote'),
  metricHumid: document.getElementById('metricHumid'),
  metricHumidNote: document.getElementById('metricHumidNote'),
  metricLux: document.getElementById('metricLux'),
  metricLuxNote: document.getElementById('metricLuxNote'),
  metricPir: document.getElementById('metricPir'),
  metricPirNote: document.getElementById('metricPirNote'),
  chartRangeGroup: document.getElementById('chartRangeGroup'),
  lastUpdateTime: document.getElementById('lastUpdateTime'),
  chartEmpty: document.getElementById('chartEmpty'),
  tabAlerts: document.getElementById('tabAlerts'),
  alertCount: document.getElementById('alertCount'),
  tabAudit: document.getElementById('tabAudit'),
  auditCount: document.getElementById('auditCount'),
  tabVoice: document.getElementById('tabVoice'),
  voiceCount: document.getElementById('voiceCount'),
  alertsFeed: document.getElementById('alertsFeed'),
  auditFeed: document.getElementById('auditFeed'),
  voiceFeed: document.getElementById('voiceFeed')
};

const ALERT_LABELS = {
  OVER_TEMP: 'Nhiệt độ vượt ngưỡng',
  DEVICE_ALERT: 'Cảnh báo thiết bị'
};

const SOURCE_LABELS = {
  web: 'Web',
  touch: 'Cảm ứng ES3C28P',
  voice: 'Giọng nói',
  auto: 'Tự động hóa',
  schedule: 'Hẹn giờ',
  system: 'Hệ thống'
};

const appState = {
  token: localStorage.getItem(TOKEN_STORAGE_KEY) || '',
  refreshToken: localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY) || '',
  pendingTempToken: '',
  ttsEnabled: localStorage.getItem('smart_room_tts') !== 'off',
  user: null,
  online: false,
  pendingCommand: false,
  pendingTarget: null,
  light: false,
  fan: false,
  mode: 'AUTO',
  chartRange: 'all',
  tempThreshold: 30.0,
  luxThreshold: 120,
  latestTelemetry: null,
  alerts: [],
  auditLogs: [],
  schedules: [],
  voiceLogs: []
};

let telemetryChart = null;
let configStatusTimer = null;
let controlFeedbackTimer = null;
let wsConn = null;
let wsReconnectTimer = null;
let uiInitialized = false;

function formatTime(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  return d.toLocaleTimeString('vi-VN', { hour12: false });
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (appState.token) {
    headers.Authorization = `Bearer ${appState.token}`;
  }
  return headers;
}

function saveTokens(token, refreshToken) {
  if (token) {
    appState.token = token;
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  }
  if (refreshToken) {
    appState.refreshToken = refreshToken;
    localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken);
  }
}

async function tryRefreshSession() {
  if (!appState.refreshToken) return false;
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: appState.refreshToken })
    });
    if (!res.ok) return false;
    const body = await res.json().catch(() => ({}));
    if (body.token) {
      saveTokens(body.token, body.refreshToken);
      if (body.user) appState.user = body.user;
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

async function apiFetch(url, options = {}, _retried = false) {
  const res = await fetch(url, {
    ...options,
    headers: getAuthHeaders(options.headers || {})
  });
  if (res.status === 401) {
    if (!_retried && (await tryRefreshSession())) {
      return apiFetch(url, options, true);
    }
    logout('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
    throw new Error('UNAUTHORIZED');
  }
  return res;
}

function showLoginScreen(errorMessage = '') {
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (wsConn) {
    try {
      wsConn.onclose = null;
      wsConn.close();
    } catch {
      // ignore
    }
    wsConn = null;
  }
  el.appShell.hidden = true;
  el.authScreen.hidden = false;
  if (errorMessage) {
    el.loginError.textContent = errorMessage;
    el.loginError.hidden = false;
  } else {
    el.loginError.hidden = true;
    el.loginError.textContent = '';
  }
}

function syncSecurityModalUi() {
  const user = appState.user;
  if (!user) return;
  const isAdmin = user.role === 'admin';
  el.securityUserMeta.textContent = `Tài khoản: ${user.username} • Quyền: ${isAdmin ? 'Quản trị (admin)' : 'Chỉ xem (viewer)'}`;
  el.defaultPwdBanner.hidden = !user.mustChangePassword;
  el.totpStatusBadge.textContent = user.totpEnabled ? 'Đang bật' : 'Chưa bật';
  el.totpStatusBadge.className = user.totpEnabled ? 'status-pill is-ack' : 'status-pill is-cleared';
  el.totpOffControls.hidden = Boolean(user.totpEnabled);
  el.totpOnControls.hidden = !user.totpEnabled;
  el.privacySection.hidden = !isAdmin;
}

function showDashboardScreen() {
  el.authScreen.hidden = true;
  el.appShell.hidden = false;
  if (appState.user) {
    const roleTag = appState.user.role === 'admin' ? '' : ' (Chỉ xem)';
    el.currentUserLabel.textContent = `${appState.user.username}${roleTag}`;
    syncSecurityModalUi();
  }
}

function logout(reason = '') {
  appState.token = '';
  appState.refreshToken = '';
  appState.pendingTempToken = '';
  appState.user = null;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
  if (el.securityModal) el.securityModal.hidden = true;
  if (el.totpStep) el.totpStep.hidden = true;
  if (el.btnLoginBack) el.btnLoginBack.hidden = true;
  if (el.loginTotpCode) el.loginTotpCode.value = '';
  showLoginScreen(reason);
}

function setConnectionStatus(connected) {
  el.connBadge.classList.toggle('is-online', connected);
  el.connBadge.classList.toggle('is-offline', !connected);
  el.connText.textContent = connected ? 'Đã kết nối máy chủ' : 'Mất kết nối máy chủ';
}

function showControlFeedback(message, isError = false, autoHideMs = 0) {
  if (controlFeedbackTimer) {
    clearTimeout(controlFeedbackTimer);
    controlFeedbackTimer = null;
  }
  if (!message) {
    el.controlFeedback.hidden = true;
    el.controlFeedback.textContent = '';
    el.controlFeedback.classList.remove('is-error');
    return;
  }
  el.controlFeedback.hidden = false;
  el.controlFeedback.textContent = message;
  el.controlFeedback.classList.toggle('is-error', isError);
  if (autoHideMs > 0) {
    controlFeedbackTimer = setTimeout(() => {
      syncControlAvailability();
    }, autoHideMs);
  }
}

function syncControlAvailability() {
  const isViewer = Boolean(appState.user && appState.user.role !== 'admin');
  const locked = isViewer || !appState.online || appState.pendingCommand;
  el.btnLight.disabled = locked;
  el.btnFan.disabled = locked;
  el.btnModeAuto.disabled = locked;
  el.btnModeManual.disabled = locked;
  if (el.btnSaveConfig) el.btnSaveConfig.disabled = isViewer;
  if (el.btnAddSchedule) el.btnAddSchedule.disabled = isViewer;
  if (el.btnMic) el.btnMic.disabled = isViewer;

  el.btnLight.classList.toggle('is-pending', appState.pendingCommand && appState.pendingTarget === 'light');
  el.btnFan.classList.toggle('is-pending', appState.pendingCommand && appState.pendingTarget === 'fan');

  if (appState.pendingCommand && appState.pendingTarget === 'light') {
    el.lightStateLabel.textContent = 'Đang gửi lệnh...';
  } else {
    el.lightStateLabel.textContent = appState.light ? 'Đang bật' : 'Đang tắt';
  }

  if (appState.pendingCommand && appState.pendingTarget === 'fan') {
    el.fanStateLabel.textContent = 'Đang gửi lệnh...';
  } else {
    el.fanStateLabel.textContent = appState.fan ? 'Đang bật' : 'Đang tắt';
  }

  if (isViewer) {
    showControlFeedback('Chế độ chỉ xem (viewer) — tài khoản không có quyền điều khiển thiết bị.', false);
  } else if (!appState.online) {
    showControlFeedback('ES3C28P đang ngoại tuyến — tạm khóa điều khiển để tránh lệch trạng thái.', false);
  } else if (!controlFeedbackTimer) {
    showControlFeedback('');
  }
}

function applyDeviceState(state) {
  if (!state) return;
  appState.online = Boolean(state.online);
  appState.light = Boolean(state.light);
  appState.fan = Boolean(state.fan);
  appState.mode = state.mode === 'MANUAL' ? 'MANUAL' : 'AUTO';

  el.deviceBadge.classList.toggle('is-online', appState.online);
  el.deviceBadge.classList.toggle('is-offline', !appState.online);
  if (state.nodes) {
    const { hmiOnline, sensorOnline } = state.nodes;
    if (hmiOnline && sensorOnline) el.deviceText.textContent = '2/2 nút trực tuyến';
    else if (sensorOnline) el.deviceText.textContent = 'Nút cảm biến trực tuyến';
    else if (hmiOnline) el.deviceText.textContent = 'ES3C28P trực tuyến';
    else el.deviceText.textContent = 'Thiết bị ngoại tuyến';
  } else {
    el.deviceText.textContent = appState.online ? 'ES3C28P trực tuyến' : 'Thiết bị ngoại tuyến';
  }

  el.btnLight.classList.toggle('is-on', appState.light);
  el.btnLight.setAttribute('aria-pressed', String(appState.light));

  el.btnFan.classList.toggle('is-on', appState.fan);
  el.btnFan.setAttribute('aria-pressed', String(appState.fan));

  const isAuto = appState.mode === 'AUTO';
  el.btnModeAuto.classList.toggle('is-selected', isAuto);
  el.btnModeManual.classList.toggle('is-selected', !isAuto);

  syncControlAvailability();

  if (state.latestTelemetry) {
    applyTelemetry(state.latestTelemetry, false);
  }
}

function applyConfig(cfg) {
  if (!cfg) return;
  if (typeof cfg.tempThreshold === 'number') {
    appState.tempThreshold = cfg.tempThreshold;
    el.cfgTemp.value = cfg.tempThreshold;
  }
  if (typeof cfg.luxThreshold === 'number') {
    appState.luxThreshold = cfg.luxThreshold;
    el.cfgLux.value = cfg.luxThreshold;
  }
  if (typeof cfg.pirTimeoutSec === 'number') {
    el.cfgPirTimeout.value = cfg.pirTimeoutSec;
  }
  if (appState.latestTelemetry) {
    applyTelemetry(appState.latestTelemetry, false);
  }
}

function getHumidNote(humid) {
  if (humid < 40) return 'Khô';
  if (humid <= 65) return 'Dễ chịu';
  return 'Ẩm';
}

function renderEmptyTelemetry() {
  appState.latestTelemetry = null;
  el.climateHero.classList.remove('is-alert');

  el.metricTemp.textContent = '--.-';
  el.metricTempNote.textContent = 'Chưa có dữ liệu';

  el.metricHumid.textContent = '--.-';
  el.metricHumidNote.textContent = 'Chưa có dữ liệu';

  el.metricLux.textContent = '---';
  el.metricLuxNote.textContent = 'Chưa có dữ liệu';

  el.metricPir.textContent = '--';
  el.metricPirNote.textContent = 'Chưa có dữ liệu';

  el.rgbLedStatus.classList.remove('is-warn');
  el.rgbLedText.textContent = 'Chưa có dữ liệu nhiệt';
  el.lastUpdateTime.textContent = 'Chưa có dữ liệu';
  if (el.chartEmpty) el.chartEmpty.hidden = false;
}

function applyTelemetry(data, pushChart = true) {
  if (!data || typeof data.temp !== 'number') return;
  appState.latestTelemetry = data;
  if (el.chartEmpty) el.chartEmpty.hidden = true;

  const humidVal = Number(data.humid ?? 0);
  const luxVal = Math.round(Number(data.lux ?? 0));
  const hasMotion = Number(data.motion) === 1;
  const isOverTemp = data.temp >= appState.tempThreshold;

  el.metricTemp.textContent = data.temp.toFixed(1);
  el.climateHero.classList.toggle('is-alert', isOverTemp);
  el.metricTempNote.textContent = isOverTemp
    ? `Vượt ngưỡng ${appState.tempThreshold.toFixed(1)} °C`
    : `Ổn định (ngưỡng ${appState.tempThreshold.toFixed(1)} °C)`;

  el.metricHumid.textContent = humidVal.toFixed(1);
  el.metricHumidNote.textContent = getHumidNote(humidVal);

  if (data.lux != null && Number.isFinite(Number(data.lux))) {
    const luxVal = Math.round(Number(data.lux));
    el.metricLux.textContent = String(luxVal);
    el.metricLuxNote.textContent = luxVal < appState.luxThreshold ? 'Thiếu sáng' : 'Đủ sáng';
  } else {
    el.metricLux.textContent = '---';
    el.metricLuxNote.textContent = 'Chưa gắn BH1750';
  }

  if (data.motion != null && Number.isFinite(Number(data.motion))) {
    const hasMotion = Number(data.motion) === 1;
    el.metricPir.textContent = hasMotion ? 'Có người' : 'Phòng trống';
    el.metricPirNote.textContent = data.mock ? 'Dữ liệu mô phỏng' : 'Cảm biến thực tế';
  } else {
    el.metricPir.textContent = '--';
    el.metricPirNote.textContent = 'Chưa gắn PIR';
  }

  el.rgbLedStatus.classList.toggle('is-warn', isOverTemp);
  el.rgbLedText.textContent = isOverTemp ? 'Cảnh báo nhiệt' : 'Đèn báo ổn định';

  el.lastUpdateTime.textContent = formatTime(data.createdAt || Date.now());

  if (pushChart && telemetryChart) {
    telemetryChart.data.labels.push(formatTime(data.createdAt || Date.now()));
    telemetryChart.data.datasets[0].data.push(data.temp);
    telemetryChart.data.datasets[1].data.push(humidVal);
    if (telemetryChart.data.labels.length > 40) {
      telemetryChart.data.labels.shift();
      telemetryChart.data.datasets[0].data.shift();
      telemetryChart.data.datasets[1].data.shift();
    }
    telemetryChart.update('none');
  }
}

function renderAlerts() {
  const activeCount = appState.alerts.filter((a) => a.status !== 'CLEARED').length;
  el.alertCount.textContent = String(activeCount);
  if (appState.alerts.length === 0) {
    el.alertsFeed.innerHTML =
      '<div class="feed-empty">Chưa có cảnh báo. Hệ thống ghi nhận và tự xóa (Clear Alarm) theo luật ngưỡng.</div>';
    return;
  }

  el.alertsFeed.innerHTML = appState.alerts
    .map((a) => {
      const title = ALERT_LABELS[a.type] || a.type || 'Cảnh báo hệ thống';
      const status = a.status || 'ACTIVE';
      const statusClass = status === 'CLEARED' ? 'is-cleared' : status === 'ACKNOWLEDGED' ? 'is-ack' : 'is-active';
      const statusText =
        status === 'CLEARED' ? 'Đã hết' : status === 'ACKNOWLEDGED' ? 'Đã xác nhận' : 'Đang cảnh báo';
      const dotClass = status === 'CLEARED' ? 'is-cleared' : 'is-alert';
      const actionButtons =
        status === 'CLEARED'
          ? ''
          : `<span class="alarm-actions">
               ${status === 'ACTIVE' ? `<button class="tiny-action-btn" data-alarm-action="ack" data-alarm-id="${escapeHtml(a._id)}" type="button">Xác nhận</button>` : ''}
               <button class="tiny-action-btn" data-alarm-action="clear" data-alarm-id="${escapeHtml(a._id)}" type="button">Đóng</button>
             </span>`;
      return `
      <div class="feed-item">
        <span class="feed-dot ${dotClass}" aria-hidden="true"></span>
        <div class="feed-body">
          <div class="feed-item-head">
            <span>${escapeHtml(title)}</span>
            <span class="feed-time tabular-num">${formatTime(a.createdAt)}</span>
          </div>
          <div class="feed-msg">${escapeHtml(a.message)}</div>
          <div class="alarm-meta-row">
            <span class="status-pill ${statusClass}">${statusText}</span>
            ${actionButtons}
          </div>
        </div>
      </div>`;
    })
    .join('');
}

function renderAuditLogs() {
  el.auditCount.textContent = String(appState.auditLogs.length);
  if (appState.auditLogs.length === 0) {
    el.auditFeed.innerHTML =
      '<div class="feed-empty">Chưa có thao tác nào. Mọi lệnh từ Web, màn hình cảm ứng, giọng nói hoặc hẹn giờ sẽ ghi tại đây.</div>';
    return;
  }

  el.auditFeed.innerHTML = appState.auditLogs
    .map((item) => {
      const src = SOURCE_LABELS[item.source] || item.source || 'Hệ thống';
      return `
      <div class="feed-item">
        <span class="feed-dot is-audit" aria-hidden="true"></span>
        <div class="feed-body">
          <div class="feed-item-head">
            <span>${escapeHtml(item.summary)}</span>
            <span class="feed-time tabular-num">${formatTime(item.createdAt)}</span>
          </div>
          <div class="feed-msg">${escapeHtml(src)} · ${escapeHtml(item.actor || 'ES3C28P')}</div>
        </div>
      </div>`;
    })
    .join('');
}

function renderSchedules() {
  el.scheduleCount.textContent = String(appState.schedules.length);
  if (appState.schedules.length === 0) {
    el.schedulesList.innerHTML =
      '<div class="feed-empty" style="padding:10px 6px;">Chưa có lịch hẹn giờ đang hoạt động.</div>';
    return;
  }

  el.schedulesList.innerHTML = appState.schedules
    .map(
      (s) => `
      <div class="schedule-item">
        <span>${escapeHtml(s.title)}</span>
        <button class="schedule-del-btn" data-schedule-id="${escapeHtml(s._id)}" type="button">Hủy</button>
      </div>`
    )
    .join('');
}

async function refreshSchedules() {
  try {
    const res = await apiFetch(`${API_BASE}/schedules`);
    if (res.ok) {
      appState.schedules = await res.json();
      renderSchedules();
    }
  } catch {
    // ignore
  }
}

async function loadTelemetryRange(range) {
  appState.chartRange = range;
  el.chartRangeGroup.querySelectorAll('.range-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.range === range);
  });
  try {
    const res = await apiFetch(`${API_BASE}/telemetry?range=${encodeURIComponent(range)}&limit=60`);
    if (res.ok) {
      const rows = await res.json();
      initChart(rows);
      if (rows.length > 0 && range === 'all') {
        applyTelemetry(rows[rows.length - 1], false);
      } else if (rows.length === 0 && !appState.latestTelemetry) {
        renderEmptyTelemetry();
      }
    }
  } catch {
    // ignore
  }
}

function renderVoiceLogs() {
  el.voiceCount.textContent = String(appState.voiceLogs.length);
  if (appState.voiceLogs.length === 0) {
    el.voiceFeed.innerHTML =
      '<div class="feed-empty">Chưa có lịch sử giọng nói. Nhấn nút Micro bên trái để ra lệnh.</div>';
    return;
  }

  el.voiceFeed.innerHTML = appState.voiceLogs
    .map(
      (v) => `
      <div class="feed-item">
        <span class="feed-dot is-voice" aria-hidden="true"></span>
        <div class="feed-body">
          <div class="feed-item-head">
            <span>"${escapeHtml(v.transcript)}"</span>
            <span class="feed-time tabular-num">${formatTime(v.createdAt)}</span>
          </div>
          <div class="feed-msg">${escapeHtml(v.replyText || '')}</div>
        </div>
      </div>`
    )
    .join('');
}

function initChart(rows) {
  if (el.chartEmpty) el.chartEmpty.hidden = rows.length > 0;
  const canvas = document.getElementById('telemetryChart');
  if (!canvas || typeof Chart === 'undefined') return;

  if (telemetryChart) {
    telemetryChart.destroy();
    telemetryChart = null;
  }

  Chart.defaults.font.family = '"Be Vietnam Pro", system-ui, sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = '#6b7280';

  const ctx = canvas.getContext('2d');
  const tempGradient = ctx.createLinearGradient(0, 0, 0, 235);
  tempGradient.addColorStop(0, 'rgba(217, 119, 6, 0.16)');
  tempGradient.addColorStop(1, 'rgba(217, 119, 6, 0.0)');

  const humidGradient = ctx.createLinearGradient(0, 0, 0, 235);
  humidGradient.addColorStop(0, 'rgba(37, 99, 235, 0.14)');
  humidGradient.addColorStop(1, 'rgba(37, 99, 235, 0.0)');

  telemetryChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: rows.map((r) => formatTime(r.createdAt)),
      datasets: [
        {
          label: 'Nhiệt độ (°C)',
          data: rows.map((r) => r.temp),
          borderColor: '#d97706',
          backgroundColor: tempGradient,
          borderWidth: 2.2,
          tension: 0.36,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 5,
          pointHoverBackgroundColor: '#d97706',
          pointHoverBorderColor: '#ffffff',
          pointHoverBorderWidth: 2,
          yAxisID: 'y'
        },
        {
          label: 'Độ ẩm (%)',
          data: rows.map((r) => r.humid),
          borderColor: '#2563eb',
          backgroundColor: humidGradient,
          borderWidth: 2.2,
          tension: 0.36,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 5,
          pointHoverBackgroundColor: '#2563eb',
          pointHoverBorderColor: '#ffffff',
          pointHoverBorderWidth: 2,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#111827',
          titleColor: '#f9fafb',
          bodyColor: '#f3f4f6',
          padding: 10,
          cornerRadius: 10,
          displayColors: true,
          boxWidth: 8,
          boxHeight: 8,
          usePointStyle: true
        }
      },
      scales: {
        x: {
          border: { display: false },
          grid: { display: false },
          ticks: { maxTicksLimit: 7, maxRotation: 0 }
        },
        y: {
          type: 'linear',
          position: 'left',
          border: { display: false, dash: [4, 4] },
          grid: { color: 'rgba(15, 23, 42, 0.06)' },
          ticks: { callback: (val) => `${val}°` }
        },
        y1: {
          type: 'linear',
          position: 'right',
          border: { display: false },
          grid: { drawOnChartArea: false },
          ticks: { callback: (val) => `${val}%` }
        }
      }
    }
  });
}

async function sendCommand(payload, target = null) {
  if (!appState.online) {
    showControlFeedback('ES3C28P đang ngoại tuyến — không thể gửi lệnh.', true, 3500);
    return;
  }
  if (appState.pendingCommand) return;

  appState.pendingCommand = true;
  appState.pendingTarget = target;
  syncControlAvailability();

  try {
    const res = await apiFetch(`${API_BASE}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, source: 'web' })
    });
    const body = await res.json().catch(() => ({}));

    if (res.ok && body.confirmed) {
      appState.pendingCommand = false;
      appState.pendingTarget = null;
      applyDeviceState(body.state);
      showControlFeedback('');
    } else {
      appState.pendingCommand = false;
      appState.pendingTarget = null;
      if (body.state) applyDeviceState(body.state);
      else syncControlAvailability();
      showControlFeedback(body.message || 'Thiết bị chưa phản hồi xác nhận lệnh.', true, 4000);
    }
  } catch (err) {
    appState.pendingCommand = false;
    appState.pendingTarget = null;
    syncControlAvailability();
    if (err.message !== 'UNAUTHORIZED') {
      showControlFeedback('Không gửi được lệnh tới máy chủ.', true, 4000);
    }
  }
}

function syncTtsUi() {
  if (!el.btnVoiceTts) return;
  el.btnVoiceTts.classList.toggle('is-on', appState.ttsEnabled);
  el.btnVoiceTts.setAttribute('aria-pressed', String(appState.ttsEnabled));
  el.voiceTtsLabel.textContent = appState.ttsEnabled ? 'Đọc phản hồi' : 'Tắt tiếng';
}

function speakVietnamese(text) {
  if (!appState.ttsEnabled || !text || typeof window.speechSynthesis === 'undefined') return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(text));
    utter.lang = 'vi-VN';
    utter.rate = 1.02;
    const voices = window.speechSynthesis.getVoices() || [];
    const viVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('vi'));
    if (viVoice) utter.voice = viVoice;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore browser TTS restrictions
  }
}

function showVoiceResult(transcript, replyText) {
  el.voiceFeedback.hidden = false;
  el.voiceTranscript.textContent = transcript || '';
  el.voiceReplyText.textContent = replyText || '';
}

async function submitVoiceText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return;

  showVoiceResult(`"${trimmed}"`, 'Đang xử lý câu lệnh...');

  try {
    const res = await apiFetch(`${API_BASE}/voice-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: trimmed, deviceId: 'web-client' })
    });

    if (res.ok) {
      const data = await res.json();
      const reply = data.reply_text || 'Đã thực hiện lệnh.';
      showVoiceResult(`"${data.transcript || trimmed}"`, reply);
      speakVietnamese(reply);
    } else {
      showVoiceResult(`"${trimmed}"`, 'Không gửi được lệnh tới máy chủ.');
    }
  } catch (err) {
    if (err.message !== 'UNAUTHORIZED') {
      showVoiceResult(`"${trimmed}"`, 'Không kết nối được tới máy chủ.');
    }
  }
}

async function submitVoiceAudio(blob) {
  if (!blob || blob.size === 0) {
    showVoiceResult('Không có dữ liệu âm thanh', 'Vui lòng thử nói lại gần micro hơn.');
    return;
  }

  const contentType = (blob.type || 'audio/webm').split(';')[0];
  showVoiceResult('Đang gửi đoạn ghi âm...', 'Đang xử lý câu lệnh...');

  try {
    const res = await apiFetch(`${API_BASE}/voice-command`, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'X-Device-Id': 'web-client'
      },
      body: blob
    });

    if (res.ok) {
      const data = await res.json();
      const reply = data.reply_text || 'Đã xử lý xong.';
      showVoiceResult(
        data.transcript ? `"${data.transcript}"` : 'Đã nhận âm thanh',
        reply
      );
      speakVietnamese(reply);
    } else {
      showVoiceResult('Gửi âm thanh thất bại', 'Máy chủ không xử lý được yêu cầu.');
    }
  } catch (err) {
    if (err.message !== 'UNAUTHORIZED') {
      showVoiceResult('Lỗi kết nối', 'Không kết nối được tới máy chủ.');
    }
  }
}

function setupVoiceControl() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  if (SpeechRec) {
    const recognition = new SpeechRec();
    recognition.lang = 'vi-VN';
    recognition.interimResults = false;
    let isListening = false;

    el.btnMic.addEventListener('click', () => {
      if (isListening) {
        recognition.stop();
        return;
      }
      try {
        isListening = true;
        el.btnMic.classList.add('is-listening');
        el.micBtnLabel.textContent = 'Đang nghe... nhấn để dừng';
        recognition.start();
      } catch {
        isListening = false;
        el.btnMic.classList.remove('is-listening');
        el.micBtnLabel.textContent = 'Nhấn để nói';
      }
    });

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        submitVoiceText(transcript);
      }
    };

    recognition.onerror = () => {
      showVoiceResult('Không nhận được giọng nói', 'Hãy kiểm tra quyền micro và thử nói lại.');
    };

    recognition.onend = () => {
      isListening = false;
      el.btnMic.classList.remove('is-listening');
      el.micBtnLabel.textContent = 'Nhấn để nói';
    };
    return;
  }

  if (navigator.mediaDevices?.getUserMedia && typeof window.MediaRecorder !== 'undefined') {
    let mediaRecorder = null;
    let audioStream = null;
    let chunks = [];

    const resetRecordingUi = () => {
      el.btnMic.classList.remove('is-listening');
      el.micBtnLabel.textContent = 'Nhấn để nói';
    };

    el.btnMic.addEventListener('click', async () => {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
        return;
      }

      try {
        audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        chunks = [];
        mediaRecorder = new MediaRecorder(audioStream);

        mediaRecorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            chunks.push(event.data);
          }
        };

        mediaRecorder.onstop = () => {
          const mimeType = mediaRecorder.mimeType || 'audio/webm';
          const blob = new Blob(chunks, { type: mimeType });
          audioStream.getTracks().forEach((track) => track.stop());
          audioStream = null;
          mediaRecorder = null;
          resetRecordingUi();
          submitVoiceAudio(blob);
        };

        el.btnMic.classList.add('is-listening');
        el.micBtnLabel.textContent = 'Đang ghi âm... nhấn để dừng';
        mediaRecorder.start();
      } catch {
        if (audioStream) {
          audioStream.getTracks().forEach((track) => track.stop());
          audioStream = null;
        }
        resetRecordingUi();
        showVoiceResult('Chưa truy cập được micro', 'Vui lòng cấp quyền sử dụng micro cho trình duyệt.');
      }
    });
    return;
  }

  el.btnMic.disabled = true;
  el.micBtnLabel.textContent = 'Trình duyệt không hỗ trợ micro';
}

function connectWebSocket() {
  if (!appState.token) return;
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (wsConn) {
    try {
      wsConn.onclose = null;
      wsConn.close();
    } catch {
      // ignore
    }
  }

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(appState.token)}`);
  wsConn = ws;

  ws.onopen = () => setConnectionStatus(true);
  ws.onclose = (evt) => {
    setConnectionStatus(false);
    if (evt.code === 4001) {
      logout('Phiên WebSocket không hợp lệ, vui lòng đăng nhập lại.');
      return;
    }
    if (appState.token) {
      wsReconnectTimer = setTimeout(connectWebSocket, 3000);
    }
  };
  ws.onmessage = (evt) => {
    try {
      const msg = JSON.parse(evt.data);
      if (msg.event === 'telemetry') applyTelemetry(msg.data, true);
      if (msg.event === 'state') applyDeviceState(msg.data);
      if (msg.event === 'config') applyConfig(msg.data);
      if (msg.event === 'alert') {
        appState.alerts.unshift(msg.data);
        appState.alerts = appState.alerts.slice(0, 25);
        renderAlerts();
      }
      if (msg.event === 'alert_update') {
        const idx = appState.alerts.findIndex((a) => a._id === msg.data._id);
        if (idx >= 0) appState.alerts[idx] = msg.data;
        else appState.alerts.unshift(msg.data);
        renderAlerts();
      }
      if (msg.event === 'audit') {
        appState.auditLogs.unshift(msg.data);
        appState.auditLogs = appState.auditLogs.slice(0, 30);
        renderAuditLogs();
      }
      if (msg.event === 'schedules_changed') {
        refreshSchedules();
      }
      if (msg.event === 'voice') {
        appState.voiceLogs.unshift(msg.data);
        appState.voiceLogs = appState.voiceLogs.slice(0, 20);
        renderVoiceLogs();
      }
      if (msg.event === 'voice_cleared') {
        appState.voiceLogs = [];
        renderVoiceLogs();
      }
      if (msg.event === 'data_cleared') {
        if (msg.data?.scopes?.includes('audit')) {
          appState.auditLogs = [];
          renderAuditLogs();
        }
        if (msg.data?.scopes?.includes('telemetry')) {
          initChart([]);
          renderEmptyTelemetry();
        }
      }
    } catch (err) {
      console.error('WS parse error:', err);
    }
  };
}

function switchTab(tabName) {
  const showAlerts = tabName === 'alerts';
  const showAudit = tabName === 'audit';
  const showVoice = tabName === 'voice';

  el.tabAlerts.classList.toggle('is-active', showAlerts);
  el.tabAlerts.setAttribute('aria-selected', String(showAlerts));
  el.tabAudit.classList.toggle('is-active', showAudit);
  el.tabAudit.setAttribute('aria-selected', String(showAudit));
  el.tabVoice.classList.toggle('is-active', showVoice);
  el.tabVoice.setAttribute('aria-selected', String(showVoice));

  el.alertsFeed.hidden = !showAlerts;
  el.auditFeed.hidden = !showAudit;
  el.voiceFeed.hidden = !showVoice;
}

function switchAutoTab(tabName) {
  const showConfig = tabName === 'config';
  el.tabAutoConfig.classList.toggle('is-active', showConfig);
  el.tabAutoConfig.setAttribute('aria-selected', String(showConfig));
  el.tabAutoSchedule.classList.toggle('is-active', !showConfig);
  el.tabAutoSchedule.setAttribute('aria-selected', String(!showConfig));
  el.configForm.hidden = !showConfig;
  el.schedulePane.hidden = showConfig;
}

function bindDashboardEventsOnce() {
  if (uiInitialized) return;
  uiInitialized = true;

  el.btnLight.addEventListener('click', () =>
    sendCommand({ light: !appState.light, mode: 'MANUAL' }, 'light')
  );
  el.btnFan.addEventListener('click', () =>
    sendCommand({ fan: !appState.fan, mode: 'MANUAL' }, 'fan')
  );
  el.btnModeAuto.addEventListener('click', () => sendCommand({ mode: 'AUTO' }, 'mode'));
  el.btnModeManual.addEventListener('click', () => sendCommand({ mode: 'MANUAL' }, 'mode'));

  el.btnLogout.addEventListener('click', () => logout(''));

  el.btnSecurity.addEventListener('click', () => {
    syncSecurityModalUi();
    el.pwdStatus.textContent = '';
    el.totpFeedback.textContent = '';
    el.privacyFeedback.textContent = '';
    el.securityModal.hidden = false;
  });

  el.btnCloseSecurity.addEventListener('click', () => {
    el.securityModal.hidden = true;
  });

  el.securityModal.addEventListener('click', (e) => {
    if (e.target === el.securityModal) el.securityModal.hidden = true;
  });

  el.changePasswordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.pwdStatus.textContent = 'Đang cập nhật...';
    el.btnChangePwd.disabled = true;
    try {
      const res = await apiFetch(`${API_BASE}/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: el.secCurrentPwd.value,
          newPassword: el.secNewPwd.value
        })
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        if (body.user) appState.user = body.user;
        el.secCurrentPwd.value = '';
        el.secNewPwd.value = '';
        syncSecurityModalUi();
        el.pwdStatus.textContent = 'Đã đổi mật khẩu';
      } else {
        el.pwdStatus.textContent = body.message || 'Đổi mật khẩu thất bại';
      }
    } catch {
      el.pwdStatus.textContent = 'Lỗi kết nối';
    } finally {
      el.btnChangePwd.disabled = false;
    }
  });

  el.btnSetupTotp.addEventListener('click', async () => {
    el.totpFeedback.textContent = 'Đang tạo khóa...';
    try {
      const res = await apiFetch(`${API_BASE}/auth/2fa/setup`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.secret) {
        el.totpSecretText.textContent = body.secret;
        el.totpSetupBox.hidden = false;
        el.totpFeedback.textContent = 'Quét/nhập khóa vào Authenticator rồi xác nhận mã 6 số.';
      } else {
        el.totpFeedback.textContent = body.message || 'Không tạo được khóa 2FA';
      }
    } catch {
      el.totpFeedback.textContent = 'Lỗi kết nối';
    }
  });

  el.btnEnableTotp.addEventListener('click', async () => {
    el.totpFeedback.textContent = 'Đang xác minh...';
    try {
      const res = await apiFetch(`${API_BASE}/auth/2fa/enable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: el.totpEnableCode.value.trim() })
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        if (body.user) appState.user = body.user;
        el.totpEnableCode.value = '';
        el.totpSetupBox.hidden = true;
        syncSecurityModalUi();
        el.totpFeedback.textContent = 'Đã bật 2FA thành công';
      } else {
        el.totpFeedback.textContent = body.message || 'Mã không hợp lệ';
      }
    } catch {
      el.totpFeedback.textContent = 'Lỗi kết nối';
    }
  });

  el.btnDisableTotp.addEventListener('click', async () => {
    el.totpFeedback.textContent = 'Đang tắt 2FA...';
    try {
      const res = await apiFetch(`${API_BASE}/auth/2fa/disable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: el.totpDisablePwd.value,
          code: el.totpDisableCode.value.trim()
        })
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        if (body.user) appState.user = body.user;
        el.totpDisablePwd.value = '';
        el.totpDisableCode.value = '';
        syncSecurityModalUi();
        el.totpFeedback.textContent = 'Đã tắt 2FA';
      } else {
        el.totpFeedback.textContent = body.message || 'Tắt 2FA thất bại';
      }
    } catch {
      el.totpFeedback.textContent = 'Lỗi kết nối';
    }
  });

  el.btnClearVoiceLogs.addEventListener('click', async () => {
    if (!window.confirm('Xóa toàn bộ lịch sử lệnh giọng nói?')) return;
    try {
      const res = await apiFetch(`${API_BASE}/privacy/voice-logs`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      el.privacyFeedback.textContent = res.ok
        ? body.message || 'Đã xóa lịch sử giọng nói.'
        : body.message || 'Không có quyền xóa.';
    } catch {
      el.privacyFeedback.textContent = 'Lỗi kết nối';
    }
  });

  el.btnClearAllData.addEventListener('click', async () => {
    if (!window.confirm('Xóa toàn bộ dữ liệu cảm biến, giọng nói và nhật ký hoạt động?')) return;
    try {
      const res = await apiFetch(`${API_BASE}/privacy/my-data`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopes: ['voice', 'telemetry', 'audit'] })
      });
      const body = await res.json().catch(() => ({}));
      el.privacyFeedback.textContent = res.ok
        ? body.message || 'Đã xóa dữ liệu.'
        : body.message || 'Không có quyền xóa.';
    } catch {
      el.privacyFeedback.textContent = 'Lỗi kết nối';
    }
  });

  el.configForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (configStatusTimer) clearTimeout(configStatusTimer);
    el.configStatus.textContent = 'Đang lưu...';
    el.btnSaveConfig.disabled = true;

    try {
      const res = await apiFetch(`${API_BASE}/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tempThreshold: Number(el.cfgTemp.value),
          luxThreshold: Number(el.cfgLux.value),
          pirTimeoutSec: Number(el.cfgPirTimeout.value)
        })
      });
      if (res.ok) {
        const updated = await res.json();
        applyConfig(updated);
        el.configStatus.textContent = updated.deviceSynced
          ? 'Đã lưu & đồng bộ mạch'
          : 'Đã lưu (chờ mạch trực tuyến)';
      } else {
        el.configStatus.textContent = 'Lưu thất bại';
      }
    } catch (err) {
      if (err.message !== 'UNAUTHORIZED') {
        el.configStatus.textContent = 'Lỗi kết nối';
      }
    } finally {
      el.btnSaveConfig.disabled = false;
      configStatusTimer = setTimeout(() => {
        el.configStatus.textContent = '';
      }, 3500);
    }
  });

  el.tabAlerts.addEventListener('click', () => switchTab('alerts'));
  el.tabAudit.addEventListener('click', () => switchTab('audit'));
  el.tabVoice.addEventListener('click', () => switchTab('voice'));

  el.tabAutoConfig.addEventListener('click', () => switchAutoTab('config'));
  el.tabAutoSchedule.addEventListener('click', () => switchAutoTab('schedule'));

  el.schedKind.addEventListener('change', () => {
    const isCountdown = el.schedKind.value === 'countdown';
    el.schedMinutes.hidden = !isCountdown;
    el.schedTime.hidden = isCountdown;
  });

  el.scheduleForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.btnAddSchedule.disabled = true;
    el.scheduleStatus.textContent = 'Đang tạo...';
    try {
      const payload = {
        kind: el.schedKind.value,
        target: el.schedTarget.value,
        action: el.schedAction.value,
        minutes: Number(el.schedMinutes.value),
        timeOfDay: el.schedTime.value
      };
      const res = await apiFetch(`${API_BASE}/schedules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        el.scheduleStatus.textContent = 'Đã thêm lịch';
        await refreshSchedules();
      } else {
        el.scheduleStatus.textContent = body.message || 'Tạo lịch thất bại';
      }
    } catch (err) {
      if (err.message !== 'UNAUTHORIZED') el.scheduleStatus.textContent = 'Lỗi kết nối';
    } finally {
      el.btnAddSchedule.disabled = false;
      setTimeout(() => {
        el.scheduleStatus.textContent = '';
      }, 3000);
    }
  });

  el.schedulesList.addEventListener('click', async (e) => {
    const btn = e.target.closest('.schedule-del-btn');
    if (!btn) return;
    const id = btn.dataset.scheduleId;
    if (!id) return;
    btn.disabled = true;
    try {
      await apiFetch(`${API_BASE}/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refreshSchedules();
    } catch {
      btn.disabled = false;
    }
  });

  el.chartRangeGroup.addEventListener('click', (e) => {
    const pill = e.target.closest('.range-pill');
    if (!pill || !pill.dataset.range) return;
    loadTelemetryRange(pill.dataset.range);
  });

  el.alertsFeed.addEventListener('click', async (e) => {
    const btn = e.target.closest('.tiny-action-btn');
    if (!btn) return;
    const id = btn.dataset.alarmId;
    const action = btn.dataset.alarmAction;
    if (!id || !action) return;
    btn.disabled = true;
    try {
      await apiFetch(`${API_BASE}/alerts/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
    } catch {
      btn.disabled = false;
    }
  });

  syncTtsUi();
  if (el.btnVoiceTts) {
    el.btnVoiceTts.addEventListener('click', () => {
      appState.ttsEnabled = !appState.ttsEnabled;
      localStorage.setItem('smart_room_tts', appState.ttsEnabled ? 'on' : 'off');
      if (!appState.ttsEnabled && typeof window.speechSynthesis !== 'undefined') {
        window.speechSynthesis.cancel();
      }
      syncTtsUi();
    });
  }

  setupVoiceControl();
}

async function loadDashboardData() {
  bindDashboardEventsOnce();
  showDashboardScreen();

  try {
    const [stateRes, teleRes, alertRes, auditRes, schedRes, voiceRes] = await Promise.all([
      apiFetch(`${API_BASE}/state`),
      apiFetch(`${API_BASE}/telemetry?range=${encodeURIComponent(appState.chartRange)}&limit=60`),
      apiFetch(`${API_BASE}/alerts?limit=25`),
      apiFetch(`${API_BASE}/audit-logs?limit=30`),
      apiFetch(`${API_BASE}/schedules`),
      apiFetch(`${API_BASE}/voice-logs?limit=20`)
    ]);

    if (stateRes.ok) {
      const { state, config } = await stateRes.json();
      applyConfig(config);
      applyDeviceState(state);
    }
    if (teleRes.ok) {
      const rows = await teleRes.json();
      initChart(rows);
      if (rows.length > 0) {
        applyTelemetry(rows[rows.length - 1], false);
      } else {
        renderEmptyTelemetry();
      }
    }
    if (alertRes.ok) {
      appState.alerts = await alertRes.json();
      renderAlerts();
    }
    if (auditRes.ok) {
      appState.auditLogs = await auditRes.json();
      renderAuditLogs();
    }
    if (schedRes.ok) {
      appState.schedules = await schedRes.json();
      renderSchedules();
    }
    if (voiceRes.ok) {
      appState.voiceLogs = await voiceRes.json();
      renderVoiceLogs();
    }
    setConnectionStatus(true);
    connectWebSocket();
  } catch (err) {
    if (err.message !== 'UNAUTHORIZED') {
      setConnectionStatus(false);
    }
  }
}

async function verifySessionAndStart() {
  if (!appState.token) {
    showLoginScreen();
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/auth/me`, {
      headers: getAuthHeaders()
    });
    if (res.ok) {
      const data = await res.json();
      appState.user = data.user;
      await loadDashboardData();
      return;
    }
  } catch {
    // network error -> show login
  }
  logout();
}

function setupLoginForm() {
  el.btnLoginBack.addEventListener('click', () => {
    appState.pendingTempToken = '';
    el.totpStep.hidden = true;
    el.btnLoginBack.hidden = true;
    el.loginTotpCode.value = '';
    el.loginError.hidden = true;
    el.btnLoginSubmit.textContent = 'Đăng nhập';
  });

  el.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.loginError.hidden = true;
    el.btnLoginSubmit.disabled = true;
    el.btnLoginSubmit.textContent = appState.pendingTempToken ? 'Đang xác minh 2FA...' : 'Đang đăng nhập...';

    try {
      if (appState.pendingTempToken) {
        const res = await fetch(`${API_BASE}/auth/2fa/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tempToken: appState.pendingTempToken,
            code: el.loginTotpCode.value.trim()
          })
        });
        const body = await res.json().catch(() => ({}));
        if (res.ok && body.token) {
          appState.pendingTempToken = '';
          el.totpStep.hidden = true;
          el.btnLoginBack.hidden = true;
          el.loginTotpCode.value = '';
          el.loginPassword.value = '';
          saveTokens(body.token, body.refreshToken);
          appState.user = body.user;
          await loadDashboardData();
        } else {
          el.loginError.textContent = body.message || 'Mã xác thực 2FA không đúng.';
          el.loginError.hidden = false;
        }
        return;
      }

      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: el.loginUsername.value.trim(),
          password: el.loginPassword.value
        })
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.requires2fa && body.tempToken) {
        appState.pendingTempToken = body.tempToken;
        el.totpStep.hidden = false;
        el.btnLoginBack.hidden = false;
        el.loginTotpCode.focus();
      } else if (res.ok && body.token) {
        saveTokens(body.token, body.refreshToken);
        appState.user = body.user;
        el.loginPassword.value = '';
        await loadDashboardData();
      } else {
        el.loginError.textContent = body.message || 'Đăng nhập thất bại.';
        el.loginError.hidden = false;
      }
    } catch {
      el.loginError.textContent = 'Không kết nối được tới máy chủ.';
      el.loginError.hidden = false;
    } finally {
      el.btnLoginSubmit.disabled = false;
      el.btnLoginSubmit.textContent = appState.pendingTempToken ? 'Xác nhận 2FA' : 'Đăng nhập';
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  setupLoginForm();
  verifySessionAndStart();
});
