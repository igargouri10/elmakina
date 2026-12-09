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


def test_sweep_removes_idle_rooms():
    server.rooms.clear()
    r = server.create_room("tok", "Ana")
    server.sweep(now=r["updated"] + server.ROOM_IDLE_TTL + 1)
    assert r["code"] not in server.rooms
