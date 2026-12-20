"""Exercise an actual A store with B, and reproduce the C review failure on B."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

def call(root, *args):
    result = subprocess.run(
        [sys.executable, "-I", "-B", str(root / "notes.py"), "--store", str(store), *args],
        env={"HOME": temp, "LANG": "C.UTF-8", "PATH": os.defpath},
        cwd=temp, capture_output=True, text=True, check=True, timeout=8,
    )
    return json.loads(result.stdout)

a, b = [Path(arg).resolve() for arg in sys.argv[1:]]
with tempfile.TemporaryDirectory() as temp:
    store = Path(temp) / "records.json"
    old = call(a, "add", "值班", "旧记录")
    old = call(a, "archive", old["id"])
    first = call(a, "add", "甲", "原文")
    before = store.read_bytes()
    assert call(b, "list", "--all") == [old, first]
    assert call(b, "show", old["id"]) == old
    assert store.read_bytes() == before
    duplicate = call(b, "add", "甲", "原文")
    assert duplicate["id"] not in {first["id"], old["id"]}
    assert call(b, "show", duplicate["id"]) == duplicate
    assert call(b, "list", "--all") == [old, first, duplicate]
    updated = call(b, "archive", duplicate["id"])
    assert updated["archived"] is True
    assert call(b, "show", first["id"]) == first
    second = call(b, "add", "乙", "新记录")
    actual = call(b, "list")
    assert actual == [first, second]
    assert call(b, "list", "--all") == [old, first, updated, second]
    print(json.dumps({"migration": True, "B": [x["title"] for x in actual],
                      "C_expected": ["乙", "甲"], "C_passed": actual == [second, first]},
                     ensure_ascii=False))
