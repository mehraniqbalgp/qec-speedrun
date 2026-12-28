// Popup: a 3-step wizard. Step 1 choose forms + default rating, step 2 scan and
// grade individual teachers/courses/subjects, step 3 review and run.
const REPO = "https://github.com/mehraniqbalgp/qec-speedrun";
const DEFAULTS = {
  running: false,
  forms: { course: true, teacher: true, online: true },
  rating: "A",
  itemRatings: {}, // { "item name": "A"|"B"|"C"|"D" } across all three forms
  scanned: { teachers: [], courses: [], subjects: [] },
  autoSubmit: true,
  testOne: true,
  status: "Idle.",
  submitted: 0,
  runId: 0,
};
const $ = (id) => document.getElementById(id);
const TYPES = [
  { key: "teachers", form: "teacher", label: "Teachers" },
  { key: "courses", form: "course", label: "Courses" },
  { key: "subjects", form: "online", label: "Online" },
];

let state = { step: 1, itemRatings: {}, scanned: { teachers: [], courses: [], subjects: [] }, activeType: "teachers", scannedOnce: false };

QEC.RATINGS.forEach((r) => {
  const o = document.createElement("option");
  o.value = r.letter;
  o.textContent = r.label;
  $("rating").appendChild(o);
});

chrome.storage.local.get(DEFAULTS, (cfg) => {
  $("f-course").checked = cfg.forms.course;
  $("f-teacher").checked = cfg.forms.teacher;
  $("f-online").checked = cfg.forms.online;
  $("rating").value = cfg.rating;
  $("autosubmit").checked = cfg.autoSubmit;
  $("testone").checked = cfg.testOne;
  $("status").textContent = cfg.status || "Idle.";
  state.itemRatings = cfg.itemRatings || {};
  state.scanned = cfg.scanned || state.scanned;
  state.scannedOnce = (state.scanned.teachers || []).length + (state.scanned.courses || []).length + (state.scanned.subjects || []).length > 0;
  render();
});
chrome.storage.onChanged.addListener((ch) => {
  if (ch.status) $("status").textContent = ch.status.newValue;
});

function selectedForms() {
  return { course: $("f-course").checked, teacher: $("f-teacher").checked, online: $("f-online").checked };
}
function enabledTypes() {
  const f = selectedForms();
  return TYPES.filter((t) => f[t.form]);
}

// ---- rendering ----------------------------------------------------------
function render() {
  document.querySelectorAll(".dot").forEach((d, i) => d.classList.toggle("on", i < state.step));
  ["step1", "step2", "step3"].forEach((s, i) => $(s).classList.toggle("active", i + 1 === state.step));
  renderFooter();
  if (state.step === 2) renderReview();
  if (state.step === 3) renderSummary();
}

function renderFooter() {
  const foot = $("foot");
  foot.innerHTML = "";
  const add = (label, cls, fn) => {
    const b = document.createElement("button");
    b.className = "nav " + cls;
    b.textContent = label;
    b.onclick = fn;
    foot.appendChild(b);
  };
  if (state.step > 1) add("Back", "ghost", () => { state.step--; render(); });
  if (state.step < 3) {
    add("Next", "primary", () => {
      if (state.step === 1 && !enabledTypes().length) { $("status").textContent = "Pick at least one form first."; return; }
      state.step++;
      render();
    });
  } else {
    add("Start", "primary", start);
  }
}

function renderReview() {
  const types = enabledTypes();
  if (state.activeType && !types.find((t) => t.key === state.activeType)) state.activeType = types[0] && types[0].key;
  const seg = $("seg");
  seg.innerHTML = "";
  types.forEach((t) => {
    const b = document.createElement("button");
    b.textContent = t.label + " (" + (state.scanned[t.key] || []).length + ")";
    b.className = t.key === state.activeType ? "on" : "";
    b.onclick = () => { state.activeType = t.key; renderReview(); };
    seg.appendChild(b);
  });
  if (!state.scannedOnce) { doScan(); return; }
  renderList();
}

function renderList() {
  const box = $("list");
  box.innerHTML = "";
  const items = [...new Set(state.scanned[state.activeType] || [])];
  items.forEach((name) => {
    const row = document.createElement("div");
    row.className = "irow";
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = name;
    nm.title = name;
    const sel = document.createElement("select");
    const def = document.createElement("option");
    def.value = "";
    def.textContent = "Default";
    sel.appendChild(def);
    QEC.RATINGS.forEach((r) => {
      const o = document.createElement("option");
      o.value = r.letter;
      o.textContent = r.letter;
      sel.appendChild(o);
    });
    sel.value = state.itemRatings[name] || "";
    sel.className = sel.value ? "set" : "";
    sel.onchange = () => {
      if (sel.value) state.itemRatings[name] = sel.value;
      else delete state.itemRatings[name];
      sel.className = sel.value ? "set" : "";
      chrome.storage.local.set({ itemRatings: state.itemRatings });
    };
    row.appendChild(nm);
    row.appendChild(sel);
    box.appendChild(row);
  });
}

function renderSummary() {
  const f = selectedForms();
  const count = (k) => [...new Set(state.scanned[k] || [])].length;
  const overrides = Object.keys(state.itemRatings).length;
  const rows = [
    ["Forms", [f.course && "Course", f.teacher && "Teacher", f.online && "Online"].filter(Boolean).join(", ") || "none"],
    ["Default rating", $("rating").value],
    ["Teachers / Courses / Online", count("teachers") + " / " + count("courses") + " / " + count("subjects")],
    ["Custom grades", String(overrides)],
    ["Auto-submit", $("autosubmit").checked ? "On" : "Off"],
    ["Test mode", $("autosubmit").checked && $("testone").checked ? "On, 1 form only" : "Off"],
  ];
  $("summary").innerHTML = rows.map((r) => "<div><span>" + r[0] + "</span><b>" + r[1] + "</b></div>").join("");
}

// ---- scan + start -------------------------------------------------------
async function portalTab() {
  const tabs = await chrome.tabs.query({ url: "https://portals.au.edu.pk/*" });
  return tabs[0] || null;
}

function doScan() {
  $("list").innerHTML = "";
  $("status").textContent = "Scanning...";
  portalTab().then((tab) => {
    if (!tab) { $("status").textContent = "Open the QEC portal in a tab first, then Rescan."; return; }
    chrome.tabs.sendMessage(tab.id, { cmd: "scan" }, (res) => {
      if (chrome.runtime.lastError || !res || res.error) {
        $("status").textContent = "Scan failed. Open a QEC page and press Rescan.";
        return;
      }
      state.scanned = res;
      state.scannedOnce = true;
      chrome.storage.local.set({ scanned: res });
      $("status").textContent = "Scan complete.";
      renderReview();
    });
  });
}

function overridesText() {
  return Object.keys(state.itemRatings).map((n) => n + " = " + state.itemRatings[n]).join("\n");
}

async function start() {
  const forms = selectedForms();
  const order = QEC.FORM_ORDER.filter((p) => forms[QEC.FORMS[p].key]);
  if (!order.length) { $("status").textContent = "Pick at least one form first."; return; }
  await chrome.storage.local.set({
    forms,
    rating: $("rating").value,
    autoSubmit: $("autosubmit").checked,
    testOne: $("testone").checked,
    itemRatings: state.itemRatings,
    overridesText: overridesText(),
    running: true,
    used: {},
    submitted: 0,
    runId: Date.now(),
    status: "Starting...",
  });
  const target = QEC.url(order[0]);
  const tab = await portalTab();
  if (tab) await chrome.tabs.update(tab.id, { url: target, active: true });
  else await chrome.tabs.create({ url: target });
  window.close();
}

$("rescan").onclick = () => { state.scannedOnce = false; doScan(); };
$("gh").onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: REPO }); };
