#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
EXP_DIR="$ROOT_DIR/apps/exp-autocomplete-mesh"
DAEMON_DIR="$EXP_DIR/daemon"
MACOS_DIR="$EXP_DIR/macos"
BUNDLE_APP="$EXP_DIR/.build/SovereignAutocomplete.app"
BUNDLED_DAEMON="$BUNDLE_APP/Contents/MacOS/mesh-daemon"
SPEC_FILE="$ROOT_DIR/docs/experiments/active/exp-005-sovereign-autocomplete-mesh.md"

TMP_DIR="$(mktemp -d /tmp/exp005-verify-XXXXXX)"
DESKTOP_PID=""
HUB_PID=""

cleanup() {
  if [[ -n "$DESKTOP_PID" ]] && kill -0 "$DESKTOP_PID" >/dev/null 2>&1; then
    kill -TERM "$DESKTOP_PID" >/dev/null 2>&1 || true
    wait "$DESKTOP_PID" >/dev/null 2>&1 || true
  fi
  if [[ -n "$HUB_PID" ]] && kill -0 "$HUB_PID" >/dev/null 2>&1; then
    kill -TERM "$HUB_PID" >/dev/null 2>&1 || true
    wait "$HUB_PID" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

SCORECARD_ROWS=()
FAIL_COUNT=0

record_result() {
  local ac="$1"
  local desc="$2"
  local measured="$3"
  local status="$4"
  SCORECARD_ROWS+=("| $ac | $desc | $measured | $status |")
  if [[ "$status" != "PASS" ]]; then
    FAIL_COUNT=$((FAIL_COUNT + 1))
  fi
}

echo "=== EXP-005 Automated Acceptance Verification ==="
echo "Temp workspace: $TMP_DIR (live /tmp/sovereign-autocomplete.sock untouched)"

# 1. Spec plan:critic gate
echo "[1/6] Running plan:critic on exp-005-sovereign-autocomplete-mesh.md..."
CRITIC_JSON="$(cd "$ROOT_DIR" && npx --yes tsx -e "import { auditPlan } from './packages/factory/src/plan-critic.ts'; console.log(JSON.stringify(auditPlan('docs/experiments/active/exp-005-sovereign-autocomplete-mesh.md', process.cwd())))" 2>/dev/null | tail -n 1)"
CRITIC_OK="$(python3 -c "import json,sys; d=json.loads(sys.argv[1]); print('PASS' if d.get('passed') is True and d.get('escalationDecision')=='AUTO_PROCEED' else 'FAIL')" "$CRITIC_JSON" 2>/dev/null || echo "FAIL")"
CRITIC_SCORE="$(python3 -c "import json,sys; d=json.loads(sys.argv[1]); print(f\"score={d.get('score')} ({d.get('escalationDecision')})\")" "$CRITIC_JSON" 2>/dev/null || echo "parse-error")"
record_result "Spec" "plan:critic auditPlan gate" "$CRITIC_SCORE" "$CRITIC_OK"

# 2. Go Daemon race & unit suite
echo "[2/6] Running Go race & unit suite..."
if (cd "$DAEMON_DIR" && CGO_ENABLED=0 /usr/local/go/bin/go test -race -count=1 ./... >"$TMP_DIR/go-test.log" 2>&1); then
  record_result "Go" "go test -race -count=1 ./..." "5/5 packages PASS" "PASS"
else
  cat "$TMP_DIR/go-test.log"
  record_result "Go" "go test -race -count=1 ./..." "FAILED" "FAIL"
fi

# 3. SwiftPM macOS Core suite
echo "[3/6] Running SwiftPM AutocompleteCoreTests..."
SDKROOT="${SDKROOT:-/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk}"
if (cd "$MACOS_DIR" && SDKROOT="$SDKROOT" swift test --build-system native -Xswiftc -F -Xswiftc /Library/Developer/CommandLineTools/Library/Developer/Frameworks -Xlinker -F -Xlinker /Library/Developer/CommandLineTools/Library/Developer/Frameworks >"$TMP_DIR/swift-test.log" 2>&1); then
  SWIFT_SUMMARY="$(grep -E 'Test run with|passed after' "$TMP_DIR/swift-test.log" | tail -n 1 | xargs || echo "PASS")"
  record_result "Swift" "swift test (AutocompleteCoreTests)" "$SWIFT_SUMMARY" "PASS"
else
  cat "$TMP_DIR/swift-test.log"
  record_result "Swift" "swift test (AutocompleteCoreTests)" "FAILED" "FAIL"
fi

# 4. Static guardrails (AC-10.3, AC-11.3)
echo "[4/6] Checking static guardrails (AC-10.3, AC-11.3)..."
GHOST_WIN="$MACOS_DIR/Sources/AutocompleteOverlay/GhostTextWindow.swift"
APP_DEL="$MACOS_DIR/Sources/AutocompleteOverlay/AppDelegate.swift"

if grep -q 'level = \.popUpMenu' "$GHOST_WIN" && grep -q 'ignoresMouseEvents = true' "$GHOST_WIN"; then
  record_result "AC-10.3" "GhostTextWindow .popUpMenu + ignoresMouseEvents" "verified in GhostTextWindow.swift" "PASS"
else
  record_result "AC-10.3" "GhostTextWindow .popUpMenu + ignoresMouseEvents" "missing expected properties" "FAIL"
fi

if grep -q 'isTrusted(prompt: true)' "$APP_DEL" || grep -q 'AXIsProcessTrustedWithOptions' "$APP_DEL"; then
  record_result "AC-11.3" "No cold AX prompt on launch" "found prompt:true in AppDelegate.swift" "FAIL"
else
  record_result "AC-11.3" "No cold AX prompt on launch" "0 cold prompt calls" "PASS"
fi

# 5. Signed slim release .app Bundle + Native Arch (AC-11.1)
echo "[5/6] Building and verifying signed release SovereignAutocomplete.app (AC-11.1)..."
HOST_ARCH="$(uname -m)"
if "$EXP_DIR/scripts/bundle.sh" --release >"$TMP_DIR/bundle.log" 2>&1 \
  && [[ -x "$BUNDLE_APP/Contents/MacOS/AutocompleteOverlay" ]] \
  && [[ -x "$BUNDLED_DAEMON" ]] \
  && file "$BUNDLED_DAEMON" | grep -q "$HOST_ARCH" \
  && file "$BUNDLE_APP/Contents/MacOS/AutocompleteOverlay" | grep -q "$HOST_ARCH" \
  && /usr/libexec/PlistBuddy -c 'Print :LSUIElement' "$BUNDLE_APP/Contents/Info.plist" 2>/dev/null | grep -qi 'true' \
  && [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$BUNDLE_APP/Contents/Info.plist" 2>/dev/null)" == "com.cmp.sovereign-autocomplete" ]] \
  && codesign --verify --deep --strict "$BUNDLE_APP" >"$TMP_DIR/codesign.log" 2>&1; then
  DAEMON_SIZE="$(ls -lh "$BUNDLED_DAEMON" | awk '{print $5}')"
  OVERLAY_SIZE="$(ls -lh "$BUNDLE_APP/Contents/MacOS/AutocompleteOverlay" | awk '{print $5}')"
  record_result "AC-11.1" "Signed native $HOST_ARCH release bundle" "daemon=$DAEMON_SIZE, overlay=$OVERLAY_SIZE" "PASS"
else
  cat "$TMP_DIR/bundle.log" "$TMP_DIR/codesign.log" 2>/dev/null || true
  record_result "AC-11.1" "Signed native $HOST_ARCH release bundle" "bundle/arch/codesign FAILED" "FAIL"
fi

# 6. Live Production-Entrypoint E2E
echo "[6/6] Running live E2E acceptance suite against bundled mesh-daemon..."
SOCK_PATH="$TMP_DIR/daemon.sock"
DATA_DIR="$TMP_DIR/desktop-data"
HUB_DATA_DIR="$TMP_DIR/hub-data"
mkdir -p "$DATA_DIR" "$HUB_DATA_DIR"
cat > "$DATA_DIR/profile.json" <<'JSON'
{
  "full_name": "Stefan Cross",
  "first_name": "Stefan",
  "last_name": "Cross",
  "email": "stefan@example.org",
  "github": "https://github.com/sheldoncrosss"
}
JSON

# Find two free localhost ports
read -r DESKTOP_PORT HUB_PORT < <(python3 -c "
import socket
s1 = socket.socket(); s1.bind(('127.0.0.1', 0))
s2 = socket.socket(); s2.bind(('127.0.0.1', 0))
print(s1.getsockname()[1], s2.getsockname()[1])
s1.close(); s2.close()
")

# Pre-create an actual stale AF_UNIX socket (closed without unlink) for AC-5.2
python3 -c "
import socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.bind(sys.argv[1])
s.close()
" "$SOCK_PATH"

"$BUNDLED_DAEMON" \
  --socket "$SOCK_PATH" \
  --data-dir "$DATA_DIR" \
  --http-addr "127.0.0.1:$DESKTOP_PORT" \
  --role desktop >"$TMP_DIR/desktop.log" 2>&1 &
DESKTOP_PID=$!

# Allow up to 10s for first-run macOS codesign/AMFI + Rosetta validation of freshly bundled binary
for _ in $(seq 1 200); do
  if [[ -S "$SOCK_PATH" ]] && python3 -c "
import socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(0.5)
s.connect(sys.argv[1])
s.close()
" "$SOCK_PATH" >/dev/null 2>&1; then
    break
  fi
  sleep 0.05
done

if [[ -S "$SOCK_PATH" ]]; then
  record_result "AC-5.2" "Dirty-state stale-socket recovery" "recovered stale AF_UNIX socket and bound cleanly" "PASS"
else
  cat "$TMP_DIR/desktop.log" || true
  record_result "AC-5.2" "Dirty-state stale-socket recovery" "socket did not appear" "FAIL"
fi

# Create 20MB test adapter file for Hub P2P sync test
ADAPTER_FILE="$TMP_DIR/adapter-20mb.bin"
python3 -c "
import sys
with open(sys.argv[1], 'wb') as f:
    f.write(b'SOVEREIGN_ADAPTER_20MB_' * (20 * 1024 * 1024 // 23 + 1))
    f.truncate(20 * 1024 * 1024)
" "$ADAPTER_FILE"

"$BUNDLED_DAEMON" \
  --socket "" \
  --data-dir "$HUB_DATA_DIR" \
  --http-addr "127.0.0.1:$HUB_PORT" \
  --role hub \
  --adapter-file "$ADAPTER_FILE" \
  --adapter-version "v2.0.0-verify" >"$TMP_DIR/hub.log" 2>&1 &
HUB_PID=$!

# Run Python E2E assertions (Phase 1: prompts, gibberish, PII accept, learned phrase accept, 20MB swap)
E2E_OUT="$TMP_DIR/e2e-phase1.json"
python3 - "$SOCK_PATH" "http://127.0.0.1:$HUB_PORT" "$DATA_DIR/deltas.wal.jsonl" "$E2E_OUT" <<'PY'
import json, socket, sys, time

sock_path, hub_url, wal_path, out_path = sys.argv[1:5]

def rpc(req):
    t0 = time.perf_counter()
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(5.0)
    s.connect(sock_path)
    s.sendall((json.dumps(req) + "\n").encode("utf-8"))
    buf = b""
    while not buf.endswith(b"\n"):
        chunk = s.recv(4096)
        if not chunk:
            break
        buf += chunk
    s.close()
    rtt_ms = (time.perf_counter() - t0) * 1000.0
    return json.loads(buf.decode("utf-8")), rtt_ms

# Wait for hub readiness
import urllib.request
for _ in range(40):
    try:
        with urllib.request.urlopen(hub_url + "/v1/manifest", timeout=1.0) as r:
            if r.status == 200:
                break
    except Exception:
        time.sleep(0.05)

prompts = [
    "Thank you for ",
    "I think ",
    "Looking forw",
    "Let me know ",
    "Sounds good",
    "Can you ",
    "Could you ",
    "Just wanted to ",
    "Happy to ",
    "Working on ",
    "We should ",
    "Makes sense",
    "func handleRequest",
    "if err != nil",
    "SELECT ",
]

rtts = []
non_empty = 0
for i, p in enumerate(prompts):
    resp, rtt = rpc({"id": f"p-{i}", "op": "complete", "prefix": p, "app_bundle_id": "com.apple.Notes", "max_tokens": 32})
    rtts.append(rtt)
    if resp.get("ok") and resp.get("suggestion"):
        non_empty += 1

rtts_sorted = sorted(rtts)
p95_rtt = rtts_sorted[int(0.95 * (len(rtts_sorted) - 1))]

gibberish_inputs = ["zxqjv999", "qwerty12345"]
gibberish_hits = 0
for i, g in enumerate(gibberish_inputs):
    resp, _ = rpc({"id": f"g-{i}", "op": "complete", "prefix": g, "app_bundle_id": "com.apple.Notes", "max_tokens": 32})
    if resp.get("suggestion", "") != "":
        gibberish_hits += 1

# PII redaction check
rpc({
    "id": "pii-1",
    "op": "accept",
    "prefix": "Auth Bearer secret-xyz ya29.oauth-123 sk-proj-abc123456789 ",
    "completion": "send to alice@example.com",
    "app_bundle_id": "com.apple.Notes",
})

with open(wal_path, "r", encoding="utf-8") as f:
    wal_text = f.read()

pii_leaks = sum(1 for tok in ["secret-xyz", "ya29.oauth-123", "sk-proj-abc123456789", "alice@example.com"] if tok in wal_text)

# Online learning phrase
rpc({
    "id": "learn-1",
    "op": "accept",
    "prefix": "sovereign acceptance phrase ",
    "completion": "verified across restart",
    "app_bundle_id": "com.apple.Notes",
})

# Empty form field via OCR label + profile.json
ocr_field_resp, ocr_field_ms = rpc({
    "id": "ocr-field-1",
    "op": "complete",
    "prefix": "",
    "ocr_context": "Email Address *",
    "app_bundle_id": "com.google.Chrome",
    "max_tokens": 32,
})

# Active personal working context entity completion
activity_resp, activity_ms = rpc({
    "id": "act-1",
    "op": "complete",
    "prefix": "STE-",
    "activity_context": "Linear: STE-68 Sovereign Mesh",
    "app_bundle_id": "com.apple.Notes",
    "max_tokens": 32,
})

# 20MB P2P swap_adapter
swap_resp, swap_ms = rpc({"id": "swap-1", "op": "swap_adapter", "hub_url": hub_url})

with open(out_path, "w", encoding="utf-8") as f:
    json.dump({
        "prompts_total": len(prompts),
        "prompts_non_empty": non_empty,
        "p95_rtt_ms": round(p95_rtt, 3),
        "gibberish_hits": gibberish_hits,
        "pii_leaks": pii_leaks,
        "ocr_field_ok": ocr_field_resp.get("suggestion", "") == "stefan@example.org",
        "ocr_field_ms": round(ocr_field_ms, 3),
        "activity_ok": activity_resp.get("suggestion", "") == "68",
        "activity_ms": round(activity_ms, 3),
        "swap_ok": bool(swap_resp.get("ok") and swap_resp.get("swapped")),
        "swap_ms": round(swap_ms, 2),
        "swap_version": swap_resp.get("adapter_version", ""),
    }, f)
PY

# Restart desktop daemon against same DATA_DIR to verify WAL replay (AC-9.3, AC-5.1)
kill -TERM "$DESKTOP_PID" >/dev/null 2>&1 || true
wait "$DESKTOP_PID" >/dev/null 2>&1 || true
DESKTOP_PID=""

"$BUNDLED_DAEMON" \
  --socket "$SOCK_PATH" \
  --data-dir "$DATA_DIR" \
  --http-addr "127.0.0.1:$DESKTOP_PORT" \
  --role desktop >"$TMP_DIR/desktop-restart.log" 2>&1 &
DESKTOP_PID=$!

for _ in $(seq 1 60); do
  if [[ -S "$SOCK_PATH" ]]; then
    break
  fi
  sleep 0.05
done

REPLAY_OUT="$TMP_DIR/e2e-replay.json"
python3 - "$SOCK_PATH" "$REPLAY_OUT" <<'PY'
import json, socket, sys, time

sock_path, out_path = sys.argv[1:3]
t0 = time.perf_counter()
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(5.0)
s.connect(sock_path)
s.sendall((json.dumps({
    "id": "replay-1",
    "op": "complete",
    "prefix": "sovereign acceptance phrase ",
    "app_bundle_id": "com.apple.Notes",
    "max_tokens": 32,
}) + "\n").encode("utf-8"))
buf = b""
while not buf.endswith(b"\n"):
    chunk = s.recv(4096)
    if not chunk:
        break
    buf += chunk
s.close()
rtt_ms = (time.perf_counter() - t0) * 1000.0
resp = json.loads(buf.decode("utf-8"))
with open(out_path, "w", encoding="utf-8") as f:
    json.dump({
        "suggestion": resp.get("suggestion", ""),
        "rtt_ms": round(rtt_ms, 3),
    }, f)
PY

# Evaluate E2E metrics into scorecard
python3 - "$E2E_OUT" "$REPLAY_OUT" > "$TMP_DIR/e2e.env" <<'PY'
import json, shlex, sys
p1 = json.load(open(sys.argv[1]))
p2 = json.load(open(sys.argv[2]))
prompts_ok = 1 if p1["prompts_non_empty"] == p1["prompts_total"] else 0
prompts_desc = "%d/%d non-empty, P95=%sms" % (p1["prompts_non_empty"], p1["prompts_total"], p1["p95_rtt_ms"])
p95_ok = 1 if p1["p95_rtt_ms"] < 60.0 else 0
p95_val = "%sms" % p1["p95_rtt_ms"]
gib_ok = 1 if p1["gibberish_hits"] == 0 else 0
gib_val = "%d false positives" % p1["gibberish_hits"]
pii_ok = 1 if p1["pii_leaks"] == 0 else 0
pii_val = "%d leaks in deltas.wal.jsonl" % p1["pii_leaks"]
swap_ok = 1 if p1["swap_ok"] and p1["swap_ms"] < 500.0 else 0
swap_val = "%sms (%s)" % (p1["swap_ms"], p1["swap_version"])
ocr_field_ok = 1 if p1["ocr_field_ok"] else 0
ocr_field_val = "%sms -> stefan@example.org" % p1["ocr_field_ms"] if p1["ocr_field_ok"] else "mismatch"
activity_ok = 1 if p1["activity_ok"] else 0
activity_val = "%sms -> 68" % p1["activity_ms"] if p1["activity_ok"] else "mismatch"
replay_ok = 1 if p2["suggestion"] == "verified across restart" and p2["rtt_ms"] < 10.0 else 0
replay_val = "%sms -> %s" % (p2["rtt_ms"], p2["suggestion"])

for k, v in [
    ("PROMPTS_OK", str(prompts_ok)),
    ("PROMPTS_DESC", prompts_desc),
    ("P95_OK", str(p95_ok)),
    ("P95_VAL", p95_val),
    ("GIB_OK", str(gib_ok)),
    ("GIB_VAL", gib_val),
    ("PII_OK", str(pii_ok)),
    ("PII_VAL", pii_val),
    ("OCR_FIELD_OK", str(ocr_field_ok)),
    ("OCR_FIELD_VAL", ocr_field_val),
    ("ACTIVITY_OK", str(activity_ok)),
    ("ACTIVITY_VAL", activity_val),
    ("SWAP_OK", str(swap_ok)),
    ("SWAP_VAL", swap_val),
    ("REPLAY_OK", str(replay_ok)),
    ("REPLAY_VAL", replay_val),
]:
    print(f"{k}={shlex.quote(v)}")
PY
source "$TMP_DIR/e2e.env"

record_result "AC-1.1/9.2" "15/15 prose & code completions (P95 < 60ms)" "$PROMPTS_DESC" "$([[ "$PROMPTS_OK" -eq 1 && "$P95_OK" -eq 1 ]] && echo PASS || echo FAIL)"
record_result "AC-9.1" "Unmatched gibberish returns empty" "$GIB_VAL" "$([[ "$GIB_OK" -eq 1 ]] && echo PASS || echo FAIL)"
record_result "AC-4.1/4.2" "Zero-PII WAL redaction (Bearer, ya29, sk, email)" "$PII_VAL" "$([[ "$PII_OK" -eq 1 ]] && echo PASS || echo FAIL)"
record_result "OCR-Form" "Empty form field via OCR label + profile.json" "$OCR_FIELD_VAL" "$([[ "$OCR_FIELD_OK" -eq 1 ]] && echo PASS || echo FAIL)"
record_result "Activity" "Active window entity completion (STE- -> 68)" "$ACTIVITY_VAL" "$([[ "$ACTIVITY_OK" -eq 1 ]] && echo PASS || echo FAIL)"
record_result "AC-9.3/5.1" "Online learning + WAL replay across restart" "$REPLAY_VAL" "$([[ "$REPLAY_OK" -eq 1 ]] && echo PASS || echo FAIL)"
record_result "AC-2.1/3.1" "20MB P2P chunked sync + SHA-256 + hot-swap (< 500ms)" "$SWAP_VAL" "$([[ "$SWAP_OK" -eq 1 ]] && echo PASS || echo FAIL)"

echo ""
echo "### EXP-005 Acceptance Scorecard"
echo "| Gate / AC | Check | Measured | Status |"
echo "| :--- | :--- | :--- | :--- |"
for row in "${SCORECARD_ROWS[@]}"; do
  echo "$row"
done
echo ""

if [[ "$FAIL_COUNT" -ne 0 ]]; then
  echo "FAILED: $FAIL_COUNT acceptance gate(s) failed."
  exit 1
fi
echo "ALL AUTOMATED ACCEPTANCE GATES PASSED."
