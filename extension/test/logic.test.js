// Self-check for the pure helpers (no browser needed): node test/logic.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ctx = { globalThis: {} };
ctx.globalThis = ctx;
vm.createContext(ctx);
["../src/forms.js", "../src/comments.js"].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), "utf8"), ctx);
});
const QEC = ctx.QEC;

let failures = 0;
function ok(name, cond) {
  if (!cond) {
    failures++;
    console.error("FAIL: " + name);
  } else {
    console.log("ok: " + name);
  }
}

// letterSuffix maps the A-D scale to radio suffixes 1-4.
ok("A -> 1", QEC.letterSuffix("A") === 1);
ok("D -> 4", QEC.letterSuffix("D") === 4);
ok("lowercase b -> 2", QEC.letterSuffix("b") === 2);

// chooseNextOption skips the placeholder, zero values, and the skip set.
const opts = [
  { text: "---Select---", value: "0" },
  { text: "Mr. Jalal Shah", value: "X1" },
  { text: "Ms. Sobia Malik", value: "X2" },
];
ok("picks first real option", QEC.chooseNextOption(opts, []).value === "X1");
ok("respects skip set", QEC.chooseNextOption(opts, ["Mr. Jalal Shah"]).value === "X2");
ok("returns null when exhausted", QEC.chooseNextOption([{ text: "---Select---", value: "0" }], []) === null);

// Overrides parse and resolve, with title words ignored in the match.
const ov = QEC.parseOverrides("Jalal Shah = A\nAdnan Bashir : c\nbroken line");
ok("parses two overrides", Object.keys(ov).length === 2);
ok("resolve override hit", QEC.resolveRating("Mr. Muhammad Jalal Shah", ov, "D") === "A");
ok("resolve override normalises letter", QEC.resolveRating("Mr. Adnan Bashir", ov, "D") === "C");
ok("resolve falls back", QEC.resolveRating("Ms. Someone Else", ov, "D") === "D");

// pickComment never repeats until the tier pool is drained, then recycles.
const used = {};
const poolSize = QEC.COMMENTS.strengths.A.length;
const picks = [];
for (let i = 0; i < poolSize; i++) picks.push(QEC.pickComment("strengths", "A", used));
ok("no repeats within one pass", new Set(picks).size === poolSize);
const afterReset = QEC.pickComment("strengths", "A", used);
ok("recycles after exhaustion", typeof afterReset === "string" && afterReset.length > 0);

// Tone separation: an A comment should differ from a D comment pool.
ok(
  "A and D pools are distinct",
  QEC.COMMENTS.strengths.A.every((c) => QEC.COMMENTS.strengths.D.indexOf(c) === -1)
);

// Every comment fits the portal's 100-char boxes, appears once, and each pool
// is big enough that a full run on one grade never repeats.
const all = [];
let tooLong = 0, tooSmall = [];
Object.keys(QEC.COMMENTS).forEach((type) => Object.keys(QEC.COMMENTS[type]).forEach((tier) => {
  const pool = QEC.COMMENTS[type][tier];
  pool.forEach((c) => { all.push(c); if (c.length > 100) tooLong++; });
  if (pool.length < (type === "overall" ? 10 : 18)) tooSmall.push(type + "." + tier);
}));
ok("all comments <= 100 chars", tooLong === 0);
ok("no duplicate comments", new Set(all).size === all.length);
ok("pools large enough (" + (tooSmall.join(", ") || "all") + ")", tooSmall.length === 0);

// No em dashes in any shipped file (user requirement).
const root = path.join(__dirname, "../..");
["extension/src/forms.js", "extension/src/comments.js", "extension/popup.html", "extension/popup.js",
 "docs/index.html", "docs/agent-core.js", "README.md"].forEach((f) => {
  const p = path.join(root, f);
  if (fs.existsSync(p)) ok("no em dashes in " + f, fs.readFileSync(p, "utf8").indexOf("\u2014") === -1);
});

console.log(failures ? "\n" + failures + " test(s) failed." : "\nAll tests passed.");
process.exit(failures ? 1 : 0);
