import json
import os
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote


PROJECT_ROOT = Path(__file__).resolve().parent
DASHBOARD_DIRECTORY = PROJECT_ROOT / "product_release_dashboard"
LOG_DIRECTORY = PROJECT_ROOT / "logs"
LOG_FILE = LOG_DIRECTORY / "application.jsonl"
HOST = os.getenv("APP_HOST", "127.0.0.1")
PORT = int(os.getenv("APP_PORT", "8080"))


LOG_DIRECTORY.mkdir(parents=True, exist_ok=True)


def utc_now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def append_log(record):
    record = dict(record)
    record.setdefault("timestamp", utc_now())
    record.setdefault("service", "product-release-dashboard")
    record.setdefault("environment", os.getenv("APP_ENVIRONMENT", "local"))
    record.setdefault("severity", "INFO")

    with LOG_FILE.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(record, ensure_ascii=False) + "\n")


class DashboardHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DASHBOARD_DIRECTORY), **kwargs)

    def do_POST(self):
        if unquote(self.path) != "/api/logs":
            self.send_error(404)
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            append_log(payload)
            body = json.dumps({"accepted": True}).encode("utf-8")
            self.send_response(202)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (json.JSONDecodeError, ValueError) as exc:
            body = json.dumps({"accepted": False, "error": str(exc)}).encode("utf-8")
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def do_GET(self):
        if unquote(self.path) in ("/api/release/edit", "/api/release/delete"):
            exception = (
                "ServiceUnavailableException"
                if self.path == "/api/release/edit"
                else "DeleteOperationUnavailableException"
            )
            append_log({
                "timestamp": utc_now(),
                "severity": "ERROR",
                "service": "product-release-dashboard",
                "environment": os.getenv("APP_ENVIRONMENT", "local"),
                "host": "server",
                "message": f"{self.path} failed with HTTP 503",
                "eventType": "api_failure",
                "endpoint": unquote(self.path),
                "statusCode": 503,
                "exception": exception,
            })
            body = json.dumps({"error": "Service temporarily unavailable"}).encode("utf-8")
            self.send_response(503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        super().do_GET()

    def log_message(self, format, *args):
        append_log({
            "severity": "INFO",
            "host": "server",
            "message": format % args,
            "eventType": "http_access",
        })


if __name__ == "__main__":
    class ReusableThreadingHTTPServer(ThreadingHTTPServer):
        allow_reuse_address = True

    candidates = [PORT, 8081, 8090, 4173, 18080]
    seen = set()
    server = None

    for candidate in candidates:
        if candidate in seen:
            continue
        seen.add(candidate)
        try:
            server = ReusableThreadingHTTPServer((HOST, candidate), DashboardHandler)
            PORT = candidate
            break
        except PermissionError:
            continue
        except OSError as exc:
            if getattr(exc, "winerror", None) in (10013, 10048):
                continue
            raise

    if server is None:
        raise RuntimeError("No usable local port found. Tried ports: " + ", ".join(map(str, seen)))

    append_log({
        "severity": "INFO",
        "host": "server",
        "message": "Local dashboard server started",
        "eventType": "server_start",
        "baseUrl": f"http://{HOST}:{PORT}",
    })
    print(f"Serving product_release_dashboard at http://{HOST}:{PORT}")
    print(f"Writing logs to {LOG_FILE}")
    server.serve_forever()
