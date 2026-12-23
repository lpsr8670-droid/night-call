const API = "https://night-call.nag1batorpom.workers.dev";
const TOKEN_KEY = "nightbell_token";
const TIMEOUT_MS = 15000;

const $ = (id) => document.getElementById(id);
let token = localStorage.getItem(TOKEN_KEY) || "";
let pollTimer = null;
let confirmTimer = null;
let polling = false;
let loadSeq = 0;

async function request(path, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || TIMEOUT_MS);
  try {
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
    const r = await fetch(API + path, { ...opts, headers, signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function api(path, opts = {}) {
  const tries = opts.tries || 2;
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await request(path, opts);
      if (res.status === 401 && path !== "/api/login") logoutLocal();
      return res;
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastErr;
}

function show(view) {
  $("loginView").hidden = view !== "login";
  $("mainView").hidden = view !== "main";
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function logoutLocal() {
  token = "";
  localStorage.removeItem(TOKEN_KEY);
  stopPolling();
  resetPanicBtn();
  show("login");
}

const pad = (n) => String(n).padStart(2, "0");
function fmtTime(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  const now = new Date();
  const t = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  if (d.toDateString() === now.toDateString()) return "今天 " + t;
  return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + t;
}

function setStatus(kind, text) {
  $("statusPill").className = "pill " + kind;
  $("statusText").textContent = text;
}

function render(state) {
  $("connWarn").hidden = true;
  if (state.connected) setStatus("on", "已连接");
  else setStatus("off", "未连接");
  $("lastSeen").textContent = state.lastSeen ? "最后在线：" + fmtTime(state.lastSeen) : "最后在线：暂无记录";

  const card = $("activeCard");
  const a = state.alarm;
  if (!a) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  if (!a.acked) {
    card.className = "panel alert";
    const kind = a.type === "panic" ? "紧急呼救" : "闹钟";
    $("activeText").textContent = state.connected
      ? "已发送" + kind + "（" + fmtTime(a.at) + "），他的手机正在响铃…"
      : "已发送" + kind + "（" + fmtTime(a.at) + "），但手机未连接，重新连接后自动送达。";
  } else {
    card.className = "panel alert done";
    const kind = a.type === "panic" ? "呼救" : "闹钟";
    $("activeText").textContent = "他已醒来并停止" + kind + "（" + fmtTime(a.ackedAt) + "）。";
  }
}

let failStreak = 0;

async function refresh(manual) {
  if (polling || !token) return;
  polling = true;
  const seq = ++loadSeq;
  if (manual) setStatus("connecting", "正在连接");
  try {
    const { status, data } = await api("/api/state", { tries: 2, timeout: 7000 });
    if (seq !== loadSeq) return;
    failStreak = 0;
    render(data);
  } catch (e) {
    if (seq !== loadSeq || !token) return;
    failStreak++;
    if (failStreak >= 2) {
      setStatus("connecting", "无法连接");
      $("connWarn").hidden = false;
    }
  } finally {
    polling = false;
  }
}

function startPolling() {
  stopPolling();
  refresh(true);
  pollTimer = setInterval(refresh, 3000);
}

function resetPanicBtn() {
  const btn = $("panicBtn");
  btn.classList.remove("confirm");
  btn.querySelector(".danger-main").textContent = "紧急呼救";
  btn.querySelector(".danger-sub").textContent = "按下后，他的手机会立刻响铃叫醒他";
  $("panicHint").textContent = "如遇危险或夜间不适，请按上方红色按钮。";
  if (confirmTimer) clearTimeout(confirmTimer);
  confirmTimer = null;
}

async function sendAlarm(type) {
  const btns = [$("panicBtn"), $("alarmBtn")];
  btns.forEach((b) => (b.disabled = true));
  try {
    const { status, data } = await api("/api/panic", {
      method: "POST",
      body: JSON.stringify({ type }),
      tries: 3,
      timeout: 12000,
    });
    if (status === 200 && data && data.alarm) render(data);
    else $("connWarn").hidden = false;
  } catch (e) {
    if (token) $("connWarn").hidden = false;
  } finally {
    if (token) btns.forEach((b) => (b.disabled = false));
  }
}

$("panicBtn").addEventListener("click", () => {
  if ($("panicBtn").disabled) return;
  if (!$("panicBtn").classList.contains("confirm")) {
    $("panicBtn").classList.add("confirm");
    $("panicBtn").querySelector(".danger-main").textContent = "再按一次确认呼救";
    $("panicBtn").querySelector(".danger-sub").textContent = "确认后立即发送，直到他起床停止";
    $("panicHint").textContent = "5 秒内不确认将自动取消。";
    confirmTimer = setTimeout(resetPanicBtn, 5000);
    return;
  }
  resetPanicBtn();
  sendAlarm("panic");
});

$("alarmBtn").addEventListener("click", () => sendAlarm("alarm"));
$("retryBtn").addEventListener("click", () => refresh(true));

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("loginBtn");
  const errEl = $("loginErr");
  const pw = $("password").value.trim();
  errEl.hidden = true;
  if (!pw) return;
  btn.disabled = true;
  btn.textContent = "登录中…";
  try {
    const { status, data } = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ password: pw }),
      tries: 2,
      timeout: 15000,
    });
    if (status === 200 && data.token) {
      token = data.token;
      localStorage.setItem(TOKEN_KEY, token);
      $("password").value = "";
      show("main");
      render(data.state);
      startPolling();
    } else if (status === 401) {
      errEl.textContent = "密码错误，请再试一次";
      errEl.hidden = false;
    } else {
      errEl.textContent = "服务器暂时不可用，请稍后再试";
      errEl.hidden = false;
    }
  } catch (err) {
    errEl.textContent = "无法连接服务器，请检查网络或 VPN 后重试";
    errEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "登录";
  }
});

$("logoutBtn").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST", tries: 1, timeout: 5000 }); } catch (e) {}
  logoutLocal();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && token) refresh();
});

(async function init() {
  if (!token) return show("login");
  show("main");
  startPolling();
})();
