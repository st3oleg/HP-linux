import hashlib
import hmac
import json
from contextlib import closing
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from urllib.parse import quote, urlencode, urlsplit

from flask import Response, jsonify, redirect, request, send_file


MAX_MISSION_BYTES = 5_000_000
RECORDING_ARTIFACTS = {
    "video": ("video.mkv", "video/x-matroska"),
    "lidar": ("lidar.jsonl", "application/x-ndjson"),
}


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


def replay_coordinate(point):
    lon, lat = point[:2]
    if (type(lon) not in (int, float) or type(lat) not in (int, float)
            or not (-180 <= lon <= 180 and -90 <= lat <= 90)):
        raise ValueError("Coordinate fuori intervallo")
    return lon, lat


def segments_touch(a, b, c, d):
    def cross(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    def between(p, q, r):
        return all(min(x, y) <= z <= max(x, y) for x, y, z in zip(p, q, r))

    ab_c, ab_d, cd_a, cd_b = cross(a, b, c), cross(a, b, d), cross(c, d, a), cross(c, d, b)
    return ((ab_c * ab_d < 0 and cd_a * cd_b < 0)
            or (ab_c == 0 and between(a, b, c)) or (ab_d == 0 and between(a, b, d))
            or (cd_a == 0 and between(c, d, a)) or (cd_b == 0 and between(c, d, b)))


def validate_replay_perimeter(mission, feature):
    geometry = feature["geometry"]
    rings = geometry.get("coordinates")
    if geometry.get("type") != "Polygon" or not isinstance(rings, list) or len(rings) != 1:
        raise ValueError("Scegli un poligono semplice senza fori")
    if not isinstance(rings[0], list) or not 4 <= len(rings[0]) <= 1001:
        raise ValueError("Numero di vertici del geofence non valido")
    ring = [replay_coordinate(point) for point in rings[0]]
    edges = list(zip(ring, ring[1:]))
    if ring[0] != ring[-1] or len(set(ring[:-1])) != len(edges):
        raise ValueError("Geofence aperto o con vertici ripetuti")
    for i, (a, b) in enumerate(edges):
        for j in range(i + 2, len(edges)):
            if (i, j) != (0, len(edges) - 1) and segments_touch(a, b, *edges[j]):
                raise ValueError("Geofence auto-intersecante")

    points = mission["points"]
    if not 2 <= len(points) <= 10_000:
        raise ValueError("La traccia deve contenere da 2 a 10000 punti")
    path = []
    for index, point in enumerate(points, 1):
        waypoint = mission.get("path_kind") == "edited" and point.get("kind") == "waypoint"
        if not waypoint and point.get("rtk_status") != "FIX":
            raise ValueError(f"Il punto {index} non ha RTK FIX")
        x, y = replay_coordinate((point["lon"], point["lat"]))
        crossings = sum((ay > y) != (by > y) and x < ax + (bx - ax) * (y - ay) / (by - ay)
                        for (ax, ay), (bx, by) in edges)
        if not crossings % 2:
            raise ValueError(f"Il punto {index} è fuori dal geofence selezionato")
        path.append((x, y))
    if len(set(path)) < 2:
        raise ValueError("La traccia non contiene due posizioni distinte")
    for index, (a, b) in enumerate(zip(path, path[1:]), 1):
        if any(segments_touch(a, b, c, d) for c, d in edges):
            raise ValueError(f"Il tratto {index}–{index + 1} tocca o attraversa il geofence")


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

    @app.post("/api/v1/recordings/selection")
    def approve_selection():
        if request.headers.get("X-Map-Action") != "approve-replay-selection":
            return jsonify(error="invalid_action"), 403
        data = request.get_json(silent=True)
        if (not isinstance(data, dict) or not isinstance(data.get("device_id"), str)
                or not valid_filename(data.get("filename")) or not isinstance(data.get("geometry"), dict)):
            return jsonify(error="invalid_selection"), 400
        rover_id = next(iter(sources), None) if len(sources) == 1 else None
        if rover_id is None:
            return jsonify(ok=False, detail="Configura un solo Rover per la riproduzione dall’Hub"), 503
        with closing(connect()) as db:
            ensure_archive(db)
            row = db.execute(
                "SELECT mission FROM active_recordings WHERE device_id = ? AND filename = ?",
                (data["device_id"], data["filename"]),
            ).fetchone()
            perimeter = None
            if db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'perimeters'").fetchone():
                perimeter = db.execute("SELECT collection FROM perimeters WHERE id = 1").fetchone()
        if row is None:
            return jsonify(ok=False, detail="Traccia non presente nell’archivio HP")
        features = json.loads(perimeter[0])["features"] if perimeter is not None else []
        feature = next((f for f in features if f["geometry"] == data["geometry"]), None)
        if feature is None:
            return jsonify(ok=False, detail="Il geofence è cambiato o non è salvato. Aggiorna l’elenco.")
        mission = json.loads(row[0])
        try:
            validate_replay_perimeter(mission, feature)
        except (ValueError, KeyError, TypeError) as exc:
            return jsonify(ok=False, detail=str(exc))
        body = json.dumps({"mission": mission, "geofence": feature}, allow_nan=False,
                          separators=(",", ":")).encode()
        try:
            result = read_rover(sources[rover_id], "/api/replay/selection", 65536,
                                body=body, token=devices[rover_id]["token"])
        except (OSError, HTTPException, ValueError, RecursionError):
            return jsonify(ok=False, detail="Invio al Rover non riuscito. Verifica collegamento e aggiornamenti.")
        return jsonify(result)

    @app.get("/gestione.html")
    @app.get("/riproduzione.html")
    def replay_page():
        return send_file(here / "riproduzione.html")

    @app.get("/riproduzione.js")
    def replay_js():
        return send_file(here / "riproduzione.js")

    @app.get("/replay-control-worker.js")
    def replay_control_worker_js():
        return send_file(here / "replay-control-worker.js")

    @app.get("/replay-lap-area.js")
    def replay_lap_area_js():
        return send_file(here / "replay-lap-area.js")

    @app.get("/plancia.js")
    @app.get("/plancia.css")
    def cockpit_asset():
        return send_file(here / request.path[1:])

    @app.post("/api/v1/recordings/perception")
    def perception_frame():
        if request.headers.get("X-Map-Action") != "read-perception":
            return jsonify(error="missing_action"), 403
        if len(sources) != 1:
            return jsonify(error="no_unique_rover"), 503
        rover_id = next(iter(sources))
        try:
            frame = read_rover(sources[rover_id], "/api/replay/perception", 1_000_000,
                               timeout=1, body=b"{}", token=devices[rover_id]["token"])
        except (OSError, HTTPException, ValueError, RecursionError):
            return jsonify(error="perception_unavailable"), 503
        return jsonify(frame), 200, {"Cache-Control": "no-store"}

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

    @app.get("/api/v1/recordings/<device_id>/artifact/<kind>")
    def download_artifact(device_id, kind):
        filename = request.args.get("filename")
        if device_id not in sources or kind not in RECORDING_ARTIFACTS or not valid_filename(filename):
            return jsonify(error="artifact_unavailable"), 404
        with closing(connect()) as db:
            ensure_archive(db)
            row = db.execute(
                "SELECT mission FROM active_recordings WHERE device_id = ? AND filename = ?",
                (device_id, filename),
            ).fetchone()
        capture = json.loads(row[0]).get("capture") if row else None
        stream = capture.get(kind) if isinstance(capture, dict) else None
        if not isinstance(stream, dict) or stream.get("saved") is not True:
            return jsonify(error="artifact_unavailable"), 404

        target = urlsplit(sources[device_id])
        connection_class = HTTPSConnection if target.scheme == "https" else HTTPConnection
        conn = connection_class(target.hostname, target.port, timeout=15)
        upstream_headers = {"Authorization": "Bearer " + devices[device_id]["token"]}
        for header in ("Range", "If-Range"):
            if header in request.headers:
                upstream_headers[header] = request.headers[header]
        query = urlencode({"filename": filename})
        try:
            conn.request(request.method, f"/api/recordings/artifact/{kind}?{query}", headers=upstream_headers)
            response = conn.getresponse()
        except (OSError, HTTPException, ValueError):
            conn.close()
            return jsonify(error="rover_unavailable"), 502

        if response.status == 416:
            content_range = response.getheader("Content-Range")
            conn.close()
            return Response(status=416, headers={"Content-Range": content_range} if content_range else None)
        if response.status not in (200, 206):
            conn.close()
            code = 404 if response.status == 404 else 502
            return jsonify(error="artifact_unavailable"), code

        suffix, content_type = RECORDING_ARTIFACTS[kind]
        download = quote(f"{filename[:-5]}-{suffix}", safe="")
        headers = {
            "Content-Disposition": f"attachment; filename*=UTF-8''{download}",
            "Cache-Control": "private, no-store",
        }
        for header in ("Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"):
            value = response.getheader(header)
            if value is not None:
                headers[header] = value
        result = Response(iter(lambda: response.read(64 * 1024), b""), status=response.status,
                          mimetype=content_type, headers=headers)
        result.call_on_close(conn.close)
        return result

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
