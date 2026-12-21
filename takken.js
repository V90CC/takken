// =========================================================================
// takken.js — 宅建 一問一答（過去問の全選択肢を〇×で解く）
// v1.0.2 (2026-12-13)
// -------------------------------------------------------------------------
// Study Hub の core.js v1.5.0 から次の部分を引き継いで単体用に直したもの：
//   ・記録の保存（localStorage の読み書き、読み込み・リセット直前の自動控え）
//   ・記録の書き出し／読み込み（JSON。別アプリのファイルは断る）
//   ・効果音（Web Audio API。音声ファイルは使わない）
//   ・トースト表示・文字の安全な埋め込み（escapeHTML）
// 問題データは data/R08.js などが window.TAKKEN_DATA に年度ごとに積む。
// 外部への通信はしない（同じ場所のファイルだけを読む）。
// =========================================================================
(function () {
  "use strict";
  const VERSION = "1.4.2";
  const APP_ID = "takken-ichimon";
  const SCHEMA = 1;
  const KEY = (k) => `${APP_ID}:v1:${k}`;
  const CAT_COLORS = { "権利関係": "#38bdf8", "宅建業法": "#f59e0b", "法令上の制限": "#a3e635", "税・その他": "#f472b6" };

  // ---------------------------------------------------------------------
  // データ
  // ---------------------------------------------------------------------
  const YEARS = (window.TAKKEN_DATA || []).slice().sort((a, b) => a.year < b.year ? 1 : -1);
  const ITEMS = [];
  const ITEM_BY_ID = {};
  const Q_BY_KEY = {};
  YEARS.forEach(y => {
    y.questions.forEach(q => { Q_BY_KEY[`${y.year}-${q.no}`] = q; });
    y.items.forEach(it => {
      const item = Object.assign({ year: y.year, yearLabel: y.label }, it);
      ITEMS.push(item);
      ITEM_BY_ID[item.id] = item;
    });
  });
  const CATS = ["権利関係", "宅建業法", "法令上の制限", "税・その他"];

  // ---------------------------------------------------------------------
  // 保存（core.js の readJSON / writeJSON / backup と同じ考え方）
  // ---------------------------------------------------------------------
  function readJSON(key) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; }
    catch (e) { return null; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { toast("保存できませんでした（端末の空き容量を確認してください）", true); return false; }
  }
  const DEFAULT_SETTINGS = { sound: true, stat: false, autoExp: false, preOrig: true, count: "all", scope: "ALL", year: "ALL" };
  const S = {
    settings: Object.assign({}, DEFAULT_SETTINGS, readJSON(KEY("settings")) || {}),
    history: readJSON(KEY("history")) || {},   // { 項目ID: {n:回数, c:正解数, last:1|0, t:最後に解いた時刻} }
    log: readJSON(KEY("log")) || {},           // { "2026-12-13": [解いた数, 正解数] }
    session: null,
  };
  function sanitize() {
    if (![...CATS, "ALL"].includes(S.settings.scope)) S.settings.scope = "ALL";
    if (!["ALL", ...YEARS.map(y => y.year)].includes(S.settings.year)) S.settings.year = "ALL";
    if (!["all", 10, 20, 50].includes(S.settings.count)) S.settings.count = "all";
    if (!S.history || typeof S.history !== "object") S.history = {};
    if (!S.log || typeof S.log !== "object") S.log = {};
  }
  sanitize();
  function saveSettings() { writeJSON(KEY("settings"), S.settings); }
  function saveHistory() { writeJSON(KEY("history"), S.history); writeJSON(KEY("log"), S.log); }
  function backup(reason) {
    writeJSON(KEY("backup"), { reason, savedAt: new Date().toISOString(), settings: S.settings, history: S.history, log: S.log });
  }
  function today() {
    const d = new Date(Date.now() - 3 * 3600 * 1000); // Study Hub と同じく朝3時で日を区切る
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // ---------------------------------------------------------------------
  // 効果音（core.js の playTone をそのまま縮めたもの）
  // ---------------------------------------------------------------------
  let audioCtx = null;
  function playTone(type) {
    if (!S.settings.sound) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const now = audioCtx.currentTime, osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.connect(gain); gain.connect(audioCtx.destination);
      if (type === "correct") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(523.25, now); osc.frequency.setValueAtTime(659.25, now + 0.08); osc.frequency.setValueAtTime(783.99, now + 0.16);
        gain.gain.setValueAtTime(0.18, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now); osc.stop(now + 0.36);
      } else if (type === "wrong") {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(180, now); osc.frequency.linearRampToValueAtTime(130, now + 0.25);
        gain.gain.setValueAtTime(0.14, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now); osc.stop(now + 0.3);
      } else if (type === "clear") {
        osc.type = "sine";
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => osc.frequency.setValueAtTime(f, now + i * 0.1));
        gain.gain.setValueAtTime(0.2, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
        osc.start(now); osc.stop(now + 0.66);
      }
    } catch (e) { /* 音が鳴らなくても続ける */ }
  }

  // ---------------------------------------------------------------------
  // 小さな道具
  // ---------------------------------------------------------------------
  function esc(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  let toastTimer = null;
  function toast(msg, isErr) {
    let el = document.getElementById("toast");
    if (!el) { el = document.createElement("div"); el.id = "toast"; document.body.appendChild(el); }
    el.className = "toast" + (isErr ? " err" : "");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function pctClass(p) { return p == null ? "" : p >= 85 ? "g" : p >= 60 ? "y" : "r"; }
  function itemOrder(a, b) {
    if (a.year !== b.year) return a.year < b.year ? 1 : -1;
    if (a.q !== b.q) return a.q - b.q;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  }
  const isWeak = (id) => S.history[id] && S.history[id].last === 0;
  const isNew = (id) => !S.history[id];

  // 年度の絞り込み（"ALL" はすべての年度）
  const inYear = (it) => S.settings.year === "ALL" || it.year === S.settings.year;
  const yearShort = (y) => y.label.replace(/（.*）/, "");
  function poolFor(scope, field) {
    return ITEMS.filter(it => (S.settings.stat || !it.stat) && inYear(it) &&
      (scope === "ALL" || it.cat === scope) && (!field || it.field === field));
  }
  function statsFor(list) {
    let tried = 0, good = 0, weak = 0;
    list.forEach(it => { const h = S.history[it.id]; if (h) { tried++; if (h.last === 1) good++; else weak++; } });
    return { total: list.length, tried, good, weak, pct: tried ? Math.round(good * 100 / tried) : null };
  }
  function fieldsOf(cat) {
    const seen = [];
    ITEMS.slice().sort(itemOrder).forEach(it => { if (it.cat === cat && !seen.includes(it.field) && (S.settings.stat || !it.stat) && inYear(it)) seen.push(it.field); });
    return seen;
  }

  const root = () => document.getElementById("app");

  // ---------------------------------------------------------------------
  // ホーム
  // ---------------------------------------------------------------------
  function renderHome() {
    S.session = null;
    if (S.pendingReload) { location.reload(); return; }
    const all = poolFor("ALL");
    const st = statsFor(all);
    const scope = S.settings.scope;
    const scoped = poolFor(scope);
    const sst = statsFor(scoped);
    const day = S.log[today()] || [0, 0];
    const yearText = YEARS.map(y => y.label.replace(/（.*）/, "")).join("・") || "データなし";
    root().innerHTML = `
    <header class="bar"><div class="in">
      <div class="logo">宅</div>
      <div class="title">宅建 一問一答<small>${esc(yearText)}・${all.length}問</small></div>
      <button class="iconbtn" data-act="settings" aria-label="設定">⚙</button>
    </div></header>
    <div class="wrap pop">
      <div class="card">
        <div class="row" style="justify-content:space-between;align-items:flex-end">
          <div><div class="sub">正答率（いちばん新しい答えで数えます${S.settings.year === "ALL" ? "" : "・" + esc(yearShort(YEARS.find(y => y.year === S.settings.year)))}）</div><div class="big">${st.pct == null ? "--" : st.pct}<span style="font-size:18px">%</span></div></div>
          <div class="sub" style="text-align:right">解いた ${st.tried} / ${st.total}<br>苦手 <b style="color:#fda4af">${st.weak}</b>　きょう ${day[0]}問</div>
        </div>
        <div class="bar-bg" style="margin-top:10px"><div class="bar-fg" style="width:${st.total ? st.tried * 100 / st.total : 0}%"></div></div>
      </div>

      ${YEARS.length > 1 ? `<div class="h2">年度</div>
      <div class="chips" id="year">
        ${["ALL", ...YEARS.map(y => y.year)].map(v => `<button class="chip ${S.settings.year === v ? "on" : ""}" data-act="year" data-v="${esc(v)}">${v === "ALL" ? "全年度" : esc(yearShort(YEARS.find(y => y.year === v)))}</button>`).join("")}
      </div>` : ""}
      <div class="h2">出題の範囲</div>
      <div class="chips" id="scope">
        ${["ALL", ...CATS].map(c => `<button class="chip ${scope === c ? "on" : ""}" data-act="scope" data-v="${esc(c)}">${c === "ALL" ? "すべて" : esc(c)}</button>`).join("")}
      </div>
      <div class="h2">1回の問題数</div>
      <div class="chips">
        ${["all", 10, 20, 50].map(n => `<button class="chip ${S.settings.count === n ? "on" : ""}" data-act="count" data-v="${n}">${n === "all" ? "全部" : n + "問"}</button>`).join("")}
      </div>

      <div class="grid2" style="margin-top:14px">
        <button class="btn primary" data-act="start" data-mode="order">📘 分野順</button>
        <button class="btn indigo" data-act="start" data-mode="random">🔀 ランダム</button>
        <button class="btn weak" data-act="start" data-mode="weak" ${sst.weak ? "" : "disabled"}>🔥 苦手だけ（${sst.weak}）</button>
        <button class="btn" data-act="start" data-mode="new" ${sst.total - sst.tried ? "" : "disabled"}>🆕 まだの問題（${sst.total - sst.tried}）</button>
      </div>

      <div class="h2">分野ごと（分野名を押すとその分野だけ解けます）</div>
      ${CATS.map(cat => {
        const cl = poolFor(cat), cs = statsFor(cl);
        if (!cl.length) return "";
        return `<div class="cat" data-cat="${esc(cat)}">
          <button class="head" data-act="toggleCat" data-v="${esc(cat)}">
            <span class="dot" style="background:${CAT_COLORS[cat]}"></span>
            <span class="name">${esc(cat)}</span>
            <span class="meta">${cs.tried}/${cs.total}　<span class="pct ${pctClass(cs.pct)}">${cs.pct == null ? "--" : cs.pct + "%"}</span></span>
          </button>
          <div class="fields">
            ${fieldsOf(cat).map(f => {
              const fl = poolFor(cat, f), fs = statsFor(fl);
              return `<button class="field" data-act="field" data-cat="${esc(cat)}" data-v="${esc(f)}">
                <span class="fn">${esc(f)}</span>
                <span class="fm">${fs.tried}/${fs.total}${fs.weak ? `・苦手${fs.weak}` : ""}</span>
                <span class="pct ${pctClass(fs.pct)}">${fs.pct == null ? "--" : fs.pct + "%"}</span>
              </button>`;
            }).join("")}
          </div>
        </div>`;
      }).join("")}
      <p class="note" style="margin-top:16px">〇×は現在の法令で判定しています。試験のあとの法改正で変わったところは、解説に注記しています。統計の問題は ⚙ で含めるまで出ません。</p>
    </div>`;
  }

  function openFieldSheet(cat, field) {
    const fl = poolFor(cat, field), fs = statsFor(fl);
    modal(`
      <div class="sub">${esc(cat)}</div>
      <div style="font-size:18px;font-weight:800;margin:2px 0 12px">${esc(field)}（${fl.length}問）</div>
      <div class="grid2">
        <button class="btn primary" data-act="startField" data-mode="order" data-cat="${esc(cat)}" data-v="${esc(field)}">📘 順番に</button>
        <button class="btn indigo" data-act="startField" data-mode="random" data-cat="${esc(cat)}" data-v="${esc(field)}">🔀 ランダム</button>
        <button class="btn weak" data-act="startField" data-mode="weak" data-cat="${esc(cat)}" data-v="${esc(field)}" ${fs.weak ? "" : "disabled"}>🔥 苦手だけ（${fs.weak}）</button>
        <button class="btn" data-act="closeModal">閉じる</button>
      </div>`);
  }

  // ---------------------------------------------------------------------
  // 出題
  // ---------------------------------------------------------------------
  const MODE_LABEL = { order: "分野順", random: "ランダム", weak: "苦手だけ", new: "まだの問題", retry: "間違えた問題" };
  function startSession(mode, scope, field, ids) {
    let list;
    if (ids) list = ids.map(id => ITEM_BY_ID[id]).filter(Boolean);
    else {
      list = poolFor(scope, field);
      if (mode === "weak") list = list.filter(it => isWeak(it.id));
      if (mode === "new") list = list.filter(it => isNew(it.id));
    }
    if (mode === "order") {
      // 分野順：大分類 → 分野（初めて出てくる順）→ 問番号 → 選択肢
      const fieldRank = {};
      ITEMS.slice().sort(itemOrder).forEach(it => { if (!(it.field in fieldRank)) fieldRank[it.field] = Object.keys(fieldRank).length; });
      list.sort((a, b) => (CATS.indexOf(a.cat) - CATS.indexOf(b.cat)) || (fieldRank[a.field] - fieldRank[b.field]) || itemOrder(a, b));
    } else {
      shuffle(list);
    }
    if (!ids && S.settings.count !== "all" && field == null) list = list.slice(0, S.settings.count);
    if (!list.length) { toast("出せる問題がありません"); return; }
    const yl = (!ids && S.settings.year !== "ALL") ? yearShort(YEARS.find(y => y.year === S.settings.year)) + "・" : "";
    const label = yl + (field || (scope && scope !== "ALL" ? scope : "すべて")) + "・" + MODE_LABEL[mode];
    S.session = { list: list.map(it => it.id), i: 0, results: [], label, answered: false };
    closeModal();
    renderCard();
  }

  // 答える前に見る元の問題（〇×・正解番号は出さない）
  function preOrigHTML(it) {
    const q = Q_BY_KEY[`${it.year}-${it.q}`];
    if (!q) return "";
    const opts = q.options.map(k => {
      const o = ITEM_BY_ID[`${it.year}-${String(it.q).padStart(2, "0")}-${k}`];
      return `<li class="${k === it.key ? "me" : ""}">${esc(k)}　${o ? esc(o.text) : ""}</li>`;
    }).join("");
    const choices = q.choices ? `<div style="margin-top:6px">選択肢：${q.choices.map((c, i) => `${i + 1}. ${esc(c)}`).join("　")}</div>` : "";
    return `<details class="orig preorig"><summary>📄 元の問題（${esc(it.yearLabel.replace(/（.*）/, ""))} 問${it.q}）</summary>
        <div style="margin-top:8px">${esc(q.stem)}</div><ol>${opts}</ol>${choices}</details>`;
  }

  function renderCard() {
    const s = S.session;
    const it = ITEM_BY_ID[s.list[s.i]];
    const h = S.history[it.id];
    root().innerHTML = `
    <header class="bar"><div class="in">
      <button class="iconbtn" data-act="quit" aria-label="もどる">←</button>
      <div class="title">${esc(s.label)}<small>${s.i + 1} / ${s.list.length}</small></div>
      <span class="tag">${esc(it.yearLabel.replace(/（.*）/, ""))} 問${it.q}-${esc(it.key)}</span>
    </div></header>
    <div class="wrap">
      <div class="progress"><i style="width:${(s.i) * 100 / s.list.length}%"></i></div>
      <div class="qcard pop" id="qcard">
        <div class="lead">${esc(it.lead)}</div>
        <div class="stmt">${esc(it.text)}</div>
        <div class="judge">▶ ${esc(it.judge)}${h ? `　<span class="sub">（前回 ${h.last ? "〇正解" : "×不正解"}・${h.c}/${h.n}）</span>` : ""}</div>
      </div>
      ${S.settings.preOrig ? preOrigHTML(it) : ""}
      <div class="answers">
        <button class="ans o" data-act="answer" data-v="1" aria-label="〇">〇</button>
        <button class="ans x" data-act="answer" data-v="0" aria-label="×">×</button>
      </div>
      <div id="after"></div>
    </div>`;
    s.answered = false;
    window.scrollTo(0, 0);
  }

  function answer(choice) {
    const s = S.session;
    if (!s || s.answered) return;
    s.answered = true;
    const it = ITEM_BY_ID[s.list[s.i]];
    const ok = (choice === 1) === it.correct;
    s.results.push({ id: it.id, ok });
    const h = S.history[it.id] || { n: 0, c: 0 };
    h.n++; if (ok) h.c++; h.last = ok ? 1 : 0; h.t = Date.now();
    S.history[it.id] = h;
    const d = today(); const day = S.log[d] || [0, 0]; day[0]++; if (ok) day[1]++; S.log[d] = day;
    saveHistory();
    playTone(ok ? "correct" : "wrong");
    document.querySelectorAll(".ans").forEach(b => {
      if (Number(b.dataset.v) === choice) b.classList.add("picked"); else b.classList.add("dim");
    });
    const pre = document.querySelector(".preorig"); if (pre) pre.remove();
    if (!ok) document.getElementById("qcard").classList.add("shake");
    const truth = it.correct ? "〇" : "×";
    const phrase = it.judge === "正しい？" ? (it.correct ? "正しい記述です" : "誤った記述です")
      : `${it.judge.replace("？", "")}${it.correct ? "：はい" : "：いいえ"}`;
    const last = s.i === s.list.length - 1;
    document.getElementById("after").innerHTML = `
      <div class="result ${ok ? "ok" : "ng"} pop"><span class="mark">${ok ? "⭕" : "❌"}</span>
        <span>${ok ? "正解" : "不正解"}　答えは <b>${truth}</b>（${esc(phrase)}）</span></div>
      <div id="expbox" class="hidden"></div>
      <div class="navrow">
        <button class="btn" data-act="exp" id="expbtn">💡 解説</button>
        <button class="btn primary" data-act="next">${last ? "結果を見る" : "次へ →"}</button>
      </div>`;
    if (S.settings.autoExp && !ok) showExp();
  }

  function showExp() {
    const s = S.session; if (!s || !s.answered) return;
    const it = ITEM_BY_ID[s.list[s.i]];
    const box = document.getElementById("expbox");
    if (!box) return;
    if (!box.classList.contains("hidden")) { box.classList.add("hidden"); return; }
    const q = Q_BY_KEY[`${it.year}-${it.q}`];
    const choicesHTML = q && q.choices ? `<div style="margin-top:6px">選択肢：${q.choices.map((c, i) => `${i + 1}. ${esc(c)}`).join("　")}</div>` : "";
    const optsHTML = q ? `<ol>${q.options.map(k => {
      const o = ITEM_BY_ID[`${it.year}-${String(it.q).padStart(2, "0")}-${k}`];
      return `<li class="${k === it.key ? "me" : ""}">${esc(k)}　${o ? (o.correct ? "〇" : "×") : ""}　${o ? esc(o.text) : ""}</li>`;
    }).join("")}</ol>` : "";
    box.innerHTML = `<div class="exp pop">
      <div>${esc(it.exp)}</div>
      <div class="basis">根拠：${esc(it.basis)}</div>
      ${it.note ? `<div class="review">⚠ ${esc(it.note)}</div>` : ""}
      ${q ? `<details class="orig"><summary>📄 元の問題と各選択肢の〇×（${esc(it.yearLabel.replace(/（.*）/, ""))} 問${it.q}・公式正解 ${q.answer.join("又は")}${q.answerNow ? `、現行法では${q.answerNow.length ? q.answerNow.join("又は") : "正解が一つに決まらない"}` : ""}）</summary>
        <div style="margin-top:8px">${esc(q.stem)}</div>${optsHTML}${choicesHTML}</details>` : ""}
    </div>`;
    box.classList.remove("hidden");
  }

  function next() {
    const s = S.session; if (!s || !s.answered) return;
    if (s.i < s.list.length - 1) { s.i++; renderCard(); }
    else renderResult();
  }

  function renderResult() {
    const s = S.session;
    const good = s.results.filter(r => r.ok).length, n = s.results.length;
    const wrong = s.results.filter(r => !r.ok).map(r => ITEM_BY_ID[r.id]);
    if (n && good === n) playTone("clear");
    root().innerHTML = `
    <header class="bar"><div class="in"><div class="logo">宅</div><div class="title">${esc(s.label)}<small>おつかれさまでした</small></div></div></header>
    <div class="wrap pop">
      <div class="card" style="text-align:center">
        <div class="sub">今回の結果</div>
        <div class="done-big">${good} / ${n}</div>
        <div class="sub">正答率 ${n ? Math.round(good * 100 / n) : 0}%</div>
      </div>
      <div class="grid2">
        <button class="btn weak" data-act="retry" ${wrong.length ? "" : "disabled"}>🔁 間違えた${wrong.length}問をもう一度</button>
        <button class="btn primary" data-act="home">🏠 ホームへ</button>
      </div>
      ${wrong.length ? `<div class="h2">間違えた問題</div><div class="card"><ul class="list-wrong" style="list-style:none;padding:0;margin:0">
        ${wrong.map(it => `<li><span class="tag">問${it.q}-${esc(it.key)}</span> 答え ${it.correct ? "〇" : "×"}<br>${esc(it.text)}<div class="sub" style="margin-top:4px">${esc(it.exp)}</div></li>`).join("")}
      </ul></div>` : ""}
    </div>`;
    S.session.done = true;
  }

  // ---------------------------------------------------------------------
  // 設定・記録の書き出し／読み込み
  // ---------------------------------------------------------------------
  function modal(html) {
    closeModal();
    const bg = document.createElement("div");
    bg.className = "modal-bg"; bg.id = "modal";
    bg.innerHTML = `<div class="modal pop">${html}</div>`;
    bg.addEventListener("click", e => { if (e.target === bg) closeModal(); });
    document.body.appendChild(bg);
  }
  function closeModal() { const m = document.getElementById("modal"); if (m) m.remove(); }

  function openSettings() {
    const sw = (k) => `<button class="switch ${S.settings[k] ? "on" : ""}" data-act="toggle" data-v="${k}" aria-label="${k}"></button>`;
    modal(`
      <div style="font-size:18px;font-weight:800;margin-bottom:6px">⚙ 設定</div>
      <div class="set-row"><span>🔊 効果音</span>${sw("sound")}</div>
      <div class="set-row"><span>📊 統計の問題（問48）も出す</span>${sw("stat")}</div>
      <div class="set-row"><span>💡 間違えたら解説を自動で開く</span>${sw("autoExp")}</div>
      <div class="set-row"><span>📄 答える前に元の問題を出す（たたんだ状態）</span>${sw("preOrig")}</div>
      <div class="h2">学習記録</div>
      <p class="note">記録はこの端末の中だけに保存されます。機種変更やブラウザのデータ消去に備えて、ときどき書き出しておくと安心です。</p>
      <div class="grid2">
        <button class="btn small" data-act="export">💾 書き出す</button>
        <label class="btn small" style="cursor:pointer">📂 読み込む<input type="file" id="importFile" accept=".json,application/json" class="hidden"></label>
      </div>
      <button class="btn small" style="width:100%;margin-top:8px;color:#fda4af" data-act="reset">記録をすべて消す</button>
      <div class="h2">iPhoneで使うとき</div>
      <p class="note">Safariでこのページを開き、共有ボタン（□に↑）→「ホーム画面に追加」。一度開けば、その後は電波がなくても動きます。</p>
      <p class="note" style="margin-top:12px">宅建 一問一答 v${VERSION}・データ ${YEARS.map(y => `${esc(y.year)}（${y.items.length}問）`).join("、")}<br>
      問題文は不動産適正取引推進機構が公表した本試験問題によります。解説は独自に作成したもので、内容を保証するものではありません。</p>
      <button class="btn" style="width:100%;margin-top:12px" data-act="closeModal">閉じる</button>`);
    const f = document.getElementById("importFile");
    if (f) f.addEventListener("change", importRecord);
  }

  function buildExport() {
    return { app: APP_ID, schema: SCHEMA, version: VERSION, exportedAt: new Date().toISOString(), settings: S.settings, history: S.history, log: S.log };
  }
  async function exportRecord() {
    const text = JSON.stringify(buildExport(), null, 1);
    const name = `takken-ichimon_${today()}.json`;
    try {
      // iPhone のホーム画面アプリでは「共有」から保存するほうが確実
      if (navigator.canShare && window.File) {
        const file = new File([text], name, { type: "application/json" });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); toast("💾 書き出しました"); return; }
      }
    } catch (e) { if (e && e.name === "AbortError") return; }
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("💾 書き出しました");
  }
  function parseImport(obj) {
    if (!obj || typeof obj !== "object") return { ok: false, msg: "このファイルは読めません" };
    if (obj.app !== APP_ID) return { ok: false, msg: "これは宅建 一問一答の記録ではありません" };
    if (!obj.history || typeof obj.history !== "object") return { ok: false, msg: "記録が入っていません" };
    if ((obj.schema || 1) > SCHEMA) return { ok: false, msg: "新しい版で書き出された記録です。アプリを更新してください" };
    return { ok: true, history: obj.history, log: obj.log || {}, settings: obj.settings || {} };
  }
  function applyImport(obj) {
    const r = parseImport(obj);
    if (!r.ok) { toast("❌ " + r.msg, true); return false; }
    backup("before-import");
    S.history = r.history; S.log = r.log;
    S.settings = Object.assign({}, DEFAULT_SETTINGS, r.settings);
    sanitize(); saveSettings(); saveHistory();
    toast(`📂 記録を読み込みました（${Object.keys(S.history).length}問分）`);
    return true;
  }
  function importRecord(e) {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try { if (applyImport(JSON.parse(reader.result))) { closeModal(); renderHome(); } }
      catch (err) { toast("❌ JSONとして読めませんでした", true); }
    };
    reader.readAsText(file);
  }
  function resetRecord() {
    if (!window.confirm("学習記録をすべて消します。よろしいですか？（直前の記録は端末内に1つだけ控えます）")) return;
    backup("before-reset");
    S.history = {}; S.log = {}; saveHistory();
    closeModal(); renderHome(); toast("記録を消しました");
  }

  // ---------------------------------------------------------------------
  // 操作の受け付け（ボタンは data-act で振り分け）
  // ---------------------------------------------------------------------
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
    const act = b.dataset.act, v = b.dataset.v;
    switch (act) {
      case "settings": openSettings(); break;
      case "closeModal": closeModal(); break;
      case "scope": S.settings.scope = v; saveSettings(); renderHome(); break;
      case "year": S.settings.year = v; saveSettings(); renderHome(); break;
      case "count": S.settings.count = v === "all" ? "all" : Number(v); saveSettings(); renderHome(); break;
      case "start": startSession(b.dataset.mode, S.settings.scope, null); break;
      case "toggleCat": b.closest(".cat").classList.toggle("open"); break;
      case "field": openFieldSheet(b.dataset.cat, v); break;
      case "startField": startSession(b.dataset.mode, b.dataset.cat, v); break;
      case "answer": answer(Number(v)); break;
      case "exp": showExp(); break;
      case "next": next(); break;
      case "quit": renderHome(); break;
      case "home": renderHome(); break;
      case "retry": {
        const ids = S.session.results.filter(r => !r.ok).map(r => r.id);
        startSession("retry", null, null, shuffle(ids)); break;
      }
      case "toggle": S.settings[v] = !S.settings[v]; saveSettings(); b.classList.toggle("on", S.settings[v]); if (v === "sound" && S.settings.sound) playTone("correct"); break;
      case "export": exportRecord(); break;
      case "reset": resetRecord(); break;
    }
    if (act === "toggle" && v === "stat" && !S.session) renderHomeKeepModal();
  });
  function renderHomeKeepModal() {
    const m = document.getElementById("modal"); if (m) m.remove();
    renderHome(); if (m) document.body.appendChild(m);
  }
  // パソコンのキーボード：O/1＝〇、X/2＝×、E＝解説、Enter＝次へ
  document.addEventListener("keydown", (e) => {
    if (!S.session || S.session.done || document.getElementById("modal")) return;
    const k = e.key.toLowerCase();
    if (!S.session.answered && (k === "o" || k === "1")) answer(1);
    else if (!S.session.answered && (k === "x" || k === "2")) answer(0);
    else if (S.session.answered && k === "e") showExp();
    else if (S.session.answered && (k === "enter" || k === " ")) { e.preventDefault(); next(); }
  });

  // 起動
  function boot() {
    if (!ITEMS.length) { root().innerHTML = `<div class="wrap"><div class="card">問題データが読み込めませんでした。data フォルダを確認してください。</div></div>`; return; }
    renderHome();
    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      // 新しい版が入ったら自動で読み直す（解いている途中なら、ホームに戻ったときに）
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || S.reloading) return;
        if (S.session) { S.pendingReload = true; return; }
        S.reloading = true; location.reload();
      });
      navigator.serviceWorker.register("sw.js").then(reg => {
        // アプリに戻ってきたときにも新しい版を確かめる
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
      }).catch(() => {});
    }
  }
  // テスト用の窓口（画面の操作には使わない）
  window.TakkenApp = { VERSION, S, ITEMS, ITEM_BY_ID, startSession, answer, next, showExp, renderHome, buildExport, parseImport, applyImport, poolFor, statsFor };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
