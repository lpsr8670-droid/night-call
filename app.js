const API = "https://night-call.nag1batorpom.workers.dev";
const TOKEN_KEY = "nightbell_token";
const BG_KEY = "nightbell_bg";
const TZ_MS = 8 * 3600 * 1000;
const TIMEOUT_MS = 15000;

const THEMES = [
  { id: "1", name: "星夜", url: "bg/1.jpg" },
  { id: "2", name: "秋千", url: "bg/2.jpg" },
  { id: "3", name: "彗星", url: "bg/3.jpg" },
  { id: "4", name: "黑白", url: "bg/4.jpg" },
];

const TYPE_NAME = { panic: "紧急呼救", call: "电话", alarm: "闹钟", rooster: "公鸡", tickle: "挠痒痒", poke: "戳一戳", sleep: "催眠曲", bedtime: "早间守护" };

const $ = (id) => document.getElementById(id);
let token = localStorage.getItem(TOKEN_KEY) || "";
let pollTimer = null;
let tickTimer = null;
let confirmTimer = null;
let toastTimer = null;
let polling = false;
let syncing = false;
let loadSeq = 0;
let failStreak = 0;
let lastState = null;
let clockOffset = 0;

const pad = (n) => String(n).padStart(2, "0");

function fmtFull(ms) {
  if (!ms) return "—";
  const d = new Date(ms + TZ_MS);
  const now = new Date(Date.now() + TZ_MS);
  const t = pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
  const same = d.getUTCFullYear() === now.getUTCFullYear() && d.getUTCMonth() === now.getUTCMonth() && d.getUTCDate() === now.getUTCDate();
  return same ? "今天 " + t : (d.getUTCMonth() + 1) + "月" + d.getUTCDate() + "日 " + t;
}
function fmtDur(ms) {
  if (ms == null) return "—";
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? s + " 秒" : Math.floor(s / 60) + " 分 " + (s % 60) + " 秒";
}
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ":" + pad(s % 60);
}

function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 1700);
}

function applyBg(id) {
  const theme = THEMES.find((t) => t.id === id) || THEMES[0];
  $("bg").style.backgroundImage = `url("${theme.url}")`;
  localStorage.setItem(BG_KEY, theme.id);
  document.querySelectorAll(".theme").forEach((b) => b.classList.toggle("active", b.dataset.id === theme.id));
}

function initThemes() {
  $("themeRow").innerHTML = THEMES.map(
    (t) => `<button class="theme" type="button" data-id="${t.id}" title="${t.name}" style="background-image:url('${t.url}')"></button>`
  ).join("");
  $("themeRow").addEventListener("click", (e) => {
    const b = e.target.closest(".theme");
    if (b) applyBg(b.dataset.id);
  });
  applyBg(localStorage.getItem(BG_KEY) || THEMES[0].id);
}

async function request(path, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || TIMEOUT_MS);
  try {
    const headers = {};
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

function stopTimers() {
  clearInterval(pollTimer);
  clearInterval(tickTimer);
  pollTimer = tickTimer = null;
}

function logoutLocal() {
  token = "";
  localStorage.removeItem(TOKEN_KEY);
  stopTimers();
  resetPanic();
  lastState = null;
  show("login");
}

function setStatus(kind, text) {
  $("statusPill").className = "pill " + kind;
  $("statusText").textContent = text;
}

function renderActive(state) {
  const card = $("activeCard");
  const a = state.alarm;
  if (!a) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const name = TYPE_NAME[a.type] || "呼叫";
  if (!a.acked) {
    card.className = "card active live";
    $("activeTitle").textContent = name + "已送达";
    $("activeText").textContent = state.connected
      ? "他的手机正在响，等他起来按停。"
      : "他的手机不在线，重新连接后会立刻送达。";
    $("activeTimer").textContent = fmtElapsed(clockOffset + Date.now() - a.at);
    $("activeActions").hidden = false;
    $("snoozeBtn").hidden = a.type === "panic";
  } else {
    card.className = "card active";
    $("activeTitle").textContent = "他醒了";
    const who = a.ackedBy === "her" ? "你取消了这次呼叫" : a.ackedBy === "snooze" ? "你选择了再等一会儿" : "他起来按了停止";
    $("activeText").textContent = name + " · " + who;
    $("activeTimer").textContent = "用时 " + fmtDur(a.ackedAt - a.at);
    $("activeActions").hidden = true;
  }
}

function render(state) {
  lastState = state;
  clockOffset = (state.now || Date.now()) - Date.now();
  $("connWarn").hidden = true;
  if (state.connected) setStatus("on", "已连接");
  else setStatus("off", "未连接");
  $("lastSeen").textContent = state.lastSeen ? "最后在线：" + fmtFull(state.lastSeen) : "最后在线：暂无记录";
  renderActive(state);
}

async function refresh(manual) {
  if (polling || !token) return;
  polling = true;
  const seq = ++loadSeq;
  if (manual) setStatus("connecting", "正在连接");
  try {
    const { status, data } = await api("/api/state", { tries: 2, timeout: 7000 });
    if (seq !== loadSeq) return;
    failStreak = 0;
    if (status === 200) render(data);
  } catch (e) {
    if (seq !== loadSeq || !token) return;
    if (++failStreak >= 2) {
      setStatus("connecting", "无法连接");
      $("connWarn").hidden = false;
    }
  } finally {
    polling = false;
  }
}

function startPolling() {
  stopTimers();
  refresh(true);
  pollTimer = setInterval(refresh, 3000);
  tickTimer = setInterval(() => {
    if (lastState) renderActive(lastState);
  }, 250);
}

async function mutate(path, body) {
  if (syncing) return null;
  syncing = true;
  try {
    const { status, data } = await api(path, { method: "POST", body: JSON.stringify(body || {}), tries: 2, timeout: 12000 });
    if (status === 200 && data && !data.error) {
      render(data);
      return data;
    }
    if (status === 401) return null;
    toast("操作失败，请重试");
    return null;
  } catch (e) {
    if (token) toast("网络异常，请检查 VPN 后重试");
    return null;
  } finally {
    syncing = false;
  }
}

function resetPanic() {
  const btn = $("panicBtn");
  if (!btn) return;
  btn.classList.remove("confirm");
  btn.querySelector(".panic-main").textContent = "紧急呼救";
  btn.querySelector(".panic-sub").textContent = "按下后他的手机会立刻响铃";
  clearTimeout(confirmTimer);
  confirmTimer = null;
}

async function trigger(type) {
  const data = await mutate("/api/trigger", { type });
  if (!data) return;
  if (data.alarm && !data.alarm.acked && data.alarm.type === type) toast("已发送「" + (TYPE_NAME[type] || type) + "」");
  else if (data.alarm && !data.alarm.acked) toast("已有呼叫进行中：" + (TYPE_NAME[data.alarm.type] || "呼叫"));
}

$("panicBtn").addEventListener("click", () => {
  const btn = $("panicBtn");
  if (!btn.classList.contains("confirm")) {
    btn.classList.add("confirm");
    btn.querySelector(".panic-main").textContent = "再按一次确认";
    btn.querySelector(".panic-sub").textContent = "5 秒内不确认将自动取消";
    confirmTimer = setTimeout(resetPanic, 5000);
    return;
  }
  resetPanic();
  trigger("panic");
});

document.querySelectorAll(".tile").forEach((btn) => btn.addEventListener("click", () => trigger(btn.dataset.type)));

$("snoozeBtn").addEventListener("click", async () => {
  if (await mutate("/api/snooze", { minutes: 5 })) toast("5 分钟后再叫他");
});
$("cancelBtn").addEventListener("click", async () => {
  if (await mutate("/api/cancel", { note: "她取消了" })) toast("已取消这次呼叫");
});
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
      if (data.state) render(data.state);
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
    btn.textContent = "进入";
  }
});

$("logoutBtn").addEventListener("click", async () => {
  try { await api("/api/logout", { method: "POST", tries: 1, timeout: 5000 }); } catch (e) {}
  logoutLocal();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && token) refresh();
});

initThemes();
(async function init() {
  if (!token) return show("login");
  show("main");
  startPolling();
})();
