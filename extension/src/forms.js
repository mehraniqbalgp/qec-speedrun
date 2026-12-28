// Shared form specifications + pure helpers.
// Loaded both as a content script (attaches to window.QEC) and in Node tests.
(function (root) {
  const QEC = (root.QEC = root.QEC || {});

  // Verified live against portals.au.edu.pk/QEC on 2026-12-28.
  // Scale: radio suffix _1=A (Strongly Agree, best) ... _4=D (Strongly Disagree, worst).
  QEC.FORMS = {
    "/qec/p1.aspx": {
      key: "course",
      label: "Student Course Evaluation",
      cph: "ContentPlaceHolder2",
      dropdowns: ["cmb_courses"],
      ratings: 8,
      open: [
        { id: "q9", type: "strengths" },
        { id: "q10", type: "improvement" },
        { id: "q11", type: "yesno" },
      ],
    },
    "/qec/p10.aspx": {
      key: "teacher",
      label: "Teacher Evaluation",
      cph: "ContentPlaceHolder2",
      // Picking the teacher auto-selects its single course via postback.
      dropdowns: ["ddlTeacher"],
      teacher: true,
      ratings: 13,
      open: [
        { id: "q14", type: "strengths" },
        { id: "q15", type: "improvement" },
        { id: "q16", type: "yesno" },
      ],
    },
    "/qec/p10a_learning_online_form.aspx": {
      key: "online",
      label: "Online Learning Feedback",
      cph: "ContentPlaceHolder1",
      dropdowns: ["cmb_courses"],
      ratings: 15,
      open: [{ id: "q20", type: "overall" }],
    },
  };

  // Fixed order the engine walks enabled forms in.
  QEC.FORM_ORDER = ["/qec/p1.aspx", "/qec/p10.aspx", "/qec/p10a_learning_online_form.aspx"];

  // Keys are lowercase for lookup; requests use the portal's own "/QEC/" casing,
  // since browsers match cookie paths case-sensitively.
  QEC.url = function (path) {
    return "https://portals.au.edu.pk" + path.replace(/^\/qec\//, "/QEC/");
  };

  QEC.RATINGS = [
    { letter: "A", name: "Strongly agree", label: "A: Strongly agree (best)" },
    { letter: "B", name: "Agree", label: "B: Agree" },
    { letter: "C", name: "Disagree", label: "C: Disagree" },
    { letter: "D", name: "Strongly disagree", label: "D: Strongly disagree (worst)" },
  ];

  // Letter -> radio id suffix (q{n}_{suffix}). _0 is the empty "Select".
  QEC.letterSuffix = function (letter) {
    return { A: 1, B: 2, C: 3, D: 4 }[String(letter).toUpperCase()] || 1;
  };

  // First real dropdown option (skips "---Select---", value 0/empty, and skipSet by text).
  QEC.chooseNextOption = function (options, skipSet) {
    skipSet = skipSet || [];
    return (
      options.find(function (o) {
        const text = (o.text || "").trim();
        return (
          o.value &&
          o.value !== "0" &&
          !/^-*\s*select/i.test(text) &&
          skipSet.indexOf(text) === -1
        );
      }) || null
    );
  };

  // Match a teacher name against override keys; strips common titles so
  // "Mr. Muhammad Jalal Shah" matches an override keyed "jalal shah".
  QEC.resolveRating = function (teacherName, overrides, fallback) {
    if (teacherName && overrides) {
      const name = teacherName.toLowerCase();
      for (const key in overrides) {
        if (key && name.indexOf(key) !== -1) return overrides[key];
      }
    }
    return fallback;
  };

  // Parse the popup's overrides textarea ("Jalal Shah = A" per line) into a map.
  QEC.parseOverrides = function (text) {
    const map = {};
    (text || "").split(/\n/).forEach(function (line) {
      const m = line.match(/^\s*(.+?)\s*[=:]\s*([ABCD])\s*$/i);
      if (m) map[m[1].toLowerCase()] = m[2].toUpperCase();
    });
    return map;
  };
})(typeof window !== "undefined" ? window : globalThis);
