# QEC Auto-Filler (Air University)

A small Chrome/Edge extension that fills and submits your Air University **QEC
evaluation proformas** (Student Course Evaluation, Teacher Evaluation, and
Online Learning Feedback) in your own, already logged-in browser tab.

It runs entirely in your browser. Your registration number and password are
never typed by the extension and never leave your computer. You sign in
yourself, the extension just fills the forms.

---

## What it does

- Fills every pending proforma across the three form types.
- Picks a rating (A to D) that you choose.
- Writes a **different, randomly chosen comment for each form**, and the comment
  tone matches the rating (a "B" never gets an "A"-level glowing comment).
- Lets you set a **different grade for a specific teacher** (for example Jalal
  Shah = A, everyone else = B).
- Has a **Scan** button that lists all your teachers, courses and subjects so you
  can see what is pending and set per-teacher grades.

The QEC scale, as shown on the live form:

> **A: Strongly Agree** &nbsp; **B: Agree** &nbsp; **C: Disagree** &nbsp; **D: Strongly Disagree**

So **A is the best** rating and **D is the worst**.

---

## Install (simple steps)

You only need to do this once.

1. **Download this project.** On the GitHub page, click the green **Code**
   button, then **Download ZIP**. Unzip it somewhere you can find again (for
   example your Desktop).
2. Open Google Chrome (or Microsoft Edge) and go to **chrome://extensions**
   (type it in the address bar and press Enter).
3. Turn on **Developer mode** (switch in the top-right corner).
4. Click **Load unpacked**.
5. Select the **`extension`** folder inside the project you unzipped.
6. Done. A new icon appears near the address bar (click the puzzle-piece icon to
   pin it so it is always visible).

---

## How to use it

1. Open the QEC portal and **sign in yourself**, then open **Student Proformas**
   (any of the evaluation pages).
2. Click the **QEC Auto-Filler** icon.
3. (Optional) Click **Scan QEC forms** to list your teachers and pending counts.
4. Tick the forms you want filled, choose a **default rating**, and set a
   different grade for any teacher if you like.
5. Choose whether to **submit automatically** (on) or just fill one form for you
   to check first (off).
6. Click **Start**. It walks through each pending form, filling and submitting,
   until none are left.

If something looks off, click **Stop** at any time and finish by hand.

---

## Options explained

| Option | What it does |
|---|---|
| **Forms to fill** | Which of the three proforma types to run. |
| **Default rating** | The A to D grade used for every question (A = best). |
| **Scan QEC forms** | Lists your teachers/courses/subjects (read-only, submits nothing). |
| **Per-teacher grade** | After scanning, pick a different grade for any teacher. |
| **Submit automatically** | On: fills and submits each form. Off: fills one form so you can review, then press Start again. |

---

## Important

- This **submits real evaluations** to the live QEC portal. Check your ratings
  before pressing Start. Submitted forms cannot be undone from here.
- Evaluations are anonymous to teachers but tied to your account on the
  university's side, exactly as when you fill them by hand.
- Confirm the scale direction on your own screen the first time (A should be the
  leftmost "Strongly Agree").

---

## Phones

Browser extensions do not run on Chrome/Safari on phones, so this extension is
**desktop only** (Windows, macOS, Linux). A phone-friendly bookmarklet version
is possible and can be added later.

---

## For developers

Shared logic lives in `extension/src/forms.js` and `extension/src/comments.js`
and has a self-check:

```bash
cd extension
node test/logic.test.js
```

Files:

- `extension/manifest.json` — extension manifest (Manifest V3).
- `extension/popup.html` / `popup.js` — the control panel.
- `extension/src/content.js` — drives the QEC pages across ASP.NET reloads.
- `extension/src/inject.js` — suppresses blocking "Saved" popups while running.
- `extension/src/forms.js` — form specs and pure helpers.
- `extension/src/comments.js` — comment pools and the non-repeating picker.
