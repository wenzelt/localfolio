import json
import os
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import psycopg

from worker.clock import local_today
from worker.refresh import refresh_intraday

_lock = threading.Lock()


class RefreshHandler(BaseHTTPRequestHandler):
    def _send(self, code: int, payload: dict):
        body = json.dumps(payload).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            self._send(200, {'status': 'ok'})
        else:
            self._send(404, {'error': 'Not found'})

    def do_POST(self):
        if self.path != '/refresh':
            self._send(404, {'error': 'Not found'})
            return

        if not _lock.acquire(blocking=False):
            self._send(409, {'error': 'A refresh is already running.'})
            return

        try:
            with psycopg.connect(os.environ['DATABASE_URL']) as connection:
                summary = refresh_intraday(connection, local_today())
            self._send(200, {'ok': True, 'summary': summary})
        except Exception as error:
            self._send(500, {'ok': False, 'error': str(error)})
        finally:
            _lock.release()


def main():
    port = int(os.environ.get('WORKER_HTTP_PORT', '8081'))
    server = HTTPServer(('0.0.0.0', port), RefreshHandler)
    print(f'Worker refresh server listening on :{port}', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()