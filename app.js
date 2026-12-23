const API = "https://night-call.nag1batorpom.workers.dev";
const TOKEN_KEY = "nightbell_token";
const TZ_MS = 8 * 3600 * 1000;
const TIMEOUT_MS = 15000;

const TYPE_META = {
  panic: { ic: "🚨", name: "紧急呼救" },
  alarm: { ic: "⏰", name: "闹钟" },
  call: { ic: "📞", name: "电话" },
  rooster: { ic: "🐓", name: "公鸡叫醒" },
  tickle: { ic: "🪶", name: "挠痒痒" },
  poke: { ic: "👉", name: "戳一戳" },
  sleep: { ic: "😴", name: "催眠曲" },
  bedtime: { ic: "🌅", name: "早间守护" },
  react: { ic: "💬", name: "信号" },
  cancel: { ic: "✖", name: "取消" },
  snooze: { ic: "⏳", name: "延后" },
  checkin: { ic: "✓", name: "打卡" },
};

const $ = (id) => document.getElementById(id);
let token = localStorage.getItem(TOKEN_KEY) || "";
let pollTimer = null;
let confirmTimer = null;
let polling = false;
let loadSeq = 0;
let failStreak = 0;
let lastState = null;
let clockOffset = 0;
let tickTimer = null;
let toastTimer = null;
let syncing = false;

const pad = (n) => String(n).padStart(2, "0");

function fmtClock(ms) {
  if (!ms) return "—";
  const d = new Date(ms + TZ_MS);
  return pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}
function fmtFull(ms) {
  if (!ms) return "—";
  const d = new Date(ms + TZ_MS);
  const now = new Date(Date.now() + TZ_MS);
  const t = pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds());
  const same = d.getUTCFullYear() === now.getUTCFullYear() && d.getUTCMonth() === now.getUTCMonth() && d.getUTCDate() === now.getUTCDate();
  if (same) return "今天 " + t;
  return (d.getUTCMonth() + 1) + "月" + d.getUTCDate() + "日 " + t;
}
function fmtDur(ms) {
  if (ms == null) return "—";
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + " 秒";
  const m = Math.floor(s / 60);
  return m + " 分 " + (s % 60) + " 秒";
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
  toastTimer = setTimeout(() => (el.hidden = true), 1800);
}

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
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
}

function logoutLocal() {
  token = "";
  localStorage.removeItem(TOKEN_KEY);
  stopPolling();
  resetPanicBtn();
  lastState = null;
  show("login");
}

function setStatus(kind, text) {
  $("statusPill").className = "pill " + kind;
  $("statusText").textContent = text;
}

function dogSvg(mode) {
  const zzz = mode === "sleep" ? '<text class="zzz" x="128" y="36">Z</text><text class="zzz" x="146" y="22" style="animation-delay:.8s">z</text>' : "";
  return `<div class="dog-wrap ${mode}">
    ${mode === "dance" || mode === "celebrate" ? '<span class="note">♪</span><span class="note n2">♫</span>' : ""}
    <svg class="dog" viewBox="0 0 180 150" aria-hidden="true">
      <ellipse cx="90" cy="136" rx="52" ry="7" fill="rgba(0,0,0,.35)"/>
      <g class="dog-tail"><path d="M50 80 Q26 62 33 40" stroke="#c98a4b" stroke-width="11" fill="none" stroke-linecap="round"/></g>
      <rect class="leg leg-l" x="62" y="106" width="13" height="34" rx="6.5" fill="#c98a4b"/>
      <rect class="leg leg-r" x="103" y="106" width="13" height="34" rx="6.5" fill="#c98a4b"/>
      <ellipse cx="90" cy="88" rx="46" ry="29" fill="#d99a5c"/>
      <ellipse cx="94" cy="100" rx="28" ry="13" fill="#f0c896"/>
      <circle cx="133" cy="60" r="27" fill="#d99a5c"/>
      <ellipse cx="152" cy="70" rx="15" ry="12" fill="#f3d7b5"/>
      <circle cx="162" cy="65" r="4.5" fill="#3b2a1f"/>
      <ellipse cx="120" cy="38" rx="9" ry="17" fill="#b97b42" transform="rotate(-18 120 38)"/>
      <circle class="dog-eye" cx="140" cy="54" r="4.2" fill="#2a1d14"/>
      <circle cx="141.5" cy="52.5" r="1.3" fill="#fff"/>
      ${mode === "sleep" ? '<path d="M134 55 q6 4 12 0" stroke="#2a1d14" stroke-width="2.4" fill="none" stroke-linecap="round"/>' : ""}
      ${zzz}
    </svg>
  </div>`;
}

function sceneFor(state) {
  const a = state.alarm;
  if (!a) {
    if (state.connected) {
      return {
        cls: "idle",
        art: dogSvg("sleep"),
        title: "他在线，正在等你 😴",
        text: "他还没睡醒也没关系，按红色按钮就会立刻叫醒他。",
        timer: "",
        actions: false,
      };
    }
    return {
      cls: "idle",
      art: dogSvg("sleep"),
      title: "他的手机不在线 😴",
      text: "呼叫会先保存起来，等他的手机重新连接后马上送达。",
      timer: "",
      actions: false,
    };
  }
  if (!a.acked) {
    const meta = TYPE_META[a.type] || TYPE_META.panic;
    const dogTypes = new Set(["panic", "call", "alarm", "rooster"]);
    const art = dogTypes.has(a.type)
      ? dogSvg("dance")
      : `<div class="scene-emoji">${meta.ic}</div>`;
    const titles = {
      panic: "紧急呼救已送达！",
      call: "正在呼叫他的手机…",
      alarm: "闹钟正在响！",
      rooster: "公鸡正在打鸣！",
      tickle: "挠痒痒中…",
      poke: "正在戳他…",
      sleep: "播放催眠曲…",
      bedtime: "早间守护已触发！",
    };
    const texts = {
      panic: "他的手机会一直响铃，直到他醒来按停。",
      call: "等他把「电话」接起来。",
      alarm: "他必须起来才能关掉闹钟。",
      rooster: "喔喔喔——他快醒了。",
      tickle: "嘻嘻，他睡不安稳了。",
      poke: "一下、两下、三下…",
      sleep: "轻轻的，他会睡得更香。",
      bedtime: "起床时间到了，还没有打卡。",
    };
    return {
      cls: "waiting",
      art,
      title: titles[a.type] || titles.panic,
      text: texts[a.type] || texts.panic,
      timer: "等待回应 " + fmtElapsed(clockOffset + Date.now() - a.at),
      actions: true,
      waiting: true,
    };
  }
  const meta = TYPE_META[a.type] || TYPE_META.panic;
  let who = "他醒来并按下了停止";
  if (a.ackedBy === "her") who = "你取消了这次呼叫";
  else if (a.ackedBy === "snooze") who = "你选择了再等一会儿";
  else if (a.ackedBy === "schedule") who = "自动结束";
  return {
    cls: "done",
    art: dogSvg("celebrate"),
    title: "他醒了！🎉",
    text: meta.name + "已结束：" + who + "。",
    timer: "响应时间 " + fmtDur(a.ackedAt - a.at),
    actions: false,
  };
}

function render(state) {
  lastState = state;
  clockOffset = (state.now || Date.now()) - Date.now();
  $("connWarn").hidden = true;
  if (state.connected) setStatus("on", "已连接");
  else setStatus("off", "未连接");
  $("lastSeen").textContent = state.lastSeen ? "最后在线：" + fmtFull(state.lastSeen) : "最后在线：暂无记录";

  renderScene(state);
  renderReactions(state);
  renderSchedules(state);
  renderBedtime(state);
  renderStats(state);
  renderHistory(state);
  markSent(state);
}

let urgentApplied = false;
function renderScene(state) {
  const s = sceneFor(state);
  const card = $("activeCard");
  card.hidden = false;
  card.className = "panel scene " + s.cls;
  $("sceneArt").innerHTML = s.art;
  $("sceneTitle").textContent = s.title;
  $("sceneText").textContent = s.text;
  $("sceneTimer").textContent = s.timer;
  $("sceneActions").hidden = !s.actions;
  urgentApplied = false;
}

function tick() {
  if (!lastState || !lastState.alarm || lastState.alarm.acked) return;
  const a = lastState.alarm;
  const elapsed = Math.max(0, clockOffset + Date.now() - a.at);
  const card = $("activeCard");
  if (!card.classList.contains("waiting")) return;
  let text = "等待回应 " + fmtElapsed(elapsed);
  if (elapsed > 120000) text = "他睡得太沉了… " + fmtElapsed(elapsed);
  else if (elapsed > 30000) text = "他还没起来… " + fmtElapsed(elapsed);
  $("sceneTimer").textContent = text;
  if (elapsed > 15000 && !urgentApplied) {
    card.classList.add("urgent");
    urgentApplied = true;
  }
}

function renderReactions(state) {
  const list = $("reactionList");
  const items = (state.reactions || []).slice(-8).reverse();
  list.innerHTML = items
    .map((r) => `<span class="reaction-pill">${r.emoji ? `<b style="font-size:15px">${escapeHtml(r.emoji)}</b>` : ""}${r.text ? escapeHtml(r.text) : ""}<span style="opacity:.6">${fmtClock(r.at)}</span></span>`)
    .join("");
}

const DAYS_SHORT = ["日", "一", "二", "三", "四", "五", "六"];
function schedSub(s) {
  const meta = TYPE_META[s.type] || TYPE_META.alarm;
  let when;
  if (s.date) when = s.date;
  else if (!s.days || s.days.length === 0) when = "未选星期";
  else if (s.days.length === 7) when = "每天";
  else when = "周" + s.days.slice().sort((a, b) => a - b).map((d) => DAYS_SHORT[d]).join("、");
  return meta.ic + " " + meta.name + " · " + when + (s.label ? " · " + s.label : "");
}

function renderSchedules(state) {
  const list = $("schedList");
  const items = (state.schedules || []).slice().sort((a, b) => String(a.time).localeCompare(String(b.time)));
  list.innerHTML = items
    .map((s) => `<div class="item ${s.enabled ? "" : "off"}" data-id="${s.id}">
      <span class="ic">${(TYPE_META[s.type] || TYPE_META.alarm).ic}</span>
      <div class="body"><div class="main">${escapeHtml(s.time)}${s.label ? " · " + escapeHtml(s.label) : ""}</div><div class="sub">${escapeHtml(schedSub(s))}</div></div>
      <div class="side">
        <input type="checkbox" class="switch sched-toggle" ${s.enabled ? "checked" : ""} aria-label="启用">
        <button class="del sched-del" type="button">删除</button>
      </div>
    </div>`)
    .join("");
}

function renderBedtime(state) {
  const b = state.bedtime || {};
  if (document.activeElement !== $("bedSleep")) $("bedSleep").value = b.sleepTime || "23:00";
  if (document.activeElement !== $("bedWake")) $("bedWake").value = b.wakeTime || "07:00";
  $("bedEnabled").checked = !!b.enabled;
  const checked = b.checkedDate && b.checkedDate === state.localDate;
  $("bedStatus").textContent = checked
    ? "今天已打卡「我很好」 ✓"
    : b.enabled
    ? "已开启 · 起床时间 " + (b.wakeTime || "07:00") + " 前记得打卡"
    : "未开启";
}

function renderStats(state) {
  const st = state.stats || {};
  $("stTotal").textContent = st.total != null ? st.total : 0;
  $("stPanic").textContent = st.panics != null ? st.panics : 0;
  $("stAvg").textContent = st.avgAckMs != null ? fmtDur(st.avgAckMs) : "—";
  $("stBest").textContent = st.bestAckMs != null ? fmtDur(st.bestAckMs) : "—";
  $("stToday").textContent = st.today != null ? st.today : 0;
}

function eventLine(e) {
  const meta = TYPE_META[e.type] || { ic: "•", name: e.type };
  const m = e.meta || {};
  let title = meta.ic + " " + meta.name;
  let sub = fmtFull(e.ts);
  if (e.type === "react") {
    title = (m.emoji || "💬") + " " + (m.text || "发了一个信号");
  } else if (e.type === "cancel") {
    title = "✖ 取消呼叫";
    sub += " · " + (m.by === "her" ? "她取消了" : m.by === "snooze" ? "延后 " + (m.minutes || 5) + " 分钟" : "设备");
  } else if (e.type === "snooze") {
    title = "⏳ 延后 " + (m.minutes || 5) + " 分钟";
  } else if (e.type === "checkin") {
    title = "✓ 打卡「我很好」";
  } else {
    if (m.label) title += " · " + m.label;
    sub += " · " + (m.by === "schedule" ? "定时" : m.by === "snooze" ? "延后" : m.by === "bedtime" ? "睡前守护" : "手动");
    if (e.ackMs != null) sub += " · 响应 " + fmtDur(e.ackMs);
    else if (lastState && lastState.alarm && lastState.alarm.id && e.type === lastState.alarm.type && !lastState.alarm.acked && lastState.events && lastState.events[0] && lastState.events[0].id === e.id) sub += " · 等待中";
  }
  return { ic: meta.ic, title, sub };
}

function renderHistory(state) {
  const list = $("historyList");
  const items = (state.events || []).filter((e) => e.type !== "snooze").slice(0, 20);
  list.innerHTML = items
    .map((e) => {
      const { ic, title, sub } = eventLine(e);
      return `<div class="item"><span class="ic">${ic}</span><div class="body"><div class="main">${escapeHtml(title)}</div><div class="sub">${escapeHtml(sub)}</div></div></div>`;
    })
    .join("");
}

function markSent(state) {
  const active = state.alarm && !state.alarm.acked ? state.alarm.type : "";
  document.querySelectorAll(".action").forEach((b) => {
    b.classList.toggle("sent", b.dataset.type === active);
  });
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
  tickTimer = setInterval(tick, 250);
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

function resetPanicBtn() {
  const btn = $("panicBtn");
  if (!btn) return;
  btn.classList.remove("confirm");
  btn.querySelector(".danger-main").textContent = "紧急呼救";
  btn.querySelector(".danger-sub").textContent = "按下后，他的手机会立刻响铃叫醒他";
  $("panicHint").textContent = "如遇危险或夜间不适，请按上方红色按钮。";
  if (confirmTimer) clearTimeout(confirmTimer);
  confirmTimer = null;
}

async function trigger(type) {
  const data = await mutate("/api/trigger", { type });
  if (data) {
    const meta = TYPE_META[type] || TYPE_META.panic;
    if (data.alarm && !data.alarm.acked && data.alarm.type === type) toast(meta.ic + " 已发送「" + meta.name + "」");
    else if (data.alarm && !data.alarm.acked) toast("已有呼叫进行中：「" + (TYPE_META[data.alarm.type] || {}).name + "」");
    else toast("已发送");
  }
}

function floatEmoji(ch) {
  const layer = $("floatLayer");
  const el = document.createElement("span");
  el.className = "float-emoji";
  el.textContent = ch;
  el.style.left = 15 + Math.random() * 65 + "%";
  el.style.animationDelay = Math.random() * 0.15 + "s";
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2200);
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
  trigger("panic");
});

document.querySelectorAll(".action").forEach((btn) => {
  btn.addEventListener("click", () => trigger(btn.dataset.type));
});

$("snoozeBtn").addEventListener("click", async () => {
  const data = await mutate("/api/snooze", { minutes: 5 });
  if (data) toast("⏳ 5 分钟后再叫他");
});
$("cancelBtn").addEventListener("click", async () => {
  const data = await mutate("/api/cancel", { note: "她取消了" });
  if (data) toast("已取消这次呼叫");
});

document.querySelectorAll(".emoji-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const emoji = btn.dataset.emoji;
    floatEmoji(emoji);
    await mutate("/api/react", { emoji });
  });
});
document.querySelectorAll(".chip").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const text = btn.dataset.text;
    floatEmoji("💌");
    await mutate("/api/react", { text });
    toast("已发送：" + text);
  });
});

$("schedForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const time = $("schedTime").value;
  if (!/^\d{2}:\d{2}$/.test(time)) return;
  const days = [...document.querySelectorAll("#daysRow input:checked")].map((i) => Number(i.value));
  const data = await mutate("/api/schedules", {
    action: "add",
    schedule: { time, type: $("schedType").value, days, label: $("schedLabel").value.trim() },
  });
  if (data) {
    $("schedLabel").value = "";
    toast("已添加定时 " + time);
  }
});

$("schedList").addEventListener("click", async (e) => {
  const item = e.target.closest(".item");
  if (!item) return;
  const id = Number(item.dataset.id);
  if (e.target.classList.contains("sched-del")) {
    const data = await mutate("/api/schedules", { action: "del", id });
    if (data) toast("已删除");
  }
});
$("schedList").addEventListener("change", async (e) => {
  if (!e.target.classList.contains("sched-toggle")) return;
  const item = e.target.closest(".item");
  if (!item) return;
  const data = await mutate("/api/schedules", { action: "toggle", id: Number(item.dataset.id) });
  if (data) toast(e.target.checked ? "已开启" : "已关闭");
});

$("bedSave").addEventListener("click", async () => {
  const data = await mutate("/api/bedtime", {
    enabled: $("bedEnabled").checked,
    sleepTime: $("bedSleep").value,
    wakeTime: $("bedWake").value,
  });
  if (data) toast("已保存睡前守护设置");
});
$("bedEnabled").addEventListener("change", async () => {
  const data = await mutate("/api/bedtime", {
    enabled: $("bedEnabled").checked,
    sleepTime: $("bedSleep").value,
    wakeTime: $("bedWake").value,
  });
  if (data) toast($("bedEnabled").checked ? "睡前守护已开启" : "睡前守护已关闭");
});
$("bedCheckin").addEventListener("click", async () => {
  const data = await mutate("/api/bedtime", { checkin: true });
  if (data) toast("✓ 已打卡：我很好");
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
