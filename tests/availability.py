"""RNF-04. Sondeo de la API local de prueba, sin credenciales."""
import json
import time
import urllib.request

start = time.monotonic()
print(time.strftime('%Y-%m-%d %H:%M:%S'), flush=True)
samples = []
for i in range(120):
    time.sleep(max(0, start + i - time.monotonic()))
    before = time.monotonic()
    try:
        with urllib.request.urlopen("http://127.0.0.1:39764/api/health", timeout=1) as res:
            ok = res.status == 200 and json.load(res).get("status") == "UP"
    except (OSError, ValueError):
        ok = False
    elapsed = time.monotonic() - before
    samples.append(ok and elapsed <= 1)
    print(i + 1, round(elapsed * 1000, 2), samples[-1], flush=True)
pct = 100 * sum(samples) / len(samples)
print(sum(samples), len(samples), pct)
raise SystemExit(0 if pct >= 99 else 1)
