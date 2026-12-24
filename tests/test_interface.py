import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import server

client = TestClient(server.app)
STATIC = Path(server.__file__).parent / "static"


def test_page_runs_under_its_own_security_policy():
    # default-src 'self' refuses inline scripts and on* attributes, so the page must not rely on them.
    page = client.get("/")
    assert "script-src" not in page.headers["content-security-policy"]
    scripts = re.findall(r"<script([^>]*)>(.*?)</script>", page.text, re.S)
    assert scripts and all(not body.strip() for _, body in scripts)
    for source in [page.text, (STATIC / "app.js").read_text(encoding="utf-8")]:
        assert not re.search(r"\son(click|submit|change|input)\s*=\s*[\"']", source)
    for attributes, _ in scripts:
        assert client.get(re.search(r'src="([^"]+)"', attributes)[1]).status_code == 200


def run_js(expression, reduced=False):
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    code = f"globalThis.matchMedia=()=>({{matches:{json.dumps(reduced)}}});" + (STATIC / "motion.js").read_text(encoding="utf-8")
    code += f"\nconsole.log(JSON.stringify({expression}))"
    return json.loads(subprocess.run([node, "-e", code], capture_output=True, text=True, check=True).stdout)


def test_reorder_and_undo():
    assert run_js("Motion.moveItem(['a','b','c'],0,2)") == ["b", "c", "a"]
    assert run_js("Motion.moveItem(['a','b','c'],2,-5)") == ["c", "a", "b"]
    assert run_js("Motion.moveItem(['a','b'],7,0)") == ["a", "b"]
    assert run_js("Motion.moveItem(Motion.moveItem(['a','b','c'],0,2),2,0)") == ["a", "b", "c"]


def test_own_order_always_holds_exactly_the_hand_the_server_sent():
    cases = [
        (["Thief", "Police"], ["Police", "Thief"], ["Thief", "Police"]),
        (["Thief", "Police"], ["Police", "Colonel"], ["Police", "Colonel"]),
        (["Thief", "Thief"], ["Thief"], ["Thief"]),
        ([], ["Police", "Police"], ["Police", "Police"]),
        (["Police"], [], []),
    ]
    for shown, hand, expected in cases:
        assert run_js(f"Motion.arrangeHand({json.dumps(shown)},{json.dumps(hand)})") == expected


def test_player_sort_uses_public_figures_and_keeps_ties_in_seat_order():
    players = '[{"id":1,"coins":2,"remaining":2},{"id":2,"coins":7,"remaining":1},{"id":3,"coins":2,"remaining":3}]'
    ids = "Motion.sortPlayers(%s,'%s').map(p=>p.id)"
    assert run_js(ids % (players, "seat")) == [1, 2, 3]
    assert run_js(ids % (players, "coins")) == [2, 1, 3]
    assert run_js(ids % (players, "cards")) == [3, 1, 2]


def test_reduced_motion_changes_the_list_without_measuring_or_moving_it():
    script = "(()=>{let done=false;Motion.flip(()=>{throw new Error('measured')},()=>'',()=>{done=true});return done})()"
    assert run_js(script, reduced=True) is True
