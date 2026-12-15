#!/usr/bin/env bash
set -euo pipefail
dest=${1:?Destination is required}
python3 - "$dest" <<'PY'
import os, shutil, subprocess, sys
from pathlib import Path, PurePosixPath
site = Path(sys.argv[1]).resolve()
if site == Path.cwd() or Path.cwd() in site.parents:
    raise SystemExit("Use an output directory outside the checkout")
site.mkdir(parents=True, exist_ok=True)
if any(site.iterdir()):
    raise SystemExit("Public output directory must be empty")
root = Path.cwd()
private_dirs = {".git", ".github", ".wrangler", "scripts", "project-journey", "blank-forms", "node_modules", "workflow-test"}
private_files = {"customer-forms.html", "customer-forms.js", "project-request.html", "project-request.js", "project-request-config.js", "worker.js"}
files = subprocess.check_output(["git","ls-files","--cached","--others","--exclude-standard","-z"]).split(b'\0')
for raw in set(files) - {b''}:
    rel = PurePosixPath(os.fsdecode(raw))
    name = rel.name
    if rel.is_absolute() or ".." in rel.parts:
        raise SystemExit("Untrusted publish path")
    if private_dirs.intersection(rel.parts) or str(rel) in private_files:
        continue
    if rel.parts[0] == "custom-orders" and str(rel) != "custom-orders/pricing-review.mjs":
        continue
    if name.endswith((".sql",".toml",".patch",".test.mjs",".test.js")) or name.startswith((".env",".dev.vars")):
        continue
    if name.endswith("-worker.js") and name != "service-worker.js":
        continue
    src = root / rel
    if src.is_symlink() or src.resolve() != src or not src.is_file():
        raise SystemExit(f"Unexpected tracked publish source: {rel}")
    dst = site / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src,dst)
PY
test -s "$dest/index.html"
test -s "$dest/pricing.html"
test -s "$dest/service-worker.js"
test -s "$dest/custom-orders/pricing-review.mjs"
test ! -e "$dest/project-journey"
test ! -e "$dest/customer-forms.html"
test ! -e "$dest/project-request.html"
cp "$PWD/project-journey/native-request-payload.mjs" "$dest/native-request-payload.mjs"
test -s "$dest/request.html"
test -s "$dest/public-project-request.js"
test -s "$dest/native-request-payload.mjs"
test ! -e "$dest/service-checkout-worker.js"
