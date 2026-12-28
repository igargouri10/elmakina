import json

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import server

client = TestClient(server.app)


def test_health_has_no_room_count():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"ok": True}


def test_ws_bad_origin_refused():
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers={"origin": "https://evil.example"}):
            pass


def test_ws_missing_origin_refused():
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws"):
            pass


def test_ws_localhost_origin_can_create_room():
    with client.websocket_connect("/ws", headers={"origin": "http://localhost:8000"}) as ws:
        ws.send_json({"type": "create", "name": "Ana"})
        assert ws.receive_json()["type"] == "joined"


def test_room_cap(monkeypatch):
    server.rooms.clear()
    monkeypatch.setattr(server, "MAX_ROOMS", 0)
    with client.websocket_connect("/ws", headers={"origin": "http://localhost"}) as ws:
        ws.send_json({"type": "create", "name": "Ana"})
        msg = ws.receive_json()
        assert msg["type"] == "error"


def test_security_headers_and_docs_disabled():
    r = client.get("/health")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert "default-src 'self'" in r.headers["content-security-policy"]
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


def test_per_ip_room_cap(monkeypatch):
    server.rooms.clear()
    server.ip_sockets.clear()
    monkeypatch.setattr(server, "MAX_ROOMS_PER_IP", 1)
    hdr = {"origin": "http://localhost"}
    with client.websocket_connect("/ws", headers=hdr) as a:
        a.send_json({"type": "create", "name": "Ana"})
        assert a.receive_json()["type"] == "joined"
        a.receive_json()  # state broadcast
        with client.websocket_connect("/ws", headers=hdr) as b:
            b.send_json({"type": "create", "name": "Bob"})
            assert b.receive_json()["type"] == "error"


def test_forged_forwarded_for_cannot_bypass_room_cap(monkeypatch):
    server.rooms.clear()
    monkeypatch.setattr(server, "MAX_ROOMS_PER_IP", 1)
    kinds = []
    for forged in ("198.51.100.1", "198.51.100.2"):
        headers = {"origin": "http://localhost", "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": f"{forged}, 203.0.113.7"}
        with TestClient(server.app).websocket_connect("/ws", headers=headers) as ws:
            ws.send_json({"type": "create", "name": "Ali"})
            kinds.append(ws.receive_json()["type"])
    server.rooms.clear()
    assert kinds == ["joined", "error"]


def test_sweep_removes_idle_rooms():
    server.rooms.clear()
    r = server.create_room("tok", "Ana")
    server.sweep(now=r["updated"] + server.ROOM_IDLE_TTL + 1)
    assert r["code"] not in server.rooms


def test_tokens_never_appear_in_broadcast_state():
    # A player's secret auth token must never be broadcast: otherwise anyone in
    # the room could replay another player's token to hijack their seat.
    server.rooms.clear()
    hdr = {"origin": "http://localhost"}
    with client.websocket_connect("/ws", headers=hdr) as a:
        a.send_json({"type": "create", "name": "Ana"})
        joined_a = a.receive_json()
        assert joined_a["type"] == "joined"
        auth_a, code = joined_a["token"], joined_a["code"]
        a.receive_json()  # state broadcast after create
        with client.websocket_connect("/ws", headers=hdr) as b:
            b.send_json({"type": "join", "name": "Bob", "code": code})
            joined_b = b.receive_json()
            assert joined_b["type"] == "joined"
            auth_b = joined_b["token"]
            state_msg = a.receive_json()  # Ana's state now that Bob joined
    blob = json.dumps(state_msg)
    assert auth_a not in blob and auth_b not in blob
    # The public id Ana is told she is is not her secret token.
    assert state_msg["state"]["you"] != auth_a
    assert auth_a != auth_b
