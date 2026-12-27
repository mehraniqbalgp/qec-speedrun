import subprocess
import uuid
import threading
import sys
import re
from flask import Flask, render_template, request, jsonify, Response

app = Flask(__name__)

# Store running tasks and their output queues
tasks = {}
tasks_lock = threading.Lock()
PROMPTS = {'[LOGIN_REQUIRED]': 'confirm-login', '[PORTAL_RETRY]': 'retry-portal'}

def enqueue_output(task):
    """Keep the current prompt and a short history so a refresh can rejoin the run."""
    proc = task['process']
    with proc.stdout as out:
        for raw in out:
            line = raw.decode('utf-8', errors='replace').rstrip()
            with task['lock']:
                if line in PROMPTS:
                    task['waiting'] = line
                else:
                    if line in ('[PORTAL_LOCKED]', '[PROMPT_CLOSED]'):
                        task['waiting'] = None
                    task['lines'].append(line)
                task['lock'].notify_all()
    proc.wait()
    with task['lock']:
        proc.stdin.close()
        task['waiting'] = None
        task['lines'].append('[PROCESS_COMPLETED]' if proc.returncode == 0 else '[PROCESS_FAILED]')
        task['lock'].notify_all()


@app.route('/')
def index():
    return render_template('index.html')

@app.route('/submit', methods=['POST'])
def submit():
    username = (request.form.get('username') or '').strip()
    password = request.form.get('password')
    
    if not username or not password:
        return jsonify({"status": "error", "message": "Username and password are required!"}), 400
    if not re.fullmatch(r'\d{1,7}', username):
        return jsonify({"status": "error", "message": "Registration ID must contain 1 to 7 digits."}), 400

    with tasks_lock:
        for task in tasks.values():
            if task['username'] == username and task['process'].poll() is None:
                return jsonify(message="A run is already open for this ID. Continue in the original tab."), 409
        task_id = str(uuid.uuid4())
        try:
            proc = subprocess.Popen(
                [sys.executable, '-u', 'qec_auto.py', '--username', username, '--password', password,
                 '--confirm-login'],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
            )
        except OSError as exc:
            return jsonify(status="error", message=str(exc)), 500

        task = {'process': proc, 'username': username, 'lines': [], 'waiting': None,
                'lock': threading.Condition()}
        tasks[task_id] = task
        threading.Thread(target=enqueue_output, args=(task,), daemon=True).start()
    return jsonify(status="success", task_id=task_id)


@app.post('/confirm-login/<task_id>', defaults={'action': 'confirm-login'})
@app.post('/retry-portal/<task_id>', defaults={'action': 'retry-portal'})
def confirm_login(task_id, action):
    task = tasks.get(task_id)
    if task is None:
        return jsonify(message="This session has ended."), 404
    with task['lock']:
        proc = task['process']
        if proc.poll() is not None:
            return jsonify(message="This session has ended."), 410
        if PROMPTS.get(task['waiting']) != action:
            return jsonify(message="That step has already ended."), 409
        try:
            proc.stdin.write(b'1')
            proc.stdin.flush()
        except (OSError, ValueError):
            return jsonify(message="This session has ended."), 410
        task['waiting'] = None
        task['lines'].append('[PROMPT_CLOSED]')
        task['lock'].notify_all()
    return jsonify(status="success")


@app.route('/stream/<task_id>')
def stream(task_id):
    task = tasks.get(task_id)
    if task is None:
        return Response("data: [SESSION_ENDED]\n\n", mimetype="text/event-stream")

    def generate():
        index = 0
        prompt = None
        while True:
            with task['lock']:
                task['lock'].wait_for(lambda: index < len(task['lines']) or prompt != task['waiting'])
                lines = task['lines'][index:]
                index += len(lines)
                if '[PROMPT_CLOSED]' in lines:
                    prompt = None
                if prompt != task['waiting']:
                    prompt = task['waiting']
                    if prompt:
                        lines.append(prompt)
            for line in lines:
                if line in ('[PROCESS_COMPLETED]', '[PROCESS_FAILED]'):
                    with tasks_lock:
                        tasks.pop(task_id, None)
                    yield f"data: {line}\n\n"
                    return
                yield f"data: {line}\n\n"

    return Response(generate(), mimetype='text/event-stream')

if __name__ == '__main__':
    # Run the app without Werkzeug reloader so background tasks aren't disrupted
    app.run(host='0.0.0.0', port=5000, debug=True, use_reloader=False)

