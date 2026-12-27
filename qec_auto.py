import argparse
import os
import re
import shutil
import subprocess
import threading
import time
import sys
from urllib.parse import urlsplit

# Playwright 1.60 does not yet ship ubuntu26.04 browser builds; use 24.04 binaries.
if not os.environ.get("PLAYWRIGHT_HOST_PLATFORM_OVERRIDE") and os.path.isfile("/etc/os-release"):
    with open("/etc/os-release", encoding="utf-8") as f:
        if 'VERSION_ID="26.04"' in f.read():
            os.environ["PLAYWRIGHT_HOST_PLATFORM_OVERRIDE"] = "ubuntu24.04-x64"

from playwright.sync_api import Error as PlaywrightError, sync_playwright

LOGIN_URL = "https://portals.au.edu.pk/QEC/login.aspx"
REG_ID = 'input[id$="_txt_regid" i]:visible, input[id$="_txt_au_regid" i]:visible'
PASSWORD = 'input[type="password"][id$="_txt_password" i]:visible'
CAPTCHA = 'input[id$="_txtCaptcha" i]:visible'
LOCKOUT_PATTERN = (
    r"too many (?:failed |login |sign.in )*attempts|(?:account|login|access|user).{0,35}(?:locked|blocked|temporarily disabled)"
    r"|(?:please wait|try again|retry|log ?in again|next|after|for)\s+(?:in |after |the next )?\d+\s*min"
    r"|already (?:logged in|signed in)|maximum (?:number of )?(?:login )?attempts"
)


class PortalLocked(Exception):
    """The portal explicitly refused further login attempts."""


def _lockout_message(text):
    duration = re.search(r"\b(\d+)\s*min", text, re.I)
    wait = f"{duration.group(1)} minutes" if duration else "the period specified by QEC"
    return f"QEC has restricted sign-in. Wait for {wait} before trying again."


def launch_browser(playwright):
    """Prefer system Chrome; fall back to Playwright-managed Chromium."""
    args = ["--start-maximized", "--disable-quic"]
    if sys.platform.startswith("linux"):
        if os.environ.get("DISPLAY"):
            args.append("--ozone-platform=x11")
        if hasattr(os, "geteuid") and os.geteuid() == 0:
            print(
                "Warning: Running as root can cause Chrome display issues. Prefer running as your normal desktop user.",
                flush=True,
            )
            args.extend(["--no-sandbox", "--disable-gpu", "--disable-gpu-compositing"])

    launch_kwargs = {
        "headless": False,
        "slow_mo": 50,
        "args": args,
    }
    if shutil.which("google-chrome") or shutil.which("google-chrome-stable"):
        try:
            return playwright.chromium.launch(channel="chrome", **launch_kwargs)
        except Exception:
            pass
    return playwright.chromium.launch(**launch_kwargs)


def bring_window_to_front(page):
    """Best-effort attempt to raise the visible browser window above other apps."""
    try:
        page.bring_to_front()
    except Exception:
        pass

    if sys.platform.startswith("linux") and shutil.which("xdotool"):
        try:
            title = (page.title() or "").strip()
            if title:
                res = subprocess.run(
                    ["xdotool", "search", "--onlyvisible", "--name", f"^{re.escape(title)}"],
                    capture_output=True,
                    text=True,
                    timeout=2,
                )
                for win_id in res.stdout.strip().splitlines():
                    subprocess.run(
                        ["xdotool", "windowactivate", win_id],
                        capture_output=True,
                        timeout=2,
                    )
        except Exception:
            pass


def _inspect_auth_state(page):
    """Sample the live URL and controls together, including after ASP.NET postbacks."""
    if getattr(page.context, "qec_restriction", None):
        raise PortalLocked(page.context.qec_restriction)
    state = page.evaluate(r"""lockoutPattern => {
        const path = location.pathname.toLowerCase();
        if (location.origin !== 'https://portals.au.edu.pk' || !path.startsWith('/qec/'))
            return 'external_auth';
        const visible = el => el.getClientRects().length > 0 &&
            getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).opacity !== '0';
        const anyVisible = selector => Array.from(document.querySelectorAll(selector)).some(visible);
        const inputs = Array.from(document.querySelectorAll('input')).filter(visible);
        const body = document.body?.innerText || '';

        const restriction = body.match(new RegExp(lockoutPattern, 'i'));
        if (restriction) return {locked: body.slice(restriction.index, restriction.index + 250)};

        // A session timeout can render login at a survey URL with the menu still present.
        if (anyVisible('input[id$="_txt_regid" i], input[id$="_txt_au_regid" i], input[id$="_txtCaptcha" i], [id$="_btnAccountlogin" i]'))
            return 'login_form';
        if (inputs.some(el => /otp|one-time-code|verification.?code|two.?factor|passcode|authcode|security.?code/i
                .test([el.id, el.name, el.autocomplete, el.placeholder, el.getAttribute('aria-label')].join(' '))) ||
            /two[-\s]?factor|\b2fa\b|\botp\b|verification\s*code|verify\s*your\s*(identity|account|email|phone)|authenticator|one[-\s]?time\s*(code|password|pin)/i.test(body))
            return 'two_factor_prompt';
        if (inputs.some(el => el.type === 'password')) return 'login_form';
        if (document.readyState === 'loading') return 'loading';

        const surveyLinks = Array.from(document.links).filter(a =>
            visible(a) && a.origin === location.origin &&
            /^\/qec\/(student-perfomas|p1|p10|p10a_learning_online_form)\.aspx$/i.test(a.pathname));
        const logout = Array.from(document.querySelectorAll('a, button, input[type="submit"], input[type="button"]'))
            .some(el => visible(el) && /^(log ?out|sign ?out|log ?off)$/i.test((el.innerText || el.value || '').trim()));
        const controls = anyVisible('select[id$="_cmb_courses" i], select[id$="_ddlTeacher" i], [id$="_stdcourselink" i], [id$="_teacherformlink" i], [id$="_p10aOnline" i]');
        const authPath = /login|2fa|mfa|otp|verif|two-?factor|authenticator|challenge|signin|sso|error\.aspx/.test(path);
        if (controls || logout || (surveyLinks.length && (!authPath || /welcome\s*\[/i.test(body) || surveyLinks.length > 1)))
            return 'authenticated';
        return authPath ? 'auth_url' : 'unknown_qec_page';
    }""", LOCKOUT_PATTERN)
    if isinstance(state, dict):
        raise PortalLocked(_lockout_message(state["locked"]))
    return state


def fill_login_credentials(page, username, password):
    """Fill the actual student registration field and verify the browser kept it."""
    reg_id = str(username).strip()
    if not re.fullmatch(r"\d{1,7}", reg_id):
        raise ValueError("Registration ID must contain 1 to 7 digits, as required by the QEC login page.")

    for name, value in (("ddlcampus", "Islamabad"), ("ddlUserType", "Student/Alumni")):
        dropdown = page.locator(f'select[id$="_{name}" i]:visible')
        if dropdown.count() and dropdown.input_value(timeout=1500) != value:
            dropdown.select_option(value=value, timeout=2000)

    reg_field = page.locator(REG_ID)
    password_field = page.locator(PASSWORD)
    reg_field.fill(reg_id, timeout=2000)
    password_field.fill(password, timeout=2000)
    if reg_field.input_value(timeout=1500) != reg_id:
        raise RuntimeError("The QEC login page did not retain the registration ID.")
    print("Registration ID verified in the QEC login field.", flush=True)


def _prepare_login_form(page, credentials):
    """Handle each newly rendered form once, leaving manual edits alone between polls."""
    reg = page.locator(REG_ID)
    password = page.locator(PASSWORD)
    if reg.count() != 1 or password.count() != 1:
        return False
    if (password.evaluate("el => el.__qecPrepared === true", timeout=1000)
            and reg.evaluate("el => el.__qecPrepared === true", timeout=1000)):
        return False

    error = page.locator('[id$="_lblError" i]:visible')
    rejected = error.count() and error.first.inner_text(timeout=1000).strip()
    if rejected:
        print("QEC reported a sign-in error. Check the message on the login form.", flush=True)

    fill_login_credentials(page, *credentials)
    reg.evaluate("el => { el.__qecPrepared = true; }", timeout=1000)
    password.evaluate("el => { el.__qecPrepared = true; }", timeout=1000)
    captcha = page.locator(CAPTCHA)
    if captcha.count():
        print("Enter the CAPTCHA and click Login in the QEC window.", flush=True)
        captcha.first.focus(timeout=1000)
    else:
        print("Check the login details and click Login in the QEC window.", flush=True)
    return True


def _request_login_confirmation(marker="[LOGIN_REQUIRED]"):
    """Read one button click without blocking Playwright's browser events."""
    confirmed = threading.Event()

    def read_click():
        if os.read(sys.stdin.fileno(), 1) == b'1':
            confirmed.set()

    threading.Thread(target=read_click, daemon=True).start()
    print(marker, flush=True)
    return confirmed


def wait_for_manual_login_and_2fa(page, timeout_seconds=300, *, credentials=None, renewing=False,
                                  confirm_login=False):
    """Follow the login tab and any new tabs while manual sign-in is in progress."""
    print(f"Checking QEC sign-in (timeout {timeout_seconds}s)...", flush=True)
    context = page.context
    # An old dashboard in another tab can be stale after the session expires.
    ignored = set(context.pages) - {page} if renewing else set()
    deadline = time.monotonic() + timeout_seconds
    heartbeat = time.monotonic() + 30
    last_status = None
    last_error = None
    since = None
    candidate = None
    confirmation = _request_login_confirmation() if confirm_login else None
    while time.monotonic() < deadline:
        pages = [pg for pg in context.pages if pg not in ignored and not pg.is_closed()]
        if not pages:
            print("QEC browser closed before sign-in completed.", flush=True)
            return None

        inspected = []
        for pg in pages:
            try:
                state = _inspect_auth_state(pg)
                inspected.append((pg, state))
            except PlaywrightError as exc:
                # A navigation may discard the execution context between polls.
                last_error = str(exc).splitlines()[0]

        match = next((pg for pg, state in reversed(inspected) if state == "authenticated"), None)
        if confirmation is not None and confirmation.is_set():
            # A dashboard may have unfamiliar markup. The next survey request
            # uses this browser session and can prompt for sign-in again.
            portal = next((pg for pg, state in reversed(inspected)
                           if state != "external_auth"), None)
            return match or portal or pages[-1]
        now = time.monotonic()
        if match is None:
            candidate = None
        elif match != candidate:
            candidate, since = match, now
        elif now - since >= 1:
            # Auto-advance once the dashboard is stably detected; the manual
            # confirm button stays as a fallback when detection can't tell.
            if confirmation is not None:
                print("[PROMPT_CLOSED]", flush=True)  # dismiss the now-stale confirm button
            return match

        if inspected and candidate is None:
            active, state = next(
                (item for item in reversed(inspected) if item[1] in ("login_form", "two_factor_prompt")),
                inspected[-1],
            )
            path = urlsplit(active.url).path
            status = (active, state, path)
            try:
                if status != last_status:
                    if state == "login_form":
                        print(f"QEC login form detected at {path}.", flush=True)
                        bring_window_to_front(active)
                    elif state in ("two_factor_prompt", "external_auth"):
                        print("Complete verification in the browser window.", flush=True)
                        bring_window_to_front(active)
                    last_status = status
                if credentials and state == "login_form":
                    _prepare_login_form(active, credentials)
            except PlaywrightError as exc:
                last_error = str(exc).splitlines()[0]

        if now >= heartbeat:
            remaining = max(0, int(deadline - now))
            states = ", ".join(f"{urlsplit(pg.url).path} ({state})" for pg, state in inspected)
            if confirmation is not None:
                print(f"Confirm your login in the app to continue. {remaining}s left.", flush=True)
            else:
                print(f"Waiting for QEC sign-in, {remaining}s left. {states}", flush=True)
            if last_error:
                print(f"Browser check interrupted. {last_error}", flush=True)
                last_error = None
            heartbeat = now + 30

        # Keep the sync Playwright dispatcher running during manual navigation.
        try:
            pages[-1].wait_for_timeout(min(250, max(0, (deadline - time.monotonic()) * 1000)))
        except PlaywrightError:
            if not pages[-1].is_closed():
                raise

    print("Timed out waiting for QEC sign-in.", flush=True)
    return None


class SignInRequired(Exception):
    """A survey request returned a login or verification prompt."""


def _requires_sign_in(page):
    return _inspect_auth_state(page) in ("login_form", "auth_url", "two_factor_prompt", "external_auth")


def wait_page_ready(page, timeout=10000):
    """Wait for page load without hanging indefinitely on background analytics scripts."""
    try:
        page.wait_for_load_state("networkidle", timeout=timeout)
    except PlaywrightError:
        page.wait_for_load_state("domcontentloaded", timeout=timeout)

    if _requires_sign_in(page):
        raise SignInRequired()


def goto_with_retry(page, url, retries=2):
    """Navigate to url with a brief retry for transient connection resets."""
    for attempt in range(retries):
        try:
            page.goto(url, wait_until="domcontentloaded")
            return
        except Exception as exc:
            if attempt == retries - 1:
                raise
            print(f"Retrying page load ({url}) after transient error: {exc}", flush=True)
            time.sleep(1.5)


def _open_login_page(page, *, confirm_login, timeout, load_timeout=15000):
    """Recover an unavailable initial document without replaying a login POST."""
    while True:
        print("Opening the QEC login page...", flush=True)
        try:
            response = page.goto(LOGIN_URL, wait_until="commit", timeout=load_timeout)
            if response and response.status == 429:
                raise PortalLocked("QEC is limiting requests. Wait before signing in again.")
            if response and response.status >= 400:
                if response.status < 500:
                    raise SystemExit(f"QEC refused the page request (HTTP {response.status}).")
                raise PlaywrightError(f"HTTP {response.status}")
            # A slow script or image can delay DOMContentLoaded after the form appears.
            page.wait_for_function("""() => document.body && (
                document.querySelector('input[type=password], input[autocomplete=one-time-code]') ||
                (document.readyState !== 'loading' && document.body.innerText.trim().length > 0)
            )""", timeout=load_timeout)
            if _inspect_auth_state(page) == "auth_url" and not page.locator('input[type=password]').count():
                raise PlaywrightError("The login form is missing.")
            return page
        except PlaywrightError as exc:
            if page.is_closed():
                raise SystemExit("The portal window was closed.") from exc
            print(f"QEC did not load. {str(exc).splitlines()[0]}", flush=True)
            if not confirm_login:
                raise
        print("Choose Retry portal in the app to open a fresh tab in this session.", flush=True)
        retry = _request_login_confirmation("[PORTAL_RETRY]")
        deadline = time.monotonic() + timeout
        while not retry.is_set():
            if page.is_closed() or time.monotonic() >= deadline:
                raise SystemExit("Portal recovery ended.")
            page.wait_for_timeout(250)
        # Keep cookies and use a clean GET. Never reload a form submission.
        try:
            state = _inspect_auth_state(page)
        except PlaywrightError:
            state = "unavailable"
        if state in ("authenticated", "login_form", "two_factor_prompt"):
            return page
        replacement = page.context.new_page()
        page.close()
        page = replacement


def _sign_in(page, credentials, timeout, *, renewing=False, confirm_login=False):
    active = wait_for_manual_login_and_2fa(
        page, timeout_seconds=timeout, credentials=credentials, renewing=renewing,
        confirm_login=confirm_login
    )
    if active is None:
        raise SystemExit("QEC sign-in did not complete.")
    if confirm_login:
        print("Login confirmed in the app. Continuing with QEC.", flush=True)
    else:
        print(f"QEC sign-in confirmed at {urlsplit(active.url).path}.", flush=True)
    return active


def _run_section(page, section, credentials, login_timeout, *, confirm_login=False):
    """After sign-in, reload the portal's pending items instead of retrying a click."""
    while True:
        try:
            section(page)
            return page
        except PlaywrightError:
            # A redirect can also happen between the page check and a click.
            if page.is_closed() or not _requires_sign_in(page):
                raise
        except SignInRequired:
            pass
        print("QEC requires sign-in again. Pausing the current section.", flush=True)
        page = _sign_in(page, credentials, login_timeout, renewing=True, confirm_login=confirm_login)


def run_qec_automation(username, password, login_timeout=300, *, confirm_login=False):
    with sync_playwright() as p:
        browser = launch_browser(p)
        context = browser.new_context(no_viewport=True)

        def handle_dialog(dialog):
            if re.search(LOCKOUT_PATTERN, dialog.message, re.I):
                context.qec_restriction = _lockout_message(dialog.message)
            print(f"Portal alert: {dialog.message}", flush=True)
            dialog.accept()

        def handle_response(response):
            if (response.status == 429 and response.request.is_navigation_request()
                    and urlsplit(response.url).hostname == "portals.au.edu.pk"):
                context.qec_restriction = "QEC is limiting requests. Wait before signing in again."

        context.on("response", handle_response)
        context.on("dialog", handle_dialog)
        page = context.new_page()
        credentials = (username, password)
        try:
            page = _open_login_page(page, confirm_login=confirm_login, timeout=login_timeout)
            page = _sign_in(page, credentials, login_timeout, confirm_login=confirm_login)
            for section in (fill_course_eval, fill_teacher_eval, fill_online_learning):
                page = _run_section(page, section, credentials, login_timeout, confirm_login=confirm_login)
            print("All tasks completed!", flush=True)
        except PortalLocked as exc:
            print(str(exc), flush=True)
            print("[PORTAL_LOCKED]", flush=True)
            raise SystemExit(1)
        finally:
            browser.close()


def fill_course_eval(page):
    print("\nStarting: Student Course Evaluation", flush=True)
    goto_with_retry(page, "https://portals.au.edu.pk/QEC/p1.aspx")
    wait_page_ready(page)
    
    while True:
        # Get course options
        options = page.eval_on_selector("#ctl00_ContentPlaceHolder2_cmb_courses", 
            "select => Array.from(select.options).map(o => ({text: o.text, value: o.value}))")
        
        # Filter out "---Select---"
        to_eval = [o for o in options if o["value"] != "0" and "---" not in o["text"]]
        
        if not to_eval:
            print("No more courses left for evaluation.")
            break
            
        target = to_eval[0]
        print(f"Evaluating Course: {target['text']}")
        
        # Select course which triggers PostBack
        page.select_option("#ctl00_ContentPlaceHolder2_cmb_courses", value=target["value"])
        wait_page_ready(page)
        time.sleep(2) # Extra buffer for ASP.NET

        # Fill questions (1-12)
        for i in range(1, 13):
            selector = f"#ctl00_ContentPlaceHolder2_q{i}_1"
            if page.locator(selector).count() > 0:
                page.click(selector)
        
        # Submit
        page.click("#ctl00_ContentPlaceHolder2_btnSave")
        wait_page_ready(page)
        print(f"Submitted: {target['text']}")
        time.sleep(2)

def fill_teacher_eval(page):
    print("\nStarting: Teacher Evaluation", flush=True)
    goto_with_retry(page, "https://portals.au.edu.pk/QEC/p10.aspx")
    wait_page_ready(page)
    
    while True:
        # Teacher Dropdown
        teachers = page.eval_on_selector("#ctl00_ContentPlaceHolder2_ddlTeacher", 
            "select => Array.from(select.options).map(o => ({text: o.text, value: o.value}))")
        
        to_eval_teacher = [t for t in teachers if t["value"] != "0" and "---" not in t["text"]]
        
        if not to_eval_teacher:
            print("No more teachers left for evaluation.")
            break
            
        t_target = to_eval_teacher[0]
        print(f"Evaluating Teacher: {t_target['text']}")
        
        # Select Teacher
        page.select_option("#ctl00_ContentPlaceHolder2_ddlTeacher", value=t_target["value"])
        wait_page_ready(page)
        time.sleep(2)

        # Now check course dropdown (sometimes there's only one, sometimes multiple)
        courses = page.eval_on_selector("#ctl00_ContentPlaceHolder2_ddlCourse", 
            "select => Array.from(select.options).map(o => ({text: o.text, value: o.value}))")
        
        to_eval_course = [c for c in courses if c["value"] != "0" and "---" not in c["text"]]
        
        if not to_eval_course:
            # Maybe it reloaded and teacher disappeared? Or no courses?
            print("No courses found for this teacher.")
            break

        print(f"  Course: {to_eval_course[0]['text']}")
        page.select_option("#ctl00_ContentPlaceHolder2_ddlCourse", value=to_eval_course[0]["value"])
        wait_page_ready(page)
        time.sleep(2)

        # Fill questions (1-16)
        for i in range(1, 17):
            selector = f"#ctl00_ContentPlaceHolder2_q{i}_1"
            if page.locator(selector).count() > 0:
                page.click(selector)
        
        # Comments (q20, q21)
        if page.locator("#ctl00_ContentPlaceHolder2_q20").count() > 0:
            page.fill("#ctl00_ContentPlaceHolder2_q20", "Good")
        if page.locator("#ctl00_ContentPlaceHolder2_q21").count() > 0:
            page.fill("#ctl00_ContentPlaceHolder2_q21", "Excellent")

        # Submit
        page.click("#ctl00_ContentPlaceHolder2_btnSave")
        wait_page_ready(page)
        print(f"Submitted Teacher Eval for: {t_target['text']}")
        time.sleep(2)

def fill_online_learning(page):
    print("\nStarting: Online Learning Feedback", flush=True)
    goto_with_retry(page, "https://portals.au.edu.pk/QEC/p10a_learning_online_form.aspx")
    wait_page_ready(page)
    
    while True:
        # Course Dropdown (Note ContentPlaceHolder1)
        options = page.eval_on_selector("#ctl00_ContentPlaceHolder1_cmb_courses", 
            "select => Array.from(select.options).map(o => ({text: o.text, value: o.value}))")
        
        to_eval = [o for o in options if o["value"] != "0" and "---" not in o["text"]]
        
        if not to_eval:
            print("No more online learning feedback forms left.")
            break
            
        target = to_eval[0]
        print(f"Evaluating Online: {target['text']}")
        
        page.select_option("#ctl00_ContentPlaceHolder1_cmb_courses", value=target["value"])
        wait_page_ready(page)
        time.sleep(2)

        # Questions (1-15)
        for i in range(1, 16):
            selector = f"#ctl00_ContentPlaceHolder1_q{i}_1"
            if page.locator(selector).count() > 0:
                page.click(selector)
        
        # Comment (q20)
        if page.locator("#ctl00_ContentPlaceHolder1_q20").count() > 0:
            page.fill("#ctl00_ContentPlaceHolder1_q20", "N/A")

        # Submit
        page.click("#ctl00_ContentPlaceHolder1_btnSave")
        wait_page_ready(page)
        print(f"Submitted Online Feedback for: {target['text']}")
        time.sleep(2)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="QEC Automation Script")
    parser.add_argument("--username", required=True, help="Portal Registration ID")
    parser.add_argument("--password", required=True, help="Portal Password")
    parser.add_argument("--login-timeout", type=int, default=300, help="Seconds to wait for manual login/2FA")
    parser.add_argument("--confirm-login", action="store_true", help="Wait for the web app's login confirmation")
    args = parser.parse_args()
    
    run_qec_automation(args.username, args.password, login_timeout=args.login_timeout,
                       confirm_login=args.confirm_login)

