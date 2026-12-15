#!/usr/bin/env python3
"""P1 (15 Oct) proof, local and hermetic: three Pages deploys started at once (CI code deploy, data publish, data publish) through ONE `pages`
group that keeps one running + one pending run (a newer pending run cancels the older pending one). Every ordering and every dropped run is
replayed against a local origin with the real .github/scripts/snapshot.sh + tested_sha.sh. Checks: live ends on the newest TESTED code and the
newest data/ on main; an untested code commit on main never ships through a data publish; a data publish whose pages-tested sha is an ancestor of live uses live code (does not refuse)."""
import itertools, json, os, shutil, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); F = []
def ok(c, n, x=''):
    print(("PASS " if c else "FAIL ") + n + ("" if c else f" :: {str(x)[:600]}"))
    if not c: F.append(n)
def sh(*a, cwd=None, env=None, check=True):
    r = subprocess.run(a, cwd=cwd, env=env, capture_output=True, text=True)
    if check and r.returncode: raise RuntimeError(f"{a}: {r.stdout}{r.stderr}")
    return r
DESK_FILES = {"shared/desk-validate.js": b"/* v */", "shared/banned-words.json": b"{}", "desk/cards.json": b"{}", "desk/img/c.png": b"\x89PNG"}
def scenario(order, drop):
    T = tempfile.mkdtemp(); org, wk, live = f"{T}/origin.git", f"{T}/wk", f"{T}/live"
    sh("git", "init", "-q", "--bare", org); sh("git", "clone", "-q", org, wk)
    g = lambda *a: sh("git", "-c", "user.name=t", "-c", "user.email=t@t", *a, cwd=wk).stdout.strip()
    os.makedirs(f"{wk}/data"); os.makedirs(f"{wk}/icons"); os.makedirs(f"{wk}/.github"); shutil.copytree(f"{ROOT}/.github/scripts", f"{wk}/.github/scripts")
    open(f"{wk}/icons/i.txt", "w").write("i"); open(f"{wk}/manifest.webmanifest", "w").write("{}")
    for rel, body in DESK_FILES.items(): os.makedirs(os.path.dirname(f"{wk}/{rel}"), exist_ok=True); open(f"{wk}/{rel}", "wb").write(body)  # Post tab runtime files (10 Dec)
    shutil.copy(f"{ROOT}/data/derivs.json", f"{wk}/data/derivs.json")
    R = json.load(open(f"{ROOT}/data/_runs.json")); json.dump(R, open(f"{wk}/data/_runs.json", "w")); mac = {"updated": "2026-10-15T06:00:00Z"}
    def data(ts): json.dump({"updated": ts}, open(f"{wk}/data/market.json", "w")); json.dump(mac, open(f"{wk}/data/macro.json", "w")); g("add", "-A"); g("commit", "-qm", "data " + ts); g("push", "-q", "origin", "HEAD:main"); return g("rev-parse", "HEAD")
    def code(v): open(f"{wk}/index.html", "w").write(f"<html>{v}</html>"); g("add", "-A"); g("commit", "-qm", "code " + v); g("push", "-q", "origin", "HEAD:main"); return g("rev-parse", "HEAD")
    A = code("A tested"); data("2026-10-15T10:00:00Z"); g("push", "-q", "origin", f"{A}:refs/tags/pages-tested")
    env = dict(os.environ, LIVE_BUILD=f"{live}/build.json", LIVE_DERIVS=f"{live}/data/derivs.json", LIVE_RUNS=f"{live}/data/_runs.json", LIVE_MARKET=f"{live}/data/market.json", LIVE_MACRO=f"{live}/data/macro.json", GITHUB_REPOSITORY="", SNAP_RETRY_SLEEP="0")
    def deploy(code_sha, extra=()):
        site = f"{T}/site"; r = sh("bash", ".github/scripts/snapshot.sh", site, code_sha, *extra, cwd=wk, env=env, check=False)
        if r.returncode == 0: shutil.rmtree(live, ignore_errors=True); shutil.copytree(site, live)
        return r
    os.makedirs(f"{live}/data"); [shutil.copy(f"{wk}/data/{f}", f"{live}/data/{f}") for f in ("derivs.json", "_runs.json", "market.json", "macro.json")]  # live already serves this data
    assert deploy(A).returncode == 0
    C = code("C passed test"); data("2026-10-15T11:00:00Z")   # CI for C is at its deploy job
    U = code("U untested"); D2 = data("2026-10-15T12:00:00Z")  # U: CI still in `test`; newest data after it
    tested = lambda: sh("bash", ".github/scripts/tested_sha.sh", cwd=wk, env=env).stdout.strip()
    jobs = {"code": lambda: deploy(C), "data1": lambda: deploy(tested()), "data2": lambda: deploy(tested())}
    # pages group: first in `order` runs; the 2nd waits; the 3rd replaces the waiting one (cancelled) -> `drop` must be order[1]
    run = [j for j in order if j != drop]; log, shipped = [], []
    for j in run:
        r = jobs[j](); log.append((j, r.returncode, (r.stdout + r.stderr).strip().splitlines()[-1:] ))
        if r.returncode == 0: shipped.append(json.load(open(f"{live}/build.json"))["code_sha"])
        if j == "code" and r.returncode == 0: g("push", "-q", "-f", "origin", f"{C}:refs/tags/pages-tested")  # live smoke green -> promote C
    # the next scheduled data publish (15 min later) after the burst
    r = deploy(tested()); log.append(("next data", r.returncode, (r.stdout + r.stderr).strip().splitlines()[-1:]))
    if r.returncode == 0: shipped.append(json.load(open(f"{live}/build.json"))["code_sha"])
    b = json.load(open(f"{live}/build.json")); mk = json.load(open(f"{live}/data/market.json"))["updated"]
    newest_tested = C if drop != "code" else A
    desk_live = all(open(f"{live}/{rel}", "rb").read() == body for rel, body in DESK_FILES.items())  # 10 Dec: shared/ and desk/ reach every published site
    res = dict(desk_live=desk_live, order=order, drop=drop, log=log, final_code=b["code_sha"][:7], want=newest_tested[:7], data=mk, untested_shipped=U in shipped)
    # 7 Dec: a data publish of older pages-tested A while live is already C (descendant) uses C, it does not refuse
    old = deploy(A) if b["code_sha"] == C else None
    res["old_used_live"] = None if old is None else (old.returncode == 0 and json.load(open(f"{live}/build.json"))["code_sha"] == C and "publishing live code" in (old.stdout + old.stderr))
    shutil.rmtree(T, ignore_errors=True); return res
# static: both deploy paths that archive code list shared and desk (only when the commit has them, so older tested commits and rollbacks still build)
SNAP = open(f"{ROOT}/.github/scripts/snapshot.sh").read(); DY = open(f"{ROOT}/.github/workflows/data.yml").read()
ok('for p in shared desk; do git cat-file -e "$code:$p"' in SNAP, "snapshot.sh archives shared/ and desk/ when the code commit has them")
ok('for p in shared desk; do git cat-file -e "$code:$p"' in DY and "tar -x -C _site" in DY, "data.yml rollback archives shared/ and desk/ when the tested commit has them")
# a code commit WITHOUT shared/ and desk/ (an older tested commit, or a rollback to one) still builds, and publishes neither
T0 = tempfile.mkdtemp(); o0, w0 = f"{T0}/o.git", f"{T0}/wk"; sh("git", "init", "-q", "--bare", o0); sh("git", "clone", "-q", o0, w0)
g0 = lambda *a: sh("git", "-c", "user.name=t", "-c", "user.email=t@t", *a, cwd=w0).stdout.strip()
os.makedirs(f"{w0}/data"); os.makedirs(f"{w0}/icons"); shutil.copytree(f"{ROOT}/.github/scripts", f"{w0}/.github/scripts"); open(f"{w0}/icons/i.txt", "w").write("i"); open(f"{w0}/manifest.webmanifest", "w").write("{}"); open(f"{w0}/index.html", "w").write("<html>old</html>")
shutil.copy(f"{ROOT}/data/derivs.json", f"{w0}/data/derivs.json"); shutil.copy(f"{ROOT}/data/_runs.json", f"{w0}/data/_runs.json"); json.dump({"updated": "2026-10-15T10:00:00Z"}, open(f"{w0}/data/market.json", "w")); json.dump({"updated": "2026-10-15T06:00:00Z"}, open(f"{w0}/data/macro.json", "w"))
g0("add", "-A"); g0("commit", "-qm", "old code"); g0("push", "-q", "origin", "HEAD:main"); c0 = g0("rev-parse", "HEAD")
e0 = dict(os.environ, GITHUB_REPOSITORY="", SNAP_RETRY_SLEEP="0", LIVE_BUILD=f"{T0}/none.json", LIVE_DERIVS=f"{ROOT}/data/derivs.json", LIVE_RUNS=f"{ROOT}/data/_runs.json", LIVE_MARKET=f"{w0}/data/market.json", LIVE_MACRO=f"{w0}/data/macro.json")
r0 = sh("bash", ".github/scripts/snapshot.sh", f"{T0}/site", c0, cwd=w0, env=e0, check=False)
ok(r0.returncode == 0 and os.path.exists(f"{T0}/site/index.html") and not os.path.exists(f"{T0}/site/desk") and not os.path.exists(f"{T0}/site/shared"), "code commit without shared/ and desk/ still builds and publishes neither", (r0.stdout + r0.stderr)[-500:])
shutil.rmtree(T0, ignore_errors=True)
for order in itertools.permutations(["code", "data1", "data2"]):
    r = scenario(list(order), order[1])
    lab = f"start {'+'.join(order)}, {order[1]} dropped (pending replaced)"
    ok(r["final_code"] == r["want"] and r["data"] == "2026-10-15T12:00:00Z" and not r["untested_shipped"], f"{lab}: live = newest tested code {r['want']} + newest data; untested U never shipped", r)
    ok(r["desk_live"], f"{lab}: shared/ and desk/ files from the tested code reach the published site", r)
    if r["old_used_live"] is not None: ok(r["old_used_live"], f"{lab}: a later data publish of older pages-tested uses live code, does not refuse", r)
print("FAILS:", len(F), F); sys.exit(1 if F else 0)
