#!/usr/bin/env bash
# ONE way to build every Pages deploy (P1 15 Oct): code from <code_sha> + the newest data/ on main at deploy time. A deploy that waits in the
# shared `pages` group and is replaced by a newer one loses nothing: the newer one carries the same tested code and newer data.
#   snapshot.sh <site_dir> <code_sha> [--rollback]
# Refuses (exit 1): data older than live (no_regress), derivs failing the publish guard, or code that is neither live nor a descendant of
# live and of which live is not a descendant (divergent history). If live build.json code_sha is a descendant of <code_sha> (the usual
# case: CI has deployed newer code, pages-tested has not moved yet), the snapshot uses live's code, not the older tag, and continues.
# --rollback allows going back to an older tested code commit only; data still never goes backwards.
# Writes <site_dir>/build.json {code_sha, data_sha, built}. Env (tests): LIVE_BUILD = local build.json instead of SITE_URL/build.json.
set -euo pipefail
dir=$1; code=$2; mode=${3:-}; here="$(cd "$(dirname "$0")" && pwd)"
[ -n "$code" ] || { echo "::error::snapshot: no code sha"; exit 1; }
git fetch -q origin main; data=$(git rev-parse FETCH_HEAD)
git cat-file -e "$code^{commit}" 2>/dev/null || git fetch -q origin "$code" || { echo "::error::snapshot: code commit $code not found"; exit 1; }
# Live code check BEFORE archiving, so a pages-tested lag behind a newer live deploy can switch $code to live.
# 7 Dec (run 47761402038): CI had already deployed a1c28eb; pages-tested was still cc7b211; the data run refused and the site
# went stale. Safer than moving the tag at deploy time: pages-tested still moves only after a green live smoke (rollback can
# restore it). If live's code_sha is a descendant of the requested (tested) sha, publish that live code + newest data instead.
if [ -n "${LIVE_BUILD:-}" ]; then lb=$(cat "$LIVE_BUILD" 2>/dev/null || true); else lb=$(curl -sf "${SITE_URL:-https://atenra-tech.github.io/rp-terminal/}build.json?v=$(date +%s)" || true); fi
lc=$(printf '%s' "$lb" | python3 -c "import json,sys;print(json.load(sys.stdin).get('code_sha') or '')" 2>/dev/null || true)
if [ -z "$lc" ]; then echo "::warning::live has no build.json code_sha (first snapshot deploy); code age not checked"
elif [ "$lc" = "$code" ]; then :
elif git merge-base --is-ancestor "$lc" "$code" 2>/dev/null; then :
elif [ "$mode" = --rollback ]; then echo "rollback: code goes back from live ${lc:0:7} to tested ${code:0:7} (allowed for rollback only)"
elif git cat-file -e "$lc^{commit}" 2>/dev/null || git fetch -q origin "$lc" 2>/dev/null; then
  if git merge-base --is-ancestor "$code" "$lc" 2>/dev/null; then
    echo "pages-tested ${code:0:7} is an ancestor of live ${lc:0:7}: publishing live code so a data run never ships older than what is already live (CI deploy can precede the pages-tested tag move)"
    code=$lc
  else
    echo "::error::refusing to publish: code ${code:0:7} is older than (or not a descendant of) live code ${lc:0:7}"; exit 1
  fi
else
  echo "::error::refusing to publish: code ${code:0:7} is older than (or not a descendant of) live code ${lc:0:7}"; exit 1
fi
rm -rf "$dir"; mkdir -p "$dir"
# 10 Dec: shared/ (desk-validate.js, banned-words.json) and desk/ (cards.json, img/) are what the Post tab loads at runtime; each is listed only when the code commit has it (older tested commits and rollbacks do not)
git archive "$code" -- index.html manifest.webmanifest icons $(git cat-file -e "$code:sw.js" 2>/dev/null && echo sw.js) $(git cat-file -e "$code:README.md" 2>/dev/null && echo README.md) $(for p in shared desk; do git cat-file -e "$code:$p" 2>/dev/null && echo "$p"; done) | tar -x -C "$dir"
git archive "$data" -- data | tar -x -C "$dir"
python3 -c "import json,sys,datetime as d;json.dump({'code_sha':sys.argv[1],'data_sha':sys.argv[2],'built':d.datetime.now(d.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')},open(sys.argv[3],'w'))" "$code" "$data" "$dir/build.json"
echo "snapshot: code ${code:0:7} + data/ from main ${data:0:7}"
if [ "$mode" = --rollback ]; then python3 "$here/no_regress.py" newest "$dir"; fi
python3 "$here/no_regress.py" check "$dir"
git show "$data:data/derivs.json" > "$dir/.main-derivs.json"; python3 "$here/publish_guard.py" "$dir/data/derivs.json" "$dir/.main-derivs.json"; rm -f "$dir/.main-derivs.json"
# overlapping hours must also be identical to what LIVE serves now (a published closed hour never changes).
# 16 Oct: live derivs.json unreadable -> retry 3x with backoff, then HOLD: publish nothing and fail loudly (the next scheduled run deploys).
if [ "$mode" = --rollback ]; then echo "rollback: live overlap check skipped (live is the failed deploy)"
else
  got=; for i in 1 2 3; do
    if [ -n "${LIVE_DERIVS:-}" ]; then cp "$LIVE_DERIVS" "$dir/.live-derivs.json" 2>/dev/null || true; else curl -sf --max-time 30 "${SITE_URL:-https://atenra-tech.github.io/rp-terminal/}data/derivs.json?v=$(date +%s)" -o "$dir/.live-derivs.json" || true; fi
    if python3 -c "import json,sys;json.load(open(sys.argv[1]))['assets']" "$dir/.live-derivs.json" 2>/dev/null; then got=1; break; fi
    echo "live derivs.json unreadable (attempt $i/3)"; [ $i -lt 3 ] && sleep $(( i * ${SNAP_RETRY_SLEEP:-10} ))
  done
  if [ -z "$got" ]; then rm -rf "$dir"; echo "::error title=Publish HELD::live derivs.json unreadable after 3 attempts: overlap-with-live cannot be checked, so NOTHING is published. The next scheduled run will deploy."; exit 1; fi
  python3 "$here/publish_guard.py" "$dir/data/derivs.json" "$dir/.live-derivs.json" --ref live
fi
rm -f "$dir/.live-derivs.json"
