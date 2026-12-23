const API = "https://night-call.nag1batorpom.workers.dev";
const TOKEN_KEY = "nightbell_token";

const $ = (id) => document.getElementById(id);
let token = localStorage.getItem(TOKEN_KEY) || "";
let pollTimer = null;
let confirmTimer = null;
let polling = false;

async function api(path, opts = {}) {
  const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
  if (token) headers.Authorization = "Bearer " + token;
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(API + path, { ...opts, headers });
      const data = await r.json().catch(() => ({}));
      if (r.status === 401 && path !== "/api/login") {
        logoutLocal();
        throw new Error("unauthorized");
      }
      return { status: r.status, data };
    } catch (e) {
      lastErr = e;
      if (e.message === "unauthorized") throw e;
      await new Promise((res) => setTimeout(res, 1200));
    }
  }
  throw lastErr;
}

function show(view) {
  $("loginView").hidden = view !== "login";
  $("mainView").hidden = view !== "main";
}

function logoutLocal() {
  token = "";
  localStorage.removeItem(TOKEN_KEY);
  stopPolling();
  show("login");
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function pad(n) { return String(n).padStart(2, "0"); }
function fmtTime(ms) {
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const t = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  if (sameDay) return "今天 " + t;
  return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + t;
}

function render(state) {
  const pill = $("statusPill");
  pill.className = "pill " + (state.connected ? "on" : "off");
  $("statusText").textContent = state.connected ? "已连接" : "未连接";
  $("lastSeen").textContent = state.lastSeen ? "最后在线：" + fmtTime(state.lastSeen) : "最后在线：暂无记录";

  const card = $("activeCard");
  const a = state.alarm;
  if (!a) {
    card.hidden = true;
  } else if (!a.acked) {
    card.hidden = false;
    card.className = "card active";
    const kind = a.type === "panic" ? "紧急呼救" : "闹钟";
    $("activeText").textContent = state.connected
      ? "已发送" + kind + "（" + fmtTime(a.at) + "），他的手机正在响铃…"
      : "已发送" + kind + "（" + fmtTime(a.at) + "），但手机未连接，等待重新连接后送达。";
  } else {
    card.hidden = false;
    card.className = "card active done";
    const kind = a.type === "panic" ? "呼救" : "闹钟";
    $("activeText").textContent = "他的手机已响应" + kind + "，闹钟已停止（" + fmtTime(a.ackedAt) + "）。";
  }
}

async function refresh() {
  if (polling || !token) return;
  polling = true;
  try {
    const { status, data } = await api("/api/state");
    if (status === 200) render(data);
  } catch (e) {
    if (e.message !== "unauthorized") {
      $("statusText").textContent = "网络异常";
      $("statusPill").className = "pill off";
    }
  } finally {
    polling = false;
  }
}

function startPolling() {
  stopPolling();
  refresh();
  pollTimer = setInterval(refresh, 3000);
}

async function sendAlarm(type) {
  const btns = [$("panicBtn"), $("alarmBtn")];
  btns.forEach((b) => (b.disabled = true));
  try {
    const { data } = await api("/api/panic", { method: "POST", body: JSON.stringify({ type }) });
    if (data && data.alarm) render(data);
  } catch (e) {
  } finally {
    btns.forEach((b) => (b.disabled = false));
  }
}

function resetPanicBtn() {
  const btn = $("panicBtn");
  btn.classList.remove("confirm");
  btn.textContent = "紧急呼救";
  $("panicHint").textContent = "按下后，他的手机会立刻响铃叫醒他。";
  if (confirmTimer) clearTimeout(confirmTimer);
  confirmTimer = null;
}

$("panicBtn").addEventListener("click", () => {
  const btn = $("panicBtn");
  if (!btn.classList.contains("confirm")) {
    btn.classList.add("confirm");
    btn.textContent = "再按一次，立即呼救";
    $("panicHint").textContent = "确认后无法撤回，直到他起床停止闹钟。";
    confirmTimer = setTimeout(resetPanicBtn, 5000);
    return;
  }
  resetPanicBtn();
  sendAlarm("panic");
});

$("alarmBtn").addEventListener("click", () => sendAlarm("alarm"));

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = $("password").value;
  const btn = e.target.querySelector("button");
  $("loginErr").hidden = true;
  btn.disabled = true;
  try {
    const { status, data } = await api("/api/login", { method: "POST", body: JSON.stringify({ password: pw }) });
    if (status === 200 && data.token) {
      token = data.token;
      localStorage.setItem(TOKEN_KEY, token);
      $("password").value = "";
      show("main");
      render(data.state);
      startPolling();
    } else {
      $("loginErr").hidden = false;
    }
  } catch (err) {
    $("loginErr").hidden = false;
    $("loginErr").textContent = "网络异常，请稍后再试";
  } finally {
    btn.disabled = false;
  }
});

$("logoutBtn").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST" }); } catch (e) {}
  logoutLocal();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && token) refresh();
});

(async function init() {
  if (!token) return show("login");
  show("main");
  try {
    const { status, data } = await api("/api/state");
    if (status === 200) {
      render(data);
      startPolling();
    } else logoutLocal();
  } catch (e) {
    if (e.message === "unauthorized") return;
    render({ connected: false, lastSeen: 0, alarm: null });
    startPolling();
  }
})();
