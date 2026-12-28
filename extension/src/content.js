// Runs on every QEC page load. Reads config from chrome.storage and drives the
// current form one step per load: select next item -> (ASP.NET postback reloads)
// -> fill answers -> submit -> (reload) -> repeat, then move to the next form.
(function () {
  const QEC = window.QEC;
  const DEFAULTS = {
    running: false,
    forms: { course: true, teacher: true, online: true },
    rating: "A",
    overridesText: "",
    autoSubmit: true,
    used: {},
    status: "Idle.",
    submitted: 0,
    runId: 0,
  };

  const path = location.pathname.toLowerCase();
  const form = QEC.FORMS[path];

  // Read-only scan: fetch each proforma and list its dropdown entries.
  async function scan() {
    async function opts(url, sel) {
      const r = await fetch(location.origin + url, { credentials: "include" });
      const doc = new DOMParser().parseFromString(await r.text(), "text/html");
      const s = doc.querySelector(sel);
      return s
        ? Array.prototype.map
            .call(s.options, (o) => o.text.trim())
            .filter((t) => t && !/^-*\s*select/i.test(t))
        : [];
    }
    return {
      teachers: await opts("/QEC/p10.aspx", "#ctl00_ContentPlaceHolder2_ddlTeacher"),
      courses: await opts("/QEC/p1.aspx", "#ctl00_ContentPlaceHolder2_cmb_courses"),
      subjects: await opts("/QEC/p10a_learning_online_form.aspx", "#ctl00_ContentPlaceHolder1_cmb_courses"),
    };
  }
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg && msg.cmd === "scan") {
      scan().then(reply).catch((e) => reply({ error: String(e && e.message) }));
      return true; // async response
    }
  });

  function id(cph, name) {
    return document.getElementById("ctl00_" + cph + "_" + name);
  }
  function setStatus(cfg, msg) {
    cfg.status = msg;
    chrome.storage.local.set({ status: msg });
  }
  function fire(el, type) {
    el.dispatchEvent(new Event(type, { bubbles: true }));
  }

  // Stop re-running forever if a step produces the same page state repeatedly.
  function guard(signature) {
    const prev = JSON.parse(sessionStorage.getItem("qecGuard") || "null");
    const count = prev && prev.sig === signature ? prev.count + 1 : 1;
    sessionStorage.setItem("qecGuard", JSON.stringify({ sig: signature, count: count }));
    return count;
  }

  function realSelected(sel) {
    if (!sel || !sel.value || sel.value === "0") return false;
    const text = (sel.selectedOptions[0] && sel.selectedOptions[0].text) || "";
    return !/^-*\s*select/i.test(text.trim());
  }

  function optionList(sel) {
    return Array.prototype.map.call(sel.options, function (o) {
      return { text: o.text, value: o.value };
    });
  }

  function advance(cfg) {
    const order = QEC.FORM_ORDER.filter(function (p) {
      return cfg.forms[QEC.FORMS[p].key];
    });
    const i = order.indexOf(path);
    const next = order[i + 1];
    if (next) {
      setStatus(cfg, "Finished " + form.label + ". Moving on...");
      location.href = "https://portals.au.edu.pk" + next;
    } else {
      chrome.storage.local.set({ running: false });
      localStorage.setItem("qecRunning", "0");
      setStatus(cfg, "All done. " + cfg.submitted + " forms submitted this run.");
    }
  }

  function fillAndSubmit(cfg) {
    let tier = cfg.rating;
    if (form.teacher) {
      const teacher = sessionStorage.getItem("qecTeacher") || "";
      tier = QEC.resolveRating(teacher, QEC.parseOverrides(cfg.overridesText), cfg.rating);
    }
    const suffix = QEC.letterSuffix(tier);

    for (let i = 1; i <= form.ratings; i++) {
      const r = id(form.cph, "q" + i + "_" + suffix);
      if (r) {
        r.checked = true;
        fire(r, "click");
        fire(r, "change");
      }
    }
    form.open.forEach(function (o) {
      const t = id(form.cph, o.id);
      if (t) {
        const text = QEC.pickComment(o.type, tier, cfg.used);
        const max = t.maxLength > 0 ? t.maxLength : 1000;
        t.value = text.slice(0, max);
        fire(t, "input");
        fire(t, "change");
      }
    });
    chrome.storage.local.set({ used: cfg.used });

    if (!cfg.autoSubmit) {
      chrome.storage.local.set({ running: false });
      localStorage.setItem("qecRunning", "0");
      setStatus(cfg, "Filled one form (" + tier + "). Review it and submit manually, then Start again.");
      return;
    }
    const save = id(form.cph, "btnSave");
    if (save) {
      cfg.submitted += 1;
      chrome.storage.local.set({ submitted: cfg.submitted });
      setStatus(cfg, "Submitting form #" + cfg.submitted + " (" + tier + ")...");
      save.click();
    }
  }

  function step(cfg) {
    const sel = id(form.cph, form.dropdowns[0]);
    if (!sel) {
      setStatus(cfg, "Could not find the form dropdown. Are you on the right QEC page?");
      return;
    }

    if (!realSelected(sel)) {
      const skip = JSON.parse(sessionStorage.getItem("qecSkip") || "[]");
      const next = QEC.chooseNextOption(optionList(sel), skip);
      if (!next) return advance(cfg);
      if (guard("select:" + sel.id) > 4) {
        chrome.storage.local.set({ running: false });
        return setStatus(cfg, "Stopped: a dropdown selection isn't sticking. Please finish this one by hand.");
      }
      if (form.teacher) sessionStorage.setItem("qecTeacher", next.text.trim());
      sel.value = next.value;
      fire(sel, "change"); // triggers the ASP.NET postback + reload
      return;
    }

    // A real item is selected; the rating questions should be present now.
    if (!id(form.cph, "q1_1")) {
      // Selected item has no form (rare). Skip it and reload a fresh page.
      if (form.teacher) {
        const skip = JSON.parse(sessionStorage.getItem("qecSkip") || "[]");
        const t = sessionStorage.getItem("qecTeacher");
        if (t && skip.indexOf(t) === -1) skip.push(t);
        sessionStorage.setItem("qecSkip", JSON.stringify(skip));
      }
      if (guard("noform:" + path) > 3) {
        chrome.storage.local.set({ running: false });
        return setStatus(cfg, "Stopped: the questions aren't loading for a selected item.");
      }
      location.href = "https://portals.au.edu.pk" + path;
      return;
    }
    fillAndSubmit(cfg);
  }

  chrome.storage.local.get(DEFAULTS, function (cfg) {
    localStorage.setItem("qecRunning", cfg.running ? "1" : "0");
    if (!cfg.running) return;
    // A new run (new runId) clears this tab's per-run session memory.
    if (sessionStorage.getItem("qecRunId") !== String(cfg.runId)) {
      sessionStorage.removeItem("qecGuard");
      sessionStorage.removeItem("qecSkip");
      sessionStorage.removeItem("qecTeacher");
      sessionStorage.setItem("qecRunId", String(cfg.runId));
    }
    if (!form) {
      setStatus(cfg, "Open a QEC proforma page (Course, Teacher, or Online) to run.");
      return;
    }
    if (!cfg.forms[form.key]) return advance(cfg);
    // Small delay lets any late-loading ASP.NET script settle before we act.
    setTimeout(function () {
      try {
        step(cfg);
      } catch (e) {
        chrome.storage.local.set({ running: false });
        setStatus(cfg, "Stopped on an error: " + (e && e.message));
      }
    }, 600);
  });
})();
