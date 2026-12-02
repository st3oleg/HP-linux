import hashlib
import hmac
import json
from contextlib import closing
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from urllib.parse import urlencode, urlsplit

from flask import Response, jsonify, redirect, request, send_file


MAX_MISSION_BYTES = 5_000_000


def valid_filename(name):
    return (
        isinstance(name, str) and len(name) <= 255 and name.endswith(".json")
        and not any(char in name for char in "/\\")
        and all(ord(char) >= 32 and ord(char) != 127 for char in name)
    )


def read_rover(origin, path, limit, *, timeout=8, body=None, token=None):
    target = urlsplit(origin)
    cls = HTTPSConnection if target.scheme == "https" else HTTPConnection
    with closing(cls(target.hostname, target.port, timeout=timeout)) as conn:
        headers = {"Accept": "application/json"}
        if body is not None:
            headers.update({"Content-Type": "application/json", "Authorization": "Bearer " + token})
        conn.request("POST" if body is not None else "GET", path, body=body, headers=headers)
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("Risposta Rover troppo grande")
    return json.loads(data)


def canonical_mission(mission):
    if not isinstance(mission, dict) or not isinstance(mission.get("points"), list):
        raise ValueError("Missione non valida")
    return json.dumps(mission, allow_nan=False, sort_keys=True, separators=(",", ":"))


def register_recordings(app, here, devices, connect):
    sources = {
        device_id: device["dashboard_url"]
        for device_id, device in devices.items()
        if device["device_type"] == "rover" and device.get("dashboard_url")
    }

    def ensure_archive(db):
        db.execute(
            "CREATE TABLE IF NOT EXISTS recordings ("
            "device_id TEXT NOT NULL, filename TEXT NOT NULL, title TEXT NOT NULL, "
            "points INTEGER NOT NULL, mission TEXT NOT NULL, "
            "PRIMARY KEY (device_id, filename))"
        )
        db.execute(
            "CREATE TABLE IF NOT EXISTS deleted_recordings ("
            "device_id TEXT NOT NULL, filename TEXT NOT NULL, "
            "PRIMARY KEY (device_id, filename))"
        )
        db.execute(
            "CREATE VIEW IF NOT EXISTS active_recordings AS "
            "SELECT r.* FROM recordings r WHERE NOT EXISTS ("
            "SELECT 1 FROM deleted_recordings d WHERE d.device_id = r.device_id AND d.filename = r.filename)"
        )

    def archive(device_id, filename, mission, serialized):
        title = mission.get("mission")
        with closing(connect()) as db, db:
            ensure_archive(db)
            db.execute(
                "INSERT OR IGNORE INTO recordings VALUES (?, ?, ?, ?, ?)",
                (device_id, filename, title if isinstance(title, str) else filename,
                 len(mission["points"]), serialized),
            )
            existing = db.execute(
                "SELECT mission FROM recordings WHERE device_id = ? AND filename = ?", (device_id, filename)
            ).fetchone()[0]
            return canonical_mission(json.loads(existing)) == canonical_mission(mission)

    def receive_mission(device_id):
        device = devices.get(device_id)
        header = request.headers.get("Authorization", "")
        if not (
            device and device["device_type"] == "rover" and header.isascii()
            and hmac.compare_digest(header, "Bearer " + device["token"])
        ):
            return jsonify(error="unauthorized"), 401
        filename = request.args.get("filename")
        if not valid_filename(filename):
            return jsonify(error="invalid_filename"), 400
        request.max_content_length = MAX_MISSION_BYTES
        try:
            mission = request.get_json()
            serialized = canonical_mission(mission)
        except (ValueError, RecursionError):
            return jsonify(error="invalid_mission"), 400
        if not archive(device_id, filename, mission, serialized):
            return jsonify(error="mission_conflict"), 409
        return jsonify(status="archived", sha256=hashlib.sha256(serialized.encode()).hexdigest())

    @app.post("/api/v1/recordings/validate")
    def validate_replay():
        if request.headers.get("X-Map-Action") != "validate-replay":
            return jsonify(error="invalid_action"), 403
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not isinstance(data.get("device_id"), str) or not valid_filename(data.get("filename")):
            return jsonify(error="invalid_mission"), 400
        rover_id = next(iter(sorted(sources)), None)
        if rover_id is None:
            return jsonify(error="no_rover"), 503
        with closing(connect()) as db:
            ensure_archive(db)
            row = db.execute(
                "SELECT mission FROM active_recordings WHERE device_id = ? AND filename = ?",
                (data["device_id"], data["filename"]),
            ).fetchone()
        if row is None:
            return jsonify(error="mission_not_archived"), 404
        payload = {"mission": json.loads(row[0]), "geofence": data.get("geofence"),
                   "calibration": data.get("calibration")}
        if "entry_radius_m" in data:
            payload["entry_radius_m"] = data["entry_radius_m"]
        body = json.dumps(payload).encode()
        try:
            result = read_rover(
                sources[rover_id], "/api/replay/validate", 65536, body=body, token=devices[rover_id]["token"]
            )
        except (OSError, HTTPException, ValueError, RecursionError):
            return jsonify(error="rover_unavailable"), 502
        return jsonify(result)

    @app.get("/gestione.html")
    @app.get("/riproduzione.html")
    def replay_page():
        return send_file(here / "riproduzione.html")

    @app.get("/riproduzione.js")
    def replay_js():
        return send_file(here / "riproduzione.js")

    @app.get("/guidance-view.js")
    def guidance_view_js():
        return send_file(here / "guidance-view.js")

    @app.get("/guidance-chassis.json")
    def guidance_chassis():
        return send_file(here / "guidance-chassis.json")

    @app.post("/api/v1/recordings/import")
    def import_mission():
        if request.headers.get("X-Map-Action") != "import-mission":
            return jsonify(error="invalid_action"), 403
        filename = request.args.get("filename")
        if not valid_filename(filename):
            return jsonify(error="invalid_filename"), 400
        request.max_content_length = MAX_MISSION_BYTES
        try:
            mission = request.get_json()
            if not isinstance(mission, dict) or not isinstance(mission.get("points"), list):
                raise ValueError("Missione non valida")
            serialized = json.dumps(mission, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        except (ValueError, RecursionError):
            return jsonify(error="invalid_mission"), 400
        source = "import-" + hashlib.sha256(serialized.encode()).hexdigest()
        archive(source, filename, mission, serialized)
        return jsonify(status="archived")

    @app.get("/vigneto.html")
    def vineyard():
        return send_file(here / "vigneto.html")

    @app.get("/vineyard.js")
    def vineyard_js():
        return send_file(here / "vineyard.js")

    @app.get("/registrazioni.html")
    def recordings_page():
        return send_file(here / "registrazioni.html")

    @app.get("/missioni.html")
    def legacy_recordings_page():
        return redirect("/registrazioni.html", code=302)

    @app.get("/api/v1/recordings")
    def list_recordings():
        with closing(connect()) as db:
            ensure_archive(db)
            rows = db.execute(
                "SELECT device_id, filename, title, points FROM active_recordings ORDER BY filename COLLATE NOCASE"
            ).fetchall()
        return jsonify(
            sources=sorted(sources),
            recordings=[
                {"device_id": device_id, "filename": filename, "title": title, "points": points}
                for device_id, filename, title, points in rows
            ],
        )

    @app.get("/api/v1/recordings/<device_id>/source")
    def list_source(device_id):
        if device_id not in sources:
            return jsonify(error="unknown_rover"), 404
        try:
            catalog = read_rover(sources[device_id], "/api/replay/missions", 1_000_000)
            if not isinstance(catalog, dict) or not isinstance(catalog.get("missions"), list):
                raise ValueError("Catalogo Rover non valido")
        except (OSError, HTTPException, ValueError, RecursionError):
            return jsonify(error="rover_unavailable"), 502
        with closing(connect()) as db:
            ensure_archive(db)
            deleted = {name for (name,) in db.execute(
                "SELECT filename FROM deleted_recordings WHERE device_id = ?", (device_id,)
            )}
        return jsonify(missions=[name for name in catalog["missions"] if valid_filename(name) and name not in deleted])

    @app.route("/api/v1/recordings/<device_id>/mission", methods=["GET", "POST", "PUT", "DELETE"])
    def recording(device_id):
        if request.method == "PUT":
            return receive_mission(device_id)
        filename = request.args.get("filename")
        if not valid_filename(filename):
            return jsonify(error="invalid_filename"), 400
        if request.method == "GET":
            with closing(connect()) as db:
                ensure_archive(db)
                row = db.execute(
                    "SELECT mission FROM active_recordings WHERE device_id = ? AND filename = ?",
                    (device_id, filename),
                ).fetchone()
            if row is None:
                return jsonify(error="mission_not_archived"), 404
            return Response(row[0], mimetype="application/json")
        if request.method == "DELETE":
            if request.headers.get("X-Map-Action") != "delete-mission":
                return jsonify(error="invalid_action"), 403
            with closing(connect()) as db, db:
                ensure_archive(db)
                result = db.execute(
                    "INSERT OR IGNORE INTO deleted_recordings "
                    "SELECT device_id, filename FROM recordings WHERE device_id = ? AND filename = ?",
                    (device_id, filename),
                )
                if not result.rowcount:
                    return jsonify(error="mission_not_archived"), 404
            return jsonify(status="deleted")
        if request.headers.get("X-Map-Action") != "archive-mission":
            return jsonify(error="invalid_action"), 403
        if device_id not in sources:
            return jsonify(error="unknown_rover"), 404
        try:
            query = urlencode({"filename": filename})
            mission = read_rover(sources[device_id], "/api/recordings/mission?" + query, MAX_MISSION_BYTES)
            if not isinstance(mission, dict) or not isinstance(mission.get("points"), list):
                raise ValueError("Missione Rover non valida")
            serialized = json.dumps(mission, ensure_ascii=False, allow_nan=False)
        except (OSError, HTTPException, ValueError, RecursionError):
            return jsonify(error="mission_unavailable"), 502
        if not archive(device_id, filename, mission, serialized):
            return jsonify(error="mission_conflict"), 409
        return jsonify(status="archived")
