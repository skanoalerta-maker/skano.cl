"""Hosting de SKANO Empresas (skano-judicial-prd) — sistema documental.

Publicación LIMITADA: clona la versión publicada (todos sus archivos y su
configuración) y reemplaza SOLO los archivos del panel y del portal que
cambian. Nada más del sitio se toca.

  python3 hosting_documentos.py plan              solo lectura
  python3 hosting_documentos.py respaldar <dir>   solo lectura: copia todos los archivos publicados
  python3 hosting_documentos.py publicar          clona, reemplaza, publica y verifica
  python3 hosting_documentos.py revertir <versión>  vuelve a publicar una versión anterior

Los archivos están en ./hosting/nuevo (y ./hosting/anterior = lo que debería
estar publicado hoy); sus SHA-256 están en ./hosting/manifiesto.json.
"""
import gzip, hashlib, json, os, subprocess, sys, time, urllib.request, urllib.error

SITE = "skano-judicial-prd"
API = "https://firebasehosting.googleapis.com/v1beta1/"
HERE = os.path.dirname(os.path.abspath(__file__))
MANIFEST = json.load(open(os.path.join(HERE, "hosting", "manifiesto.json")))
TOKEN = subprocess.check_output(["gcloud", "auth", "print-access-token"]).decode().strip()


def call(method, url, body=None, raw=None, ctype="application/json"):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url if url.startswith("http") else API + url, data=data, method=method,
                                 headers={"Authorization": "Bearer " + TOKEN, "x-goog-user-project": SITE, "Content-Type": ctype})
    try:
        with urllib.request.urlopen(req) as r:
            txt = r.read()
            return json.loads(txt) if txt else {}
    except urllib.error.HTTPError as e:
        sys.exit(f"ERROR {e.code} en {method} {url}: {e.read().decode()[:300]}")


def fetch_live(path):
    try:
        with urllib.request.urlopen(f"https://{SITE}.web.app{path}?nocache={int(time.time() * 1000)}") as r:
            return r.read()
    except urllib.error.HTTPError as e:
        return None if e.code == 404 else sys.exit(f"ERROR {e.code} al leer {path}")


def local_files():
    out = {}
    for rel, sha in MANIFEST["nuevo"].items():
        data = open(os.path.join(HERE, "hosting", "nuevo", rel), "rb").read()
        if hashlib.sha256(data).hexdigest() != sha:
            sys.exit(f"ERROR: {rel} no coincide con el manifiesto. No se publica nada.")
        gz = gzip.compress(data, mtime=0)
        out["/" + rel] = (gz, hashlib.sha256(gz).hexdigest(), data)
    return out


def live_version():
    return call("GET", f"sites/{SITE}/channels/live")["release"]["version"]


def version_files(name):
    files, token = {}, ""
    while True:
        r = call("GET", f"{name}/files?pageSize=1000" + (f"&pageToken={token}" if token else ""))
        for f in r.get("files", []):
            files[f["path"]] = f["hash"]
        token = r.get("nextPageToken")
        if not token:
            return files


def plan():
    """Compara lo publicado con lo esperado (anterior) y con lo nuevo."""
    live = live_version()
    current = version_files(live["name"])
    print("VERSION_PUBLICADA", live["name"].split("/")[-1], "creada", live.get("createTime", "")[:19], "| archivos:", len(current))
    unexpected, changes = [], []
    for rel, sha_new in MANIFEST["nuevo"].items():
        data = fetch_live("/" + rel)
        sha_live = hashlib.sha256(data).hexdigest() if data is not None else None
        sha_old = MANIFEST["anterior"].get(rel)
        if sha_live == sha_new:
            state = "ya publicado"
        elif sha_live == sha_old:
            state = "CAMBIA (producción = versión verificada)"
            changes.append(rel)
        elif sha_live is None and sha_old is None:
            state = "NUEVO"
            changes.append(rel)
        else:
            state = "DIFERENTE A LO ESPERADO"
            unexpected.append(rel)
        print(f"  {state:45s} /{rel}")
    print("CAMBIOS", len(changes), "| INESPERADOS", len(unexpected))
    return live, changes, unexpected


def respaldar(dest):
    live = live_version()
    vname = live["name"].split("/")[-1]
    out = os.path.join(dest, "hosting", vname)
    os.makedirs(out, exist_ok=True)
    files = version_files(live["name"])
    n = 0
    for path in sorted(files):
        data = fetch_live(path)
        if data is None:
            continue
        p = os.path.join(out, path.lstrip("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, "wb").write(data)
        n += 1
    json.dump({"version": live["name"], "createTime": live.get("createTime"), "config": live.get("config", {}), "files": files},
              open(os.path.join(dest, "hosting", "version_publicada.json"), "w"), indent=2)
    print("RESPALDO_HOSTING", vname, "archivos:", n, "en", out)


def wait_op(op):
    for _ in range(120):
        r = call("GET", API + op["name"])
        if r.get("done"):
            if "error" in r:
                sys.exit("ERROR al clonar: " + json.dumps(r["error"])[:300])
            return r["response"]
        time.sleep(2)
    sys.exit("ERROR: la clonación no terminó a tiempo.")


def publicar():
    local = local_files()
    live, changes, unexpected = plan()
    if unexpected:
        sys.exit("DETENIDO: producción tiene archivos distintos de la versión verificada. No se publica nada.")
    if not changes:
        print("Nada que publicar.")
        return
    new = wait_op(call("POST", f"sites/{SITE}/versions:clone", {"sourceVersion": live["name"], "finalize": False}))
    name = new["name"]
    if json.dumps(new.get("config", {}), sort_keys=True) != json.dumps(live.get("config", {}), sort_keys=True):
        call("PATCH", f"{name}?updateMask=config", {"config": live.get("config", {})})
    paths = ["/" + r for r in changes]
    pop = call("POST", f"{name}:populateFiles", {"files": {p: local[p][1] for p in paths}})
    need = set(pop.get("uploadRequiredHashes", []))
    for p in paths:
        gz, h, _ = local[p]
        if h in need:
            call("POST", f"{pop['uploadUrl']}/{h}", raw=gz, ctype="application/octet-stream")
    call("PATCH", f"{name}?updateMask=status", {"status": "FINALIZED"})
    call("POST", f"sites/{SITE}/releases?versionName={name}", {"message": "SKANO Empresas: sistema documental (solo panel y portal)"})
    print("PUBLICADO", name.split("/")[-1], "| ANTERIOR (para revertir):", live["name"].split("/")[-1], "| archivos:", len(paths))
    time.sleep(5)
    bad = 0
    for p in paths:
        ok = fetch_live(p) == local[p][2]
        bad += 0 if ok else 1
        print("  VERIFICADO" if ok else "  DIFERENTE", p)
    print("VERIFICACION_OK" if not bad else "VERIFICACION_FALLIDA: revertir con: python3 hosting_documentos.py revertir " + live["name"].split("/")[-1])


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "plan"
    if mode == "plan":
        plan()
        print("PLAN_OK (no se modificó nada)")
    elif mode == "respaldar":
        respaldar(sys.argv[2])
    elif mode == "publicar":
        publicar()
    elif mode == "revertir":
        target = sys.argv[2]
        rel = call("POST", f"sites/{SITE}/releases?versionName=sites/{SITE}/versions/{target}", {"message": "Reversión SKANO Empresas"})
        print("REVERTIDO a", target, rel.get("name", ""))
    else:
        sys.exit(__doc__)


main()
