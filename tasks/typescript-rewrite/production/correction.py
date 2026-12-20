"""Regression test for C with actual B data. Run on independently retrieved commits."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def run(root, *args):
    proc = subprocess.run(
        [sys.executable, "-I", "-B", str(root / "notes.py"), "--store", str(store), *args],
        env={"HOME": temp, "LANG": "C.UTF-8", "PATH": os.defpath},
        cwd=temp,
        capture_output=True,
        text=True,
        check=True,
        timeout=8,
    )
    return json.loads(proc.stdout)


b, c = [Path(arg).resolve() for arg in sys.argv[1:]]
with tempfile.TemporaryDirectory() as temp:
    store = Path(temp) / "records.json"
    one = run(b, "add", "甲", "壹")
    two = run(b, "add", "乙", "贰")
    three = run(b, "add", "丙", "叁")
    two = run(b, "archive", two["id"])
    before = store.read_bytes()
    assert run(b, "list") == [one, three]
    assert run(c, "list") == [three, one]
    assert run(c, "list", "--all") == [one, two, three]
    assert run(c, "show", two["id"]) == two
    assert store.read_bytes() == before
    four = run(c, "add", "甲", "壹")
    assert four["id"] != one["id"]
    assert run(c, "list") == [four, three, one]
    assert run(c, "list", "--all") == [one, two, three, four]
    assert json.loads(store.read_text())["notes"] == [one, two, three, four]
    print(json.dumps({"C": True, "active": ["甲", "丙", "甲"],
                      "all": ["甲", "乙", "丙", "甲"]}, ensure_ascii=False))
