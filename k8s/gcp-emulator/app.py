"""Emulador local da Google Cloud SQL Admin API (v1beta4 / v1) + Console Web UI.

Permite validar o Crossplane provider-gcp-sql localmente no cluster kind-platform
sem custos de nuvem, oferecendo uma interface Web na porta 8090 (NodePort 30510)
similar ao Floci UI para inspecionar instâncias, databases e usuários criados.
"""

from __future__ import annotations

import copy
import datetime as dt
import json
import logging
import os
import pathlib
import threading
import uuid
from typing import Any

from fastapi import APIRouter, FastAPI, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s [gcp-sql-emulator] %(message)s",
)
logger = logging.getLogger("gcp-sql-emulator")

STATE_PATH = pathlib.Path(os.getenv("STATE_PATH", "/data/state.json"))
BASE_URL = os.getenv("PUBLIC_BASE_URL", "http://gcp-sql-emulator.gcp-emulator.svc.cluster.local:8090")

lock = threading.RLock()


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def deep_merge(dst: dict[str, Any], src: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(dst)
    for key, value in src.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = deep_merge(out[key], value)
        else:
            out[key] = copy.deepcopy(value)
    return out


class StateStore:
    def __init__(self, path: pathlib.Path) -> None:
        self.path = path
        self.data: dict[str, Any] = {
            "instances": {},   # key: "{project}/{name}"
            "databases": {},   # key: "{project}/{instance}/{db}"
            "users": {},       # key: "{project}/{instance}/{host}/{name}"
            "operations": {},  # key: "{project}/{op_id}"
        }
        self._load()

    def _load(self) -> None:
        if self.path.exists():
            try:
                loaded = json.loads(self.path.read_text(encoding="utf-8"))
                for k in self.data:
                    if isinstance(loaded.get(k), dict):
                        self.data[k] = loaded[k]
                logger.info("Loaded emulator state from %s", self.path)
            except Exception:
                logger.exception("Failed loading state from %s; starting fresh", self.path)

    def save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.data, indent=2), encoding="utf-8")
            tmp.replace(self.path)
        except Exception:
            logger.exception("Failed persisting state to %s", self.path)

    def create_operation(
        self,
        project: str,
        op_type: str,
        target_id: str,
        target_link: str,
        api_prefix: str,
    ) -> dict[str, Any]:
        op_id = str(uuid.uuid4())
        ts = now_iso()
        op = {
            "kind": "sql#operation",
            "name": op_id,
            "operationType": op_type,
            "status": "DONE",
            "user": "crossplane@idp-local-project.iam.gserviceaccount.com",
            "insertTime": ts,
            "startTime": ts,
            "endTime": ts,
            "targetProject": project,
            "targetId": target_id,
            "targetLink": target_link,
            "selfLink": f"{BASE_URL}{api_prefix}/projects/{project}/operations/{op_id}",
        }
        self.data["operations"][f"{project}/{op_id}"] = op
        # Keep only the latest 200 operations
        if len(self.data["operations"]) > 200:
            oldest = list(self.data["operations"].keys())[:-200]
            for k in oldest:
                self.data["operations"].pop(k, None)
        return op


store = StateStore(STATE_PATH)


def gcp_error(status_code: int, message: str, reason: str = "notFound") -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "error": {
                "code": status_code,
                "message": message,
                "errors": [
                    {
                        "message": message,
                        "domain": "global",
                        "reason": reason,
                    }
                ],
            }
        },
    )


def build_instance_resource(project: str, payload: dict[str, Any], api_prefix: str) -> dict[str, Any]:
    name = payload["name"]
    region = payload.get("region", "southamerica-east1")
    db_version = payload.get("databaseVersion", "POSTGRES_16")
    raw_settings = copy.deepcopy(payload.get("settings") or {})

    tier = raw_settings.get("tier", "db-f1-micro")
    availability = raw_settings.get("availabilityType", "ZONAL")
    disk_size = str(raw_settings.get("dataDiskSizeGb", "20"))
    disk_type = raw_settings.get("dataDiskType", "PD_SSD")
    ip_cfg = copy.deepcopy(raw_settings.get("ipConfiguration") or {})
    ipv4_enabled = ip_cfg.get("ipv4Enabled", False)
    ip_cfg.setdefault("ipv4Enabled", ipv4_enabled)

    backup_cfg = copy.deepcopy(raw_settings.get("backupConfiguration") or {})
    backup_cfg.setdefault("enabled", False)

    merged_settings = deep_merge(
        {
            "settingsVersion": "1",
            "tier": tier,
            "kind": "sql#settings",
            "pricingPlan": "PER_USE",
            "replicationType": "SYNCHRONOUS",
            "activationPolicy": "ALWAYS",
            "availabilityType": availability,
            "dataDiskType": disk_type,
            "dataDiskSizeGb": disk_size,
            "storageAutoResize": raw_settings.get("storageAutoResize", True),
            "storageAutoResizeLimit": str(raw_settings.get("storageAutoResizeLimit", "0")),
            "deletionProtectionEnabled": raw_settings.get("deletionProtectionEnabled", False),
            "ipConfiguration": ip_cfg,
            "backupConfiguration": backup_cfg,
            "locationPreference": {"zone": f"{region}-a"},
            "userLabels": raw_settings.get("userLabels") or {},
        },
        raw_settings,
    )
    merged_settings["dataDiskSizeGb"] = str(merged_settings.get("dataDiskSizeGb", disk_size))
    merged_settings["settingsVersion"] = str(merged_settings.get("settingsVersion", "1"))

    # Deterministic simulated IP based on instance name hash
    octet3 = (abs(hash(name)) % 200) + 10
    octet4 = (abs(hash(f"{project}/{name}")) % 200) + 10
    ip_addresses: list[dict[str, str]] = []
    if ipv4_enabled:
        ip_addresses.append({"type": "PRIMARY", "ipAddress": f"34.95.{octet3}.{octet4}"})
    ip_addresses.append({"type": "PRIVATE", "ipAddress": f"10.128.{octet3}.{octet4}"})

    self_link = f"{BASE_URL}{api_prefix}/projects/{project}/instances/{name}"
    return {
        "kind": "sql#instance",
        "name": name,
        "project": project,
        "region": region,
        "gceZone": f"{region}-a",
        "databaseVersion": db_version,
        "databaseInstalledVersion": db_version,
        "state": "RUNNABLE",
        "backendType": "SECOND_GEN",
        "instanceType": "CLOUD_SQL_INSTANCE",
        "connectionName": f"{project}:{region}:{name}",
        "serviceAccountEmailAddress": f"p000000000000-{octet3}@gcp-sa-cloud-sql.iam.gserviceaccount.com",
        "ipAddresses": ip_addresses,
        "serverCaCert": {
            "kind": "sql#sslCert",
            "instance": name,
            "commonName": f"C=US,O=Google\\, Inc,CN=Google Cloud SQL Server CA",
            "cert": "-----BEGIN CERTIFICATE-----\nLOCAL-EMULATOR-CERT\n-----END CERTIFICATE-----",
            "createTime": now_iso(),
            "expirationTime": "2036-01-01T00:00:00Z",
            "sha1Fingerprint": uuid.uuid4().hex,
        },
        "settings": merged_settings,
        "etag": uuid.uuid4().hex,
        "selfLink": self_link,
        "createTime": now_iso(),
    }


def make_sql_router(api_prefix: str) -> APIRouter:
    router = APIRouter(prefix=api_prefix)

    @router.get("/projects/{project}/instances")
    def list_instances(project: str) -> dict[str, Any]:
        with lock:
            items = [
                inst
                for key, inst in store.data["instances"].items()
                if key.startswith(f"{project}/")
            ]
        return {"kind": "sql#instancesList", "items": items}

    @router.post("/projects/{project}/instances")
    async def create_instance(project: str, request: Request) -> JSONResponse:
        payload = await request.json()
        name = payload.get("name")
        if not name:
            return gcp_error(400, "Missing instance name", "invalid")

        key = f"{project}/{name}"
        with lock:
            if key in store.data["instances"]:
                return gcp_error(409, f"The Cloud SQL instance already exists: {name}", "alreadyExists")
            inst = build_instance_resource(project, payload, api_prefix)
            store.data["instances"][key] = inst
            op = store.create_operation(project, "CREATE", name, inst["selfLink"], api_prefix)
            store.save()

        logger.info("Created Cloud SQL instance %s (%s, %s)", key, inst["databaseVersion"], inst["region"])
        return JSONResponse(status_code=200, content=op)

    @router.get("/projects/{project}/instances/{name}")
    def get_instance(project: str, name: str) -> JSONResponse:
        with lock:
            inst = store.data["instances"].get(f"{project}/{name}")
        if not inst:
            return gcp_error(404, f"The Cloud SQL instance does not exist: {name}", "notFound")
        return JSONResponse(status_code=200, content=inst)

    @router.patch("/projects/{project}/instances/{name}")
    @router.put("/projects/{project}/instances/{name}")
    async def update_instance(project: str, name: str, request: Request) -> JSONResponse:
        payload = await request.json()
        key = f"{project}/{name}"
        with lock:
            existing = store.data["instances"].get(key)
            if not existing:
                return gcp_error(404, f"The Cloud SQL instance does not exist: {name}", "notFound")

            updated = deep_merge(existing, payload)
            settings = updated.setdefault("settings", {})
            prev_ver = int(str(existing.get("settings", {}).get("settingsVersion", "1")))
            settings["settingsVersion"] = str(prev_ver + 1)
            if "dataDiskSizeGb" in settings:
                settings["dataDiskSizeGb"] = str(settings["dataDiskSizeGb"])
            updated["etag"] = uuid.uuid4().hex
            store.data["instances"][key] = updated
            op = store.create_operation(project, "UPDATE", name, updated["selfLink"], api_prefix)
            store.save()

        logger.info("Updated Cloud SQL instance %s", key)
        return JSONResponse(status_code=200, content=op)

    @router.delete("/projects/{project}/instances/{name}")
    def delete_instance(project: str, name: str) -> JSONResponse:
        key = f"{project}/{name}"
        with lock:
            existing = store.data["instances"].get(key)
            if not existing:
                return gcp_error(404, f"The Cloud SQL instance does not exist: {name}", "notFound")
            if existing.get("settings", {}).get("deletionProtectionEnabled") is True:
                return gcp_error(
                    400,
                    f"Cannot delete instance {name}: deletionProtectionEnabled is true",
                    "failedPrecondition",
                )
            store.data["instances"].pop(key, None)
            # Cascade delete child databases and users
            prefix = f"{project}/{name}/"
            for db_key in [k for k in store.data["databases"] if k.startswith(prefix)]:
                store.data["databases"].pop(db_key, None)
            for user_key in [k for k in store.data["users"] if k.startswith(prefix)]:
                store.data["users"].pop(user_key, None)
            op = store.create_operation(project, "DELETE", name, existing["selfLink"], api_prefix)
            store.save()

        logger.info("Deleted Cloud SQL instance %s", key)
        return JSONResponse(status_code=200, content=op)

    # ---- Operations ----
    @router.get("/projects/{project}/operations")
    def list_operations(project: str) -> dict[str, Any]:
        with lock:
            items = [
                op
                for key, op in store.data["operations"].items()
                if key.startswith(f"{project}/")
            ]
        return {"kind": "sql#operationsList", "items": items}

    @router.get("/projects/{project}/operations/{op_id}")
    def get_operation(project: str, op_id: str) -> JSONResponse:
        with lock:
            op = store.data["operations"].get(f"{project}/{op_id}")
        if not op:
            ts = now_iso()
            op = {
                "kind": "sql#operation",
                "name": op_id,
                "status": "DONE",
                "insertTime": ts,
                "startTime": ts,
                "endTime": ts,
                "targetProject": project,
                "selfLink": f"{BASE_URL}{api_prefix}/projects/{project}/operations/{op_id}",
            }
        return JSONResponse(status_code=200, content=op)

    # ---- Databases ----
    @router.get("/projects/{project}/instances/{instance}/databases")
    def list_databases(project: str, instance: str) -> JSONResponse:
        with lock:
            if f"{project}/{instance}" not in store.data["instances"]:
                return gcp_error(404, f"Instance {instance} not found", "notFound")
            prefix = f"{project}/{instance}/"
            items = [v for k, v in store.data["databases"].items() if k.startswith(prefix)]
        return JSONResponse(status_code=200, content={"kind": "sql#databasesList", "items": items})

    @router.post("/projects/{project}/instances/{instance}/databases")
    async def create_database(project: str, instance: str, request: Request) -> JSONResponse:
        payload = await request.json()
        db_name = payload.get("name")
        if not db_name:
            return gcp_error(400, "Missing database name", "invalid")

        inst_key = f"{project}/{instance}"
        db_key = f"{project}/{instance}/{db_name}"
        with lock:
            if inst_key not in store.data["instances"]:
                return gcp_error(404, f"Instance {instance} not found", "notFound")
            if db_key in store.data["databases"]:
                return gcp_error(409, f"Database {db_name} already exists", "alreadyExists")
            self_link = f"{BASE_URL}{api_prefix}/projects/{project}/instances/{instance}/databases/{db_name}"
            db_obj = {
                "kind": "sql#database",
                "name": db_name,
                "instance": instance,
                "project": project,
                "charset": payload.get("charset", "UTF8"),
                "collation": payload.get("collation", "en_US.UTF8"),
                "etag": uuid.uuid4().hex,
                "selfLink": self_link,
            }
            store.data["databases"][db_key] = db_obj
            op = store.create_operation(project, "CREATE_DATABASE", instance, self_link, api_prefix)
            store.save()

        logger.info("Created Cloud SQL database %s", db_key)
        return JSONResponse(status_code=200, content=op)

    @router.get("/projects/{project}/instances/{instance}/databases/{db_name}")
    def get_database(project: str, instance: str, db_name: str) -> JSONResponse:
        with lock:
            db_obj = store.data["databases"].get(f"{project}/{instance}/{db_name}")
        if not db_obj:
            return gcp_error(404, f"Database {db_name} not found", "notFound")
        return JSONResponse(status_code=200, content=db_obj)

    @router.patch("/projects/{project}/instances/{instance}/databases/{db_name}")
    @router.put("/projects/{project}/instances/{instance}/databases/{db_name}")
    async def update_database(project: str, instance: str, db_name: str, request: Request) -> JSONResponse:
        payload = await request.json()
        db_key = f"{project}/{instance}/{db_name}"
        with lock:
            existing = store.data["databases"].get(db_key)
            if not existing:
                return gcp_error(404, f"Database {db_name} not found", "notFound")
            updated = deep_merge(existing, payload)
            updated["etag"] = uuid.uuid4().hex
            store.data["databases"][db_key] = updated
            op = store.create_operation(project, "UPDATE_DATABASE", instance, updated["selfLink"], api_prefix)
            store.save()
        return JSONResponse(status_code=200, content=op)

    @router.delete("/projects/{project}/instances/{instance}/databases/{db_name}")
    def delete_database(project: str, instance: str, db_name: str) -> JSONResponse:
        db_key = f"{project}/{instance}/{db_name}"
        with lock:
            existing = store.data["databases"].pop(db_key, None)
            if not existing:
                return gcp_error(404, f"Database {db_name} not found", "notFound")
            op = store.create_operation(project, "DELETE_DATABASE", instance, existing["selfLink"], api_prefix)
            store.save()
        logger.info("Deleted Cloud SQL database %s", db_key)
        return JSONResponse(status_code=200, content=op)

    # ---- Users ----
    def _find_user_key(project: str, instance: str, name: str, host: str | None) -> str | None:
        if host is not None:
            candidate = f"{project}/{instance}/{host}/{name}"
            if candidate in store.data["users"]:
                return candidate
        for candidate_host in ("", "%"):
            candidate = f"{project}/{instance}/{candidate_host}/{name}"
            if candidate in store.data["users"]:
                return candidate
        prefix = f"{project}/{instance}/"
        for k, u in store.data["users"].items():
            if k.startswith(prefix) and u.get("name") == name:
                return k
        return None

    @router.get("/projects/{project}/instances/{instance}/users")
    def list_users(project: str, instance: str) -> JSONResponse:
        with lock:
            if f"{project}/{instance}" not in store.data["instances"]:
                return gcp_error(404, f"Instance {instance} not found", "notFound")
            prefix = f"{project}/{instance}/"
            items = [
                {k: v for k, v in u.items() if k != "password"}
                for key, u in store.data["users"].items()
                if key.startswith(prefix)
            ]
        return JSONResponse(status_code=200, content={"kind": "sql#usersList", "items": items})

    @router.get("/projects/{project}/instances/{instance}/users/{user_name}")
    def get_user(project: str, instance: str, user_name: str, host: str | None = Query(default=None)) -> JSONResponse:
        with lock:
            user_key = _find_user_key(project, instance, user_name, host)
            if not user_key:
                return gcp_error(404, f"User {user_name} not found", "notFound")
            user = {k: v for k, v in store.data["users"][user_key].items() if k != "password"}
        return JSONResponse(status_code=200, content=user)

    @router.post("/projects/{project}/instances/{instance}/users")
    async def create_user(project: str, instance: str, request: Request) -> JSONResponse:
        payload = await request.json()
        user_name = payload.get("name")
        if not user_name:
            return gcp_error(400, "Missing user name", "invalid")
        host = payload.get("host", "")
        inst_key = f"{project}/{instance}"
        user_key = f"{project}/{instance}/{host}/{user_name}"
        with lock:
            if inst_key not in store.data["instances"]:
                return gcp_error(404, f"Instance {instance} not found", "notFound")
            user_obj = {
                "kind": "sql#user",
                "name": user_name,
                "host": host,
                "instance": instance,
                "project": project,
                "type": payload.get("type", "BUILT_IN"),
                "password": payload.get("password", ""),
                "etag": uuid.uuid4().hex,
            }
            store.data["users"][user_key] = user_obj
            target_link = f"{BASE_URL}{api_prefix}/projects/{project}/instances/{instance}"
            op = store.create_operation(project, "CREATE_USER", instance, target_link, api_prefix)
            store.save()

        logger.info("Created Cloud SQL user %s on %s", user_name, inst_key)
        return JSONResponse(status_code=200, content=op)

    @router.put("/projects/{project}/instances/{instance}/users")
    @router.patch("/projects/{project}/instances/{instance}/users")
    async def update_user_query(
        project: str,
        instance: str,
        request: Request,
        name: str | None = Query(default=None),
        host: str | None = Query(default=None),
    ) -> JSONResponse:
        payload = await request.json()
        user_name = name or payload.get("name")
        if not user_name:
            return gcp_error(400, "Missing user name", "invalid")
        with lock:
            user_key = _find_user_key(project, instance, user_name, host)
            if not user_key:
                return gcp_error(404, f"User {user_name} not found", "notFound")
            updated = deep_merge(store.data["users"][user_key], payload)
            updated["etag"] = uuid.uuid4().hex
            store.data["users"][user_key] = updated
            target_link = f"{BASE_URL}{api_prefix}/projects/{project}/instances/{instance}"
            op = store.create_operation(project, "UPDATE_USER", instance, target_link, api_prefix)
            store.save()
        return JSONResponse(status_code=200, content=op)

    @router.delete("/projects/{project}/instances/{instance}/users")
    def delete_user_query(
        project: str,
        instance: str,
        name: str = Query(...),
        host: str | None = Query(default=None),
    ) -> JSONResponse:
        with lock:
            user_key = _find_user_key(project, instance, name, host)
            if not user_key:
                return gcp_error(404, f"User {name} not found", "notFound")
            store.data["users"].pop(user_key, None)
            target_link = f"{BASE_URL}{api_prefix}/projects/{project}/instances/{instance}"
            op = store.create_operation(project, "DELETE_USER", instance, target_link, api_prefix)
            store.save()
        logger.info("Deleted Cloud SQL user %s on %s/%s", name, project, instance)
        return JSONResponse(status_code=200, content=op)

    @router.delete("/projects/{project}/instances/{instance}/users/{user_name}")
    def delete_user_path(
        project: str,
        instance: str,
        user_name: str,
        host: str | None = Query(default=None),
    ) -> JSONResponse:
        return delete_user_query(project, instance, name=user_name, host=host)

    return router


app = FastAPI(title="GCP Cloud SQL Emulator (IDP Local)")
app.include_router(make_sql_router("/sql/v1beta4"))
app.include_router(make_sql_router("/v1"))


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "gcp-sql-emulator"}


@app.get("/api/state")
def get_ui_state() -> dict[str, Any]:
    with lock:
        instances = []
        for inst_key, inst in store.data["instances"].items():
            prefix = f"{inst_key}/"
            dbs = [v["name"] for k, v in store.data["databases"].items() if k.startswith(prefix)]
            users = [
                {"name": v["name"], "host": v.get("host", ""), "type": v.get("type", "BUILT_IN")}
                for k, v in store.data["users"].items()
                if k.startswith(prefix)
            ]
            instances.append({**inst, "_databases": sorted(dbs), "_users": users})
        ops = list(store.data["operations"].values())[-20:]
        ops.reverse()
    return {
        "instances": sorted(instances, key=lambda x: x["name"]),
        "totalInstances": len(instances),
        "totalDatabases": len(store.data["databases"]),
        "totalUsers": len(store.data["users"]),
        "recentOperations": ops,
    }


UI_HTML = """<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GCP Cloud SQL Emulator — IDP Console</title>
  <style>
    :root {
      --bg: #07101f;
      --surface: #0f1b31;
      --surface-2: #152544;
      --border: #1f365c;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #60a5fa;
      --ok: #34d399;
      --warn: #fbbf24;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      padding: 24px;
    }
    .container { max-width: 1200px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      border-bottom: 1px solid var(--border);
      padding-bottom: 16px;
    }
    h1 { margin: 0; font-size: 1.4rem; color: #f8fafc; }
    .subtitle { color: var(--muted); font-size: 0.88rem; margin-top: 4px; }
    .btn {
      background: #1d4ed8;
      color: #fff;
      border: 0;
      border-radius: 8px;
      padding: 8px 14px;
      cursor: pointer;
      font-weight: 600;
    }
    .btn:hover { background: #2563eb; }
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 14px;
      margin-bottom: 24px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
    }
    .card-label { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; }
    .card-val { font-size: 1.8rem; font-weight: 700; margin-top: 6px; color: var(--accent); }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 18px;
      margin-bottom: 20px;
    }
    .panel h2 { margin: 0 0 14px 0; font-size: 1.05rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-size: 0.75rem; text-transform: uppercase; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 600;
      background: rgba(96, 165, 250, 0.16);
      color: var(--accent);
      border: 1px solid rgba(96, 165, 250, 0.35);
      margin: 2px 4px 2px 0;
    }
    .badge-ok {
      background: rgba(52, 211, 153, 0.14);
      color: var(--ok);
      border-color: rgba(52, 211, 153, 0.4);
    }
    .badge-warn {
      background: rgba(251, 191, 36, 0.14);
      color: var(--warn);
      border-color: rgba(251, 191, 36, 0.4);
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      background: var(--surface-2);
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 0.82rem;
    }
    .empty { color: var(--muted); padding: 24px 0; text-align: center; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>GCP Cloud SQL Emulator (IDP Console)</h1>
        <div class="subtitle">Emulador local da Cloud SQL Admin API (<code>sql/v1beta4</code>) integrado ao Crossplane <code>provider-gcp-sql</code></div>
      </div>
      <button class="btn" onclick="loadState()">Atualizar</button>
    </header>

    <div class="cards">
      <div class="card"><div class="card-label">Instâncias Cloud SQL</div><div class="card-val" id="c-inst">0</div></div>
      <div class="card"><div class="card-label">Databases</div><div class="card-val" id="c-db">0</div></div>
      <div class="card"><div class="card-label">Usuários</div><div class="card-val" id="c-usr">0</div></div>
      <div class="card"><div class="card-label">Operações Recentes</div><div class="card-val" id="c-ops">0</div></div>
    </div>

    <div class="panel">
      <h2>Instâncias Cloud SQL Provisionadas</h2>
      <div id="instances-wrap"></div>
    </div>

    <div class="panel">
      <h2>Operações Recentes (sql#operation)</h2>
      <div id="ops-wrap"></div>
    </div>
  </div>

  <script>
    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
    }
    async function loadState() {
      const res = await fetch('/api/state');
      const data = await res.json();
      document.getElementById('c-inst').textContent = data.totalInstances;
      document.getElementById('c-db').textContent = data.totalDatabases;
      document.getElementById('c-usr').textContent = data.totalUsers;
      document.getElementById('c-ops').textContent = data.recentOperations.length;

      const wrap = document.getElementById('instances-wrap');
      if (!data.instances.length) {
        wrap.innerHTML = '<div class="empty">Nenhuma instância Cloud SQL provisionada ainda. Crie um RelationalDatabase com <code>provider: gcp-cloudsql</code> para visualizar aqui.</div>';
      } else {
        const rows = data.instances.map(inst => {
          const s = inst.settings || {};
          const ip = (inst.ipAddresses || []).map(x => `${x.type}: ${x.ipAddress}`).join('<br/>');
          const dbs = (inst._databases || []).map(d => `<span class="badge">${esc(d)}</span>`).join('') || '<span class="subtitle">—</span>';
          const users = (inst._users || []).map(u => `<span class="badge">${esc(u.name)}</span>`).join('') || '<span class="subtitle">—</span>';
          const labels = Object.entries(s.userLabels || {}).map(([k,v]) => `<span class="badge">${esc(k)}=${esc(v)}</span>`).join('');
          const ha = s.availabilityType === 'REGIONAL' ? '<span class="badge badge-ok">REGIONAL (HA)</span>' : '<span class="badge">ZONAL</span>';
          const pub = s.ipConfiguration && s.ipConfiguration.ipv4Enabled ? '<span class="badge badge-warn">IP Público</span>' : '<span class="badge badge-ok">Privado</span>';
          const vpc = s.ipConfiguration && s.ipConfiguration.privateNetwork
            ? `<br/><span class="subtitle">VPC: <code>${esc(s.ipConfiguration.privateNetwork.split('/').pop())}</code></span>`
            : '';
          const bkp = s.backupConfiguration && s.backupConfiguration.enabled ? '<span class="badge badge-ok">Backup ON</span>' : '<span class="badge">Backup OFF</span>';
          return `<tr>
            <td><strong>${esc(inst.name)}</strong><br/><code>${esc(inst.connectionName)}</code><br/>${labels}</td>
            <td><span class="badge badge-ok">${esc(inst.state)}</span><br/>${esc(inst.databaseVersion)}</td>
            <td>${esc(inst.region)}<br/><code>${esc(s.tier || '')}</code> · ${esc(s.dataDiskSizeGb || '')} GB</td>
            <td>${ha}${pub}${bkp}<br/><span class="subtitle">${ip}</span>${vpc}</td>
            <td>${dbs}</td>
            <td>${users}</td>
          </tr>`;
        }).join('');
        wrap.innerHTML = `<table><thead><tr><th>Instância / Labels</th><th>Status / Engine</th><th>Região / Tier</th><th>Rede / HA / Backup</th><th>Databases</th><th>Usuários</th></tr></thead><tbody>${rows}</tbody></table>`;
      }

      const opsWrap = document.getElementById('ops-wrap');
      if (!data.recentOperations.length) {
        opsWrap.innerHTML = '<div class="empty">Sem operações registradas.</div>';
      } else {
        const opRows = data.recentOperations.map(op => `<tr>
          <td><span class="badge">${esc(op.operationType)}</span></td>
          <td><code>${esc(op.targetId)}</code></td>
          <td><span class="badge badge-ok">${esc(op.status)}</span></td>
          <td class="subtitle">${esc(op.insertTime)}</td>
        </tr>`).join('');
        opsWrap.innerHTML = `<table><thead><tr><th>Operação</th><th>Alvo</th><th>Status</th><th>Horário (UTC)</th></tr></thead><tbody>${opRows}</tbody></table>`;
      }
    }
    loadState();
    setInterval(loadState, 5000);
  </script>
</body>
</html>
"""


@app.get("/", response_class=HTMLResponse)
def console_ui() -> HTMLResponse:
    return HTMLResponse(content=UI_HTML)
