// QEC Speedrun agent (bookmarklet core). Injected into a logged-in QEC tab;
// works on desktop and phone. Drives every proforma with same-origin fetch, so
// there are no page reloads and one tap can clear all forms.
// Uses window.QEC (forms.js + comments.js are bundled ahead of this in agent.js).
(function () {
  if (window.QECAgent) {
    window.QECAgent.open();
    return;
  }
  const QEC = window.QEC;
  const O = location.origin;
  const CFG_KEY = "qecAgentCfg";
  const REPO = "https://github.com/mehraniqbalgp/qec-speedrun";
  const TYPES = [
    { key: "course", list: "courses", tab: "Courses", name: "Course evaluation" },
    { key: "teacher", list: "teachers", tab: "Teachers", name: "Teacher evaluation" },
    { key: "online", list: "subjects", tab: "Online", name: "Online learning feedback" },
  ];

  const cfg = Object.assign(
    { forms: { course: true, teacher: true, online: true }, rating: "A", itemRatings: {}, autoSubmit: true, testOne: true },
    readCfg()
  );
  function readCfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY) || "{}"); } catch (e) { return {}; } }
  function saveCfg() { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) {} }

  // UI state
  let view = "setup"; // "setup" | "run"
  let step = 1;
  let tab = "teachers";
  let scanned = null; // { teachers, courses, subjects } of pending items
  let scanning = false;
  let running = false;
  let stopFlag = false;
  let stopReason = "";
  let entries = [];
  let note = "";
  let total = 0, processed = 0, sent = 0;

  // ---- fetch + ASP.NET helpers -------------------------------------------
  async function getDoc(url, opts) {
    const r = await fetch(url, opts || { credentials: "include" });
    return new DOMParser().parseFromString(await r.text(), "text/html");
  }
  function post(url, body) {
    return getDoc(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() });
  }
  function serialize(doc) {
    const body = new URLSearchParams();
    doc.querySelectorAll("input,select,textarea").forEach((el) => {
      const name = el.name;
      if (!name) return;
      const t = (el.type || "").toLowerCase();
      // Like a real browser: never send buttons. ASP.NET treats a posted button as a click,
      // so copying "Submit Proforma" into a dropdown postback would submit the form.
      if (/^(submit|button|image|reset|file)$/.test(t) || el.disabled) return;
      // An empty select (ddlCourse before a teacher is picked) is not sent by browsers;
      // posting it as "" fails ASP.NET event validation and lands on Error.aspx.
      if (el.tagName === "SELECT" && el.selectedIndex < 0) return;
      if (t === "radio" || t === "checkbox") { if (el.checked) body.append(name, el.value); }
      else body.set(name, el.value == null ? "" : el.value);
    });
    return body;
  }
  function overridesText() {
    return Object.keys(cfg.itemRatings).map((n) => n + " = " + cfg.itemRatings[n]).join("\n");
  }
  const uniq = (a) => [...new Set(a || [])];

  async function runForm(path, form) {
    const url = O + new URL(QEC.url(path)).pathname;
    const done = []; // option values handled this run, so nothing is ever sent twice
    while (!stopFlag) {
      const doc = await getDoc(url);
      const sel = doc.getElementById("ctl00_" + form.cph + "_" + form.dropdowns[0]);
      if (!sel) return;
      const options = Array.prototype.map
        .call(sel.options, (o) => ({ text: o.text, value: o.value }))
        .filter((o) => done.indexOf(o.value) === -1);
      const next = QEC.chooseNextOption(options, []);
      if (!next) return;
      done.push(next.value);
      const name = next.text.trim();

      // Replay the dropdown postback to load this item's questions.
      const base = serialize(doc);
      base.set("__EVENTTARGET", "ctl00$" + form.cph + "$" + form.dropdowns[0]);
      base.set("__EVENTARGUMENT", "");
      base.set("ctl00$" + form.cph + "$" + form.dropdowns[0], next.value);
      const qdoc = await post(url, base);
      const tier = QEC.resolveRating(name, QEC.parseOverrides(overridesText()), cfg.rating);
      const entry = { name: name, sub: form.label + ", grade " + tier };
      processed++;
      if (!qdoc.getElementById("ctl00_" + form.cph + "_q1_1")) { add(entry, "skip", "Skipped"); continue; }

      const body = serialize(qdoc);
      for (let i = 1; i <= form.ratings; i++) body.set("ctl00$" + form.cph + "$q" + i, tier);
      form.open.forEach((o) => {
        const t = qdoc.getElementById("ctl00_" + form.cph + "_" + o.id);
        const max = t && t.maxLength > 0 ? t.maxLength : 1000;
        body.set("ctl00$" + form.cph + "$" + o.id, QEC.pickComment(o.type, tier, cfg.used).slice(0, max));
      });
      body.set("__EVENTTARGET", "");
      body.set("__EVENTARGUMENT", "");
      body.set("ctl00$" + form.cph + "$btnSave", "Submit Proforma");

      if (cfg.autoSubmit) {
        await post(url, body);
        sent++;
        add(entry, "ok", "Submitted");
      } else {
        add(entry, "dry", "Checked");
      }
      if (cfg.testOne) { stopFlag = true; stopReason = "test"; return; }
    }
  }

  // "F-26-Digital Forensics Lab-330" -> "Digital Forensics Lab"; other formats pass through.
  const courseName = (s) => s.replace(/^[A-Z]+-\d+-/, "").replace(/-\d+$/, "");

  async function scan() {
    const sub = {}; // second line per item: a teacher's courses, a course's code
    async function opts(path, selId, teacher) {
      const doc = await getDoc(O + path);
      const s = doc.getElementById(selId);
      if (!s) return [];
      return Array.prototype.filter.call(s.options, (o) => o.text.trim() && !/^-*\s*select/i.test(o.text.trim())).map((o) => {
        const t = o.text.trim();
        sub[t] = teacher ? (sub[t] ? sub[t] + ", " : "") + courseName(o.value) : o.value;
        return t;
      });
    }
    return {
      courses: await opts("/QEC/p1.aspx", "ctl00_ContentPlaceHolder2_cmb_courses"),
      teachers: await opts("/QEC/p10.aspx", "ctl00_ContentPlaceHolder2_ddlTeacher", true),
      subjects: await opts("/QEC/p10a_learning_online_form.aspx", "ctl00_ContentPlaceHolder1_cmb_courses"),
      sub: sub,
    };
  }

  async function doScan() {
    scanning = true;
    render();
    try { scanned = await scan(); } catch (e) { scanned = null; note = "Could not read your forms. Are you signed in?"; }
    scanning = false;
    render();
  }

  async function run() {
    view = "run";
    running = true;
    stopFlag = false;
    stopReason = "";
    entries = [];
    note = "";
    cfg.used = {};
    processed = sent = 0;
    render();
    try {
      if (!scanned) scanned = await scan();
      total = TYPES.filter((t) => cfg.forms[t.key]).reduce((n, t) => n + (scanned[t.list] || []).length, 0);
      render();
      for (const path of QEC.FORM_ORDER) {
        if (stopFlag) break;
        if (cfg.forms[QEC.FORMS[path].key]) await runForm(path, QEC.FORMS[path]);
      }
      if (stopReason === "test") note = cfg.autoSubmit
        ? "Test mode stopped after one form. Check it on the portal, then turn Test mode off and run again."
        : "Test mode stopped after one form. Nothing was sent.";
      else if (stopReason === "user") note = "Stopped. " + sent + " submitted before you stopped.";
      else if (!processed) note = "Nothing left to fill. You are all caught up.";
      else note = cfg.autoSubmit ? "All done. " + sent + " submitted." : "Dry run finished. Nothing was sent.";
    } catch (e) {
      note = "Stopped on an error: " + (e && e.message) + ". Anything already submitted stays submitted.";
    }
    running = false;
    scanned = null; // the pending lists changed
    render();
  }

  function add(entry, kind, tag) {
    entry.kind = kind;
    entry.tag = tag;
    entries.push(entry);
    render();
  }

  // ---- panel UI (shadow DOM keeps the portal's CSS out) --------------------
  const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.card {
  --paper: oklch(97.6% 0.011 88); --paper-2: oklch(96.5% 0.02 160); --paper-3: oklch(93% 0.036 160); --white: oklch(99.6% 0.004 88);
  --ink: oklch(21% 0.025 170); --ink-2: oklch(31% 0.02 170); --muted: oklch(49% 0.024 165); --rule: oklch(86.5% 0.022 140);
  --accent: oklch(50% 0.13 160); --deep: oklch(42% 0.11 162); --soft: oklch(90% 0.07 160); --on: oklch(99% 0.006 160); --focus: oklch(45% 0.14 160);
  --note: oklch(96.5% 0.035 88); --note-ink: oklch(40% 0.06 75); --note-rule: oklch(86% 0.06 85);
  position: fixed; top: 12px; right: 12px; z-index: 2147483647; width: min(440px, calc(100vw - 24px));
  max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px);
  display: flex; flex-direction: column; background: var(--paper); color: var(--ink);
  border: 1px solid var(--rule); border-radius: 16px;
  box-shadow: 0 1px 2px oklch(30% 0.03 165 / 0.1), 0 28px 56px -24px oklch(30% 0.06 165 / 0.5);
  font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; text-align: left;
}
@media (max-width: 560px) {
  .card { top: auto; left: 8px; right: 8px; bottom: 8px; width: auto; max-height: 92vh; max-height: 92dvh; }
}
.head { padding: 14px 16px 12px; border-bottom: 1px solid var(--rule); }
.top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.title { font-weight: 700; font-size: 16px; letter-spacing: -0.01em; }
.x { width: 36px; height: 36px; margin: -6px -8px -6px 0; border: 0; border-radius: 10px; background: transparent; color: var(--muted); font-size: 22px; line-height: 1; cursor: pointer; }
.x:hover { background: var(--paper-3); color: var(--ink); }
.meta { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; font-size: 13px; color: var(--muted); }
.bars { display: flex; gap: 4px; }
.bars i { width: 26px; height: 4px; border-radius: 2px; background: var(--rule); }
.bars i.on { background: var(--accent); }
.body { flex: 1; overflow: auto; padding: 16px; overscroll-behavior: contain; }
h2 { margin: 0 0 4px; font-size: 19px; line-height: 1.2; font-weight: 700; letter-spacing: -0.015em; }
h3 { margin: 20px 0 4px; font-size: 15px; font-weight: 600; }
.sub { margin: 0 0 12px; font-size: 14px; color: var(--muted); }
.row { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 8px 14px; margin: 8px 0; border: 1px solid var(--rule); border-radius: 10px; background: var(--white); cursor: pointer; }
.row:has(input:checked) { border-color: var(--accent); background: var(--paper-2); }
.row input { flex: none; width: 20px; height: 20px; margin: 0; accent-color: var(--accent); }
.row .n { flex: 1; font-weight: 500; }
.row small { display: block; font-weight: 400; font-size: 13px; color: var(--muted); }
.chip { font-size: 13px; color: var(--muted); white-space: nowrap; }
.keys { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.key { display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 8px 10px; border: 1px solid var(--rule); border-radius: 10px; background: var(--white); color: var(--ink); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.key b { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--paper-3); font-weight: 700; }
.key:hover { border-color: var(--accent); }
.key[aria-pressed="true"] { border-color: var(--accent); background: var(--soft); }
.key[aria-pressed="true"] b { background: var(--accent); color: var(--on); }
.seg { display: flex; gap: 4px; padding: 4px; margin-bottom: 10px; background: var(--paper-3); border-radius: 12px; }
.seg button { flex: 1; min-height: 38px; border: 0; border-radius: 9px; background: transparent; color: var(--ink-2); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.seg button[aria-selected="true"] { background: var(--white); color: var(--ink); box-shadow: 0 1px 2px oklch(30% 0.03 165 / 0.15); }
.list { border: 1px solid var(--rule); border-radius: 10px; background: var(--white); }
.legend { margin: -6px 0 12px; font-size: 13px; color: var(--muted); }
.item { padding: 12px; border-bottom: 1px solid var(--rule); }
.item:last-child { border-bottom: 0; }
.item .nm { font-size: 15px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.item small { display: block; margin-top: 2px; font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
.grades { display: grid; grid-template-columns: 1.7fr repeat(4, 1fr); gap: 6px; margin-top: 10px; }
.grades button { min-height: 40px; padding: 0 4px; border: 1px solid var(--rule); border-radius: 8px; background: var(--paper); color: var(--ink-2); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
.grades button:hover { border-color: var(--accent); }
.grades button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent); color: var(--on); }
.grades button:first-child[aria-pressed="true"] { background: var(--soft); color: var(--deep); }
.empty { padding: 16px 12px; font-size: 14px; color: var(--muted); }
.link { display: inline-block; margin-top: 10px; padding: 4px 0; border: 0; background: none; color: var(--deep); font: inherit; font-size: 14px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.sum { margin: 4px 0 8px; border: 1px solid var(--rule); border-radius: 10px; background: var(--white); }
.sum div { display: flex; justify-content: space-between; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--rule); font-size: 14px; }
.sum div:last-child { border-bottom: 0; }
.sum span { color: var(--muted); }
.sum b { font-weight: 600; text-align: right; }
.note { margin-top: 12px; padding: 10px 12px; font-size: 13.5px; background: var(--note); color: var(--note-ink); border: 1px solid var(--note-rule); border-radius: 10px; }
.note.good { background: var(--paper-2); color: var(--deep); border-color: var(--soft); }
.prog { display: flex; align-items: center; gap: 12px; margin: 14px 0; }
.bar { flex: 1; height: 8px; border-radius: 4px; background: var(--paper-3); overflow: hidden; }
.bar i { display: block; height: 100%; background: var(--accent); transform-origin: left; transition: transform 300ms cubic-bezier(0.16, 1, 0.3, 1); }
.count { font-size: 14px; font-variant-numeric: tabular-nums; color: var(--ink-2); white-space: nowrap; }
.log { list-style: none; margin: 0; padding: 0; border: 1px solid var(--rule); border-radius: 10px; background: var(--white); }
.log:empty { display: none; }
.log li { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-bottom: 1px solid var(--rule); }
.log li:last-child { border-bottom: 0; }
.log .nm { flex: 1; min-width: 0; font-size: 14px; }
.log .nm small { display: block; font-size: 12.5px; color: var(--muted); }
.tag { flex: none; padding: 2px 8px; border-radius: 999px; font-size: 12.5px; font-weight: 500; background: var(--paper-3); color: var(--ink-2); }
.tag.ok { background: var(--soft); color: var(--deep); }
.foot { display: flex; gap: 8px; padding: 12px 16px 16px; border-top: 1px solid var(--rule); }
.btn { flex: 1; min-height: 48px; padding: 0 16px; border: 1px solid var(--rule); border-radius: 10px; background: var(--white); color: var(--ink); font: inherit; font-weight: 600; cursor: pointer; box-shadow: inset 0 1px 0 var(--white), 0 2px 0 var(--rule); transition: transform 120ms ease-out; }
.btn:hover { background: var(--paper-2); }
.btn:active { transform: translateY(2px); box-shadow: none; }
.btn.primary { background: linear-gradient(var(--accent), var(--deep)); border-color: var(--deep); color: var(--on); box-shadow: 0 2px 0 var(--deep); }
.btn.primary:hover { background: var(--deep); }
.btn:disabled { opacity: 0.55; cursor: not-allowed; transform: none; }
.foot a { align-self: center; font-size: 13px; color: var(--muted); }
button:focus-visible, a:focus-visible, .row:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .bar i, .btn { transition: none; } }
`;

  function h(tag, attrs) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v);
      else if (k === "text") n.textContent = v;
      else if (k === "checked" || k === "value") n[k] = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (let i = 2; i < arguments.length; i++) [].concat(arguments[i]).flat(Infinity).forEach((c) => c != null && n.append(c));
    return n;
  }

  // Without a mobile viewport a phone lays the page out 980px wide and the panel shrinks.
  if (!document.querySelector('meta[name="viewport"]')) document.head.append(h("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }));

  const shadowHost = document.createElement("div");
  shadowHost.id = "qec-speedrun";
  const root = shadowHost.attachShadow({ mode: "open" });
  try { const sh = new CSSStyleSheet(); sh.replaceSync(CSS); root.adoptedStyleSheets = [sh]; }
  catch (e) { root.appendChild(h("style", { text: CSS })); }
  const card = h("div", { class: "card", role: "dialog", "aria-label": "QEC Speedrun" });
  root.appendChild(card);
  document.body.appendChild(shadowHost);

  function ratingName(letter) { const r = QEC.RATINGS.find((x) => x.letter === letter); return r ? r.name : letter; }
  function enabledTypes() { return TYPES.filter((t) => cfg.forms[t.key]); }

  function render() {
    card.replaceChildren(header(), h("div", { class: "body" }, view === "run" ? runView() : [step1, step2, step3][step - 1]()), footer());
    const body = card.querySelector(".body");
    if (view === "run") body.scrollTop = body.scrollHeight;
  }

  function header() {
    const label = view === "run" ? (running ? "Working on it" : "Finished") : "Step " + step + " of 3";
    return h("div", { class: "head" },
      h("div", { class: "top" },
        h("span", { class: "title", text: "QEC Speedrun" }),
        h("button", { class: "x", type: "button", "aria-label": "Close", text: "×", onclick: () => (card.style.display = "none") })),
      h("div", { class: "meta" },
        h("span", { text: label }),
        h("span", { class: "bars", "aria-hidden": "true" }, [1, 2, 3].map((i) => h("i", { class: view === "run" || i <= step ? "on" : "" })))));
  }

  function step1() {
    return [
      h("h2", { text: "What should it fill?" }),
      h("p", { class: "sub", text: "Untick anything you want to do yourself." }),
      TYPES.map((t) => {
        const n = scanned ? (scanned[t.list] || []).length : null;
        return h("label", { class: "row" },
          h("input", { type: "checkbox", checked: cfg.forms[t.key], onchange: (e) => { cfg.forms[t.key] = e.target.checked; saveCfg(); render(); } }),
          h("span", { class: "n", text: t.name }),
          h("span", { class: "chip", text: scanning ? "Checking" : n == null ? "" : n ? n + " left" : "Done" }));
      }),
      h("h3", { text: "Your grade" }),
      h("p", { class: "sub", text: "Used for every form. You can change single teachers next." }),
      h("div", { class: "keys", role: "group", "aria-label": "Default grade" },
        QEC.RATINGS.map((r) => h("button", {
          class: "key", type: "button", "aria-pressed": String(cfg.rating === r.letter),
          onclick: () => { cfg.rating = r.letter; saveCfg(); render(); },
        }, h("b", { text: r.letter }), h("span", { text: r.name })))),
      note && !scanned ? h("div", { class: "note", text: note }) : null,
    ];
  }

  function step2() {
    const types = enabledTypes();
    if (!types.find((t) => t.list === tab)) tab = types[0].list;
    const out = [
      h("h2", { text: "Different grade for anyone?" }),
      h("p", { class: "sub", text: "Optional. Everyone else gets " + cfg.rating + ", " + ratingName(cfg.rating).toLowerCase() + "." }),
      h("p", { class: "legend", text: QEC.RATINGS.map((r) => r.letter + " " + r.name.toLowerCase()).join(", ") }),
      h("div", { class: "seg", role: "tablist" }, types.map((t) => h("button", {
        type: "button", role: "tab", "aria-selected": String(t.list === tab),
        text: t.tab + (scanned ? " " + uniq(scanned[t.list]).length : ""),
        onclick: () => { tab = t.list; render(); },
      }))),
    ];
    if (scanning || !scanned) {
      out.push(h("div", { class: "list" }, h("div", { class: "empty", text: scanning ? "Reading your forms..." : "Could not read your forms. Tap Rescan." })));
    } else {
      const items = uniq(scanned[tab]);
      const teacher = tab === "teachers";
      out.push(h("div", { class: "list" }, items.length ? items.map((name) => {
        const sub = scanned.sub && scanned.sub[name];
        const grade = (letter, label, title) => h("button", {
          type: "button", text: label, title: title, "aria-pressed": String((cfg.itemRatings[name] || "") === letter),
          onclick: (e) => {
            if (letter) cfg.itemRatings[name] = letter; else delete cfg.itemRatings[name];
            saveCfg();
            // Update in place: a full render would scroll the list back to the top.
            e.currentTarget.parentNode.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
          },
        });
        return h("div", { class: "item" },
          h("div", { class: "nm", text: teacher ? name : courseName(name) }),
          sub ? h("small", { text: sub }) : null,
          h("div", { class: "grades", role: "group", "aria-label": "Grade for " + name },
            grade("", "Default", "Same as everyone else (" + cfg.rating + ")"),
            QEC.RATINGS.map((r) => grade(r.letter, r.letter, r.name))));
      }) : h("div", { class: "empty", text: "Nothing left to fill here." })));
    }
    out.push(h("button", { class: "link", type: "button", text: "Rescan", onclick: doScan }));
    return out;
  }

  function step3() {
    const count = scanned ? enabledTypes().reduce((n, t) => n + (scanned[t.list] || []).length, 0) : null;
    const custom = Object.keys(cfg.itemRatings).length;
    const opt = (key, invert, title, sub) => h("label", { class: "row" },
      h("input", { type: "checkbox", checked: invert ? !cfg[key] : cfg[key], onchange: (e) => { cfg[key] = invert ? !e.target.checked : e.target.checked; saveCfg(); render(); } }),
      h("span", { class: "n" }, title, h("small", { text: sub })));
    return [
      h("h2", { text: "Ready when you are" }),
      h("div", { class: "sum" },
        h("div", {}, h("span", { text: "Forms" }), h("b", { text: enabledTypes().map((t) => t.tab).join(", ") })),
        h("div", {}, h("span", { text: "To fill" }), h("b", { text: count == null ? "Counted when you start" : String(count) })),
        h("div", {}, h("span", { text: "Grade" }), h("b", { text: cfg.rating + ", " + ratingName(cfg.rating) })),
        h("div", {}, h("span", { text: "Custom grades" }), h("b", { text: custom ? String(custom) : "None" }))),
      opt("testOne", false, "Test mode", "Stop after the first form so you can check it."),
      opt("autoSubmit", true, "Dry run", "Go through the forms but send nothing."),
      h("div", { class: "note", text: cfg.autoSubmit
        ? "This submits real evaluations. Keep Test mode on for your first run."
        : "Dry run is on, so nothing will be submitted." }),
    ];
  }

  function runView() {
    const frac = total ? Math.min(1, processed / total) : running ? 0 : 1;
    const fill = h("i");
    fill.style.transform = "scaleX(" + frac + ")";
    return [
      h("h2", { text: running ? "Speedrunning your forms" : sent ? "Done" : "Finished" }),
      h("div", { class: "prog" },
        h("div", { class: "bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(processed) }, fill),
        h("span", { class: "count", text: processed + " of " + (total || "?") })),
      h("ol", { class: "log" }, entries.map((e) => h("li", {},
        h("span", { class: "nm" }, e.name, h("small", { text: e.sub })),
        h("span", { class: "tag " + e.kind, text: e.tag })))),
      note ? h("div", { class: "note" + (/^All done|caught up/.test(note) ? " good" : ""), text: note }) : null,
    ];
  }

  function footer() {
    const btn = (label, primary, fn, disabled) => h("button", { class: "btn" + (primary ? " primary" : ""), type: "button", text: label, onclick: fn, disabled: !!disabled });
    const f = h("div", { class: "foot" });
    if (view === "run") {
      if (running) f.append(btn("Stop", false, () => { stopFlag = true; stopReason = "user"; }));
      else f.append(btn("Back to setup", false, () => { view = "setup"; step = 1; note = ""; doScan(); }), btn("Close", true, () => (card.style.display = "none")));
      return f;
    }
    if (step > 1) f.append(btn("Back", false, () => { step--; render(); }));
    if (step === 1) f.append(h("a", { href: REPO, target: "_blank", rel: "noopener", text: "GitHub" }));
    if (step < 3) f.append(btn("Next", true, () => { step++; render(); }, !enabledTypes().length));
    else f.append(btn(cfg.autoSubmit ? (cfg.testOne ? "Submit one" : "Submit all") : "Start dry run", true, run));
    return f;
  }

  window.QECAgent = { open: () => (card.style.display = "flex") };
  doScan();
})();
