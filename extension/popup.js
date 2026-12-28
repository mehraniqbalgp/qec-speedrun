// Popup UI: reads/writes config in chrome.storage, scans the forms, starts/stops.
const REPO = "https://github.com/mehraniqbalgp/Air-University-QEC-Python-Script";
const DEFAULTS = {
  running: false,
  forms: { course: true, teacher: true, online: true },
  rating: "A",
  teacherRatings: {}, // { "full teacher name": "A"|"B"|"C"|"D" }
  scannedTeachers: [],
  scanCounts: { teachers: 0, courses: 0, subjects: 0 },
  autoSubmit: true,
  status: "Idle.",
  submitted: 0,
  runId: 0,
};
const $ = (id) => document.getElementById(id);

QEC.RATINGS.forEach((r) => {
  const o = document.createElement("option");
  o.value = r.letter;
  o.textContent = r.label;
  $("rating").appendChild(o);
});
$("repo").href = REPO;

let teacherRatings = {};

function renderTeachers(names, counts) {
  const box = $("teachers");
  box.innerHTML = "";
  if (counts) {
    $("c-teachers").textContent = counts.teachers;
    $("c-courses").textContent = counts.courses;
    $("c-subjects").textContent = counts.subjects;
    $("counts").hidden = false;
  }
  if (!names || !names.length) return;
  $("scan-hint").textContent = "Leave a teacher on Default to use the rating above.";
  // De-duplicate names for the editor (duplicates share one setting).
  [...new Set(names)].forEach((name) => {
    const row = document.createElement("div");
    row.className = "trow";
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = name;
    label.title = name;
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
    sel.value = teacherRatings[name] || "";
    sel.addEventListener("change", () => {
      if (sel.value) teacherRatings[name] = sel.value;
      else delete teacherRatings[name];
      chrome.storage.local.set({ teacherRatings });
    });
    row.appendChild(label);
    row.appendChild(sel);
    box.appendChild(row);
  });
}

function load(cfg) {
  $("f-course").checked = cfg.forms.course;
  $("f-teacher").checked = cfg.forms.teacher;
  $("f-online").checked = cfg.forms.online;
  $("rating").value = cfg.rating;
  $("autosubmit").checked = cfg.autoSubmit;
  $("status").textContent = cfg.status || "Idle.";
  teacherRatings = cfg.teacherRatings || {};
  if (cfg.scannedTeachers && cfg.scannedTeachers.length) {
    renderTeachers(cfg.scannedTeachers, cfg.scanCounts);
  }
}

chrome.storage.local.get(DEFAULTS, load);
chrome.storage.onChanged.addListener((ch) => {
  if (ch.status) $("status").textContent = ch.status.newValue;
});

async function portalTab() {
  const tabs = await chrome.tabs.query({ url: "https://portals.au.edu.pk/*" });
  return tabs[0] || null;
}

// Overrides string the engine understands ("name = X" per line).
function overridesText() {
  return Object.keys(teacherRatings)
    .map((n) => n + " = " + teacherRatings[n])
    .join("\n");
}

$("scan").addEventListener("click", async () => {
  const tab = await portalTab();
  if (!tab) {
    $("status").textContent = "Open the QEC portal in a tab first, then scan.";
    return;
  }
  $("scan").textContent = "Scanning...";
  $("scan").disabled = true;
  chrome.tabs.sendMessage(tab.id, { cmd: "scan" }, (res) => {
    $("scan").textContent = "Scan QEC forms";
    $("scan").disabled = false;
    if (chrome.runtime.lastError || !res) {
      $("status").textContent = "Scan failed. Open a QEC page (e.g. Teacher Evaluation) and retry.";
      return;
    }
    if (res.error) {
      $("status").textContent = "Scan error: " + res.error;
      return;
    }
    const counts = {
      teachers: res.teachers.length,
      courses: res.courses.length,
      subjects: res.subjects.length,
    };
    chrome.storage.local.set({ scannedTeachers: res.teachers, scanCounts: counts });
    renderTeachers(res.teachers, counts);
    $("status").textContent = "Scan complete.";
  });
});

$("start").addEventListener("click", async () => {
  const forms = { course: $("f-course").checked, teacher: $("f-teacher").checked, online: $("f-online").checked };
  const order = QEC.FORM_ORDER.filter((p) => forms[QEC.FORMS[p].key]);
  if (!order.length) {
    $("status").textContent = "Pick at least one form first.";
    return;
  }
  await chrome.storage.local.set({
    forms,
    rating: $("rating").value,
    autoSubmit: $("autosubmit").checked,
    teacherRatings,
    overridesText: overridesText(),
    running: true,
    used: {},
    submitted: 0,
    runId: Date.now(),
    status: "Starting...",
  });
  const target = "https://portals.au.edu.pk" + order[0];
  const tab = await portalTab();
  if (tab) await chrome.tabs.update(tab.id, { url: target, active: true });
  else await chrome.tabs.create({ url: target });
  window.close();
});

$("stop").addEventListener("click", async () => {
  await chrome.storage.local.set({ running: false, status: "Stopped." });
  $("status").textContent = "Stopped.";
});
