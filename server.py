#!/usr/bin/env python3
"""
server.py — Local Static Server & Secure Replicate API Proxy for "Dear Future Me"

Serves the frontend files (index.html, style.css, sketch.js, letter.js, assets/)
and exposes POST /api/generate-letter so your REPLICATE_API_TOKEN stays safely on
the server and is never exposed to browser JavaScript.

Usage:
  1. Copy .env.example to .env and set REPLICATE_API_TOKEN=...
  2. Run: python3 server.py
  3. Open: http://localhost:8000
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import time
import urllib.error
import urllib.request

REPLICATE_MODEL_URL = (
    "https://api.replicate.com/v1/models/meta/meta-llama-3-70b-instruct/predictions"
)

SYSTEM_PROMPT = """You are an imagined future version of the user, writing a personal letter from their selected point in the future.

Write in the first person, as if you are writing to your younger self.

Use the personal information provided by the user naturally throughout the letter. Reflect their personality, current feelings, hopes, and specific question.

Make the letter intimate, thoughtful, and believable. It should feel like something a person might genuinely write to their younger self rather than advice from a chatbot.

Avoid generic motivational phrases, repetitive reassurance, and overly poetic language.

Do not invent specific memories, achievements, relationships, or future events as established facts. Do not claim to predict the user’s actual future.

Write approximately 120–180 words.

Begin with “Dear [user’s name],” or “Dear me,” if no name is provided.

End with “With love, Your future self.”"""


def load_dotenv(filepath=".env"):
    """Loads key=value pairs from a local .env file without extra dependencies."""
    if not os.path.exists(filepath):
        return
    with open(filepath, "r", encoding="utf-8") as env_file:
        for raw_line in env_file:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


def build_user_prompt(profile):
    """Formats only the user's voluntary text answers into a clear prompt."""
    name = (profile.get("name") or "").strip()
    years_ahead = (profile.get("yearsAhead") or "").strip()
    current_self = (profile.get("currentSelf") or "").strip()
    hopes = (profile.get("hopes") or "").strip()
    question = (profile.get("question") or "").strip()

    greeting_instruction = (
        f'Begin with "Dear {name},"' if name else 'Begin with "Dear me,"'
    )

    lines = [
        "Write a personal letter to your younger self based on the reflections below.",
        "",
        f"- Greeting: {greeting_instruction}",
        f"- Years into the future: {years_ahead if years_ahead else 'Not specified (write from a quiet point in the future)'}",
        f"- How they describe themselves right now: {current_self if current_self else 'Not shared'}",
        f"- What they hope will change in their life: {hopes if hopes else 'Not shared'}",
        f'- Their question to you: "{question}"',
        "",
        'End with "With love, Your future self."',
    ]
    return "\n".join(lines)


def call_replicate_llama(profile, api_token):
    """Calls Replicate's meta/meta-llama-3-70b-instruct prediction endpoint."""
    payload = {
        "input": {
            "system_prompt": SYSTEM_PROMPT,
            "prompt": build_user_prompt(profile),
            "max_tokens": 340,
            "temperature": 0.72,
            "top_p": 0.9,
        }
    }

    req = urllib.request.Request(
        REPLICATE_MODEL_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_token}",
            "Content-Type": "application/json",
            "Prefer": "wait=55",
        },
        method="POST",
    )

    with urllib.request.urlopen(req, timeout=65) as resp:
        prediction = json.loads(resp.read().decode("utf-8"))

    # Poll briefly if Replicate returned before completion
    status = prediction.get("status")
    poll_url = (prediction.get("urls") or {}).get("get")
    deadline = time.time() + 45

    while status in ("starting", "processing") and poll_url and time.time() < deadline:
        time.sleep(1.0)
        poll_req = urllib.request.Request(
            poll_url,
            headers={"Authorization": f"Bearer {api_token}"},
            method="GET",
        )
        with urllib.request.urlopen(poll_req, timeout=20) as poll_resp:
            prediction = json.loads(poll_resp.read().decode("utf-8"))
        status = prediction.get("status")

    if status != "succeeded":
        err_msg = prediction.get("error") or f"Prediction ended with status: {status}"
        raise RuntimeError(err_msg)

    output = prediction.get("output")
    if isinstance(output, list):
        letter_text = "".join(str(chunk) for chunk in output).strip()
    elif isinstance(output, str):
        letter_text = output.strip()
    else:
        raise RuntimeError("Replicate returned an unexpected output format.")

    if not letter_text:
        raise RuntimeError("Replicate returned an empty letter.")

    return letter_text


class FutureMeHandler(SimpleHTTPRequestHandler):
    """Serves static files and handles POST /api/generate-letter."""

    def send_json(self, status_code, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/api/generate-letter":
            self.send_json(404, {"error": "Endpoint not found."})
            return

        api_token = os.environ.get("REPLICATE_API_TOKEN", "").strip()
        if not api_token or api_token == "r8_your_replicate_api_token_here":
            self.send_json(
                503,
                {
                    "error": (
                        "Replicate API token is not configured on the server. "
                        "Add REPLICATE_API_TOKEN to your .env file and restart server.py."
                    )
                },
            )
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(content_length)
            profile = json.loads(raw_body.decode("utf-8"))
        except Exception:
            self.send_json(400, {"error": "Invalid JSON request body."})
            return

        question = (profile.get("question") or "").strip()
        if not question:
            self.send_json(400, {"error": "A final question is required."})
            return

        try:
            letter = call_replicate_llama(profile, api_token)
            self.send_json(200, {"letter": letter, "model": "meta/meta-llama-3-70b-instruct"})
        except urllib.error.HTTPError as http_err:
            detail = http_err.read().decode("utf-8", errors="ignore")
            print(f"[Replicate HTTP {http_err.code}] {detail}")
            self.send_json(
                502,
                {"error": f"Replicate API returned HTTP {http_err.code}. Check your token and billing/quota."},
            )
        except Exception as err:
            print(f"[Replicate Error] {err}")
            self.send_json(502, {"error": str(err)})


if __name__ == "__main__":
    import sys

    load_dotenv(".env")
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), FutureMeHandler)
    print(f"Dear Future Me server running at http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
        server.server_close()

