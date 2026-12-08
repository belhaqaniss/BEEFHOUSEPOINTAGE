import argparse
import hmac
import json
import os
import threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from engine import Engine

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--port",type=int,default=8010);parser.add_argument("--adapter");args=parser.parse_args()
    secret=os.environ.get("TELEGRAM_LLM_LOCAL_TOKEN","")
    if not secret:raise ValueError("Définir TELEGRAM_LLM_LOCAL_TOKEN dans le processus Python et le backend")
    engine=Engine(args.adapter);lock=threading.Lock()
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def reply(self,status,value):
            raw=json.dumps(value,ensure_ascii=False).encode();self.send_response(status);self.send_header("Content-Type","application/json; charset=utf-8");self.send_header("Content-Length",str(len(raw)));self.end_headers();self.wfile.write(raw)
        def do_POST(self):
            self.connection.settimeout(15)
            if self.path!="/interpret":return self.reply(404,{"error":"Not found"})
            if not hmac.compare_digest(self.headers.get("Authorization",""),"Bearer "+secret):return self.reply(401,{"error":"Unauthorized"})
            try:
                size=int(self.headers.get("Content-Length","0"))
                if size<=0 or size>50000:return self.reply(400,{"error":"Invalid payload size"})
                payload=json.loads(self.rfile.read(size))
                if not isinstance(payload.get("input"),str) or not isinstance(payload.get("instructions"),str) or len(payload["input"])>3000:return self.reply(400,{"error":"Invalid input"})
            except (ValueError,TypeError,TimeoutError):return self.reply(400,{"error":"Invalid JSON"})
            if not lock.acquire(blocking=False):return self.reply(429,{"error":"Model busy"})
            try:
                plan=engine.interpret(payload["instructions"],payload["input"])
                self.reply(200,{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":json.dumps(plan,ensure_ascii=False)}]}]})
            except Exception:
                self.reply(422,{"error":"Model output invalid; no action executed"})
            finally:lock.release()
    print(f"Local interpreter on http://127.0.0.1:{args.port}/interpret",flush=True)
    ThreadingHTTPServer(("127.0.0.1",args.port),Handler).serve_forever()

if __name__=="__main__":main()
