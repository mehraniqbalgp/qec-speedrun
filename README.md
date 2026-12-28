# QEC Speedrun

Fill every Air University **QEC evaluation** in one go, on your phone or your laptop.
Course evaluations, teacher evaluations and online learning feedback, all from one small panel.

**Website and setup: https://mehraniqbalgp.github.io/qec-speedrun/**

Open that link on the device you want to use. It detects your phone or laptop and shows the right steps.

---

## What it does

- Fills all three QEC proformas: **Student Course Evaluation**, **Teacher Evaluation** and **Online Learning Feedback**.
- You pick **one grade for everything** (A Strongly agree, B Agree, C Disagree, D Strongly disagree).
- You can give **any single teacher, course or online subject a different grade**.
- Writes the comment boxes for you. Comments **match the grade** (a B never gets an A comment) and **do not repeat** in a run.
- **Test mode** (on by default) submits just one form and stops, so you can check it first.
- **Dry run** goes through every form and sends nothing.
- Never asks for your password. You sign in to the portal yourself.

## Set it up on your phone

You save QEC Speedrun as a bookmark once. After that it is one tap.

### Android (Chrome)

1. Open **https://mehraniqbalgp.github.io/qec-speedrun/** and tap **Copy code**.
2. Bookmark that page: tap **⋮** at the top right, then the **star**.
3. Tap **Edit** on the message that pops up. Change the name to **speedrun**, paste the code into the **URL** box, and go back to save.
4. Sign in to the QEC portal. Type **speedrun** in the address bar and tap the result with the **star** (the bookmark, not a search).

### iPhone (Safari)

1. Open **https://mehraniqbalgp.github.io/qec-speedrun/** and tap **Copy code**.
2. Tap the **Share** button, then **Add Bookmark**, then **Save**.
3. Open **Bookmarks**, tap **Edit**, then tap the new bookmark. Change the name to **speedrun** and replace the address with the code. Tap **Done**.
4. Sign in to the QEC portal, open **Bookmarks** and tap **speedrun**.

## Set it up on a laptop

### Option 1: bookmark (Chrome, Edge, Brave, Firefox)

1. Show your bookmarks bar: **Ctrl + Shift + B** (on a Mac, **Cmd + Shift + B**).
2. Open the website and **drag** the green **QEC Speedrun** button onto the bar.
3. Sign in to the QEC portal and click the bookmark.

### Option 2: Chrome extension

1. Download this project: [main.zip](https://github.com/mehraniqbalgp/qec-speedrun/archive/refs/heads/main.zip), then unzip it.
2. Open **chrome://extensions** and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the **extension** folder from the unzipped files.
4. Sign in to the QEC portal, then click the QEC Speedrun icon in the toolbar (pin it from the puzzle piece icon).

## Using it

1. Sign in to the QEC portal at `portals.au.edu.pk` and open **Student Proformas**.
2. Tap your bookmark (or click the extension icon). The panel opens.
3. **Step 1:** choose which forms to fill and your grade.
4. **Step 2:** optional. Your teachers, courses and online subjects are listed. Give any of them a different grade.
5. **Step 3:** leave **Test mode** on and start. Only one form is sent. Check it on the portal.
6. Open the panel again, turn **Test mode** off and start again to send the rest.

## Questions

**Nothing happens when I tap the bookmark.**
Make sure you are on `portals.au.edu.pk` and signed in. On Android, type the bookmark name in the address bar and tap the bookmark itself, not a search result. If you pasted the code into the bookmark, check that the address starts with `javascript:`.

**Does it need my password?**
No. You sign in yourself. QEC Speedrun only works inside that signed-in tab and your answers go only to the portal.

**Can I check before anything is sent?**
Yes. Turn on **Dry run** in step 3. It goes through your forms without sending anything. **Test mode** sends only one form.

**Is this made by Air University?**
No. It is an independent student project, not run by Air University or the QEC office. Your grades are yours to choose, so use it honestly.

---

## For developers

```
docs/                  the website (GitHub Pages / Cloudflare Pages serve this folder)
  index.html           the single page site
  site.css, tokens.css, base.css
  agent-core.js        the panel the bookmarklet opens (source)
  agent.js             built bundle the bookmarklet loads (do not edit)
  qec-lib.js           built bundle for the site's live preview (do not edit)
extension/             the Chrome extension (Manifest V3)
  popup.html, popup.js the 3-step popup
  src/forms.js         form map and helpers, shared with the bookmarklet
  src/comments.js      comment pools and the no-repeat picker, shared too
  src/content.js       fills and submits on the QEC pages
  src/inject.js        silences the portal's alert/confirm boxes during a run
  test/logic.test.js   self-checks
build.js               rebuilds docs/agent.js and docs/qec-lib.js
```

After editing `extension/src/forms.js`, `extension/src/comments.js` or `docs/agent-core.js`:

```bash
node build.js
```

Run the checks:

```bash
node extension/test/logic.test.js
```

### How the bookmarklet works

The bookmark is a short `javascript:` link. On the portal it loads `agent.js` from wherever the website is hosted, and the panel then reads and submits the proformas with ordinary requests from your own signed-in tab (the same requests the portal's own dropdowns and Submit button make). The link is built by the page from its own address, so it keeps working on any host.

### Hosting your own copy

- **GitHub Pages:** Settings, Pages, deploy from branch `main`, folder `/docs`.
- **Cloudflare Pages:** connect the repo, leave the build command empty, set the output directory to `docs`.

Then share your own site link. Bookmarks people saved from it load the panel from your host.
