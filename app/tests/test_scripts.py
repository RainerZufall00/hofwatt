"""Shell-Skripte (deploy.sh, Backup, Wiederherstellen) mit nachgestellten Werkzeugen."""
import gzip
import os
import re
import subprocess
from datetime import date, timedelta
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def tool(folder: Path, name: str, body: str) -> None:
    folder.mkdir(exist_ok=True)
    (folder / name).write_text(f"#!/bin/bash\n{body}\n")
    (folder / name).chmod(0o755)


def run(cmd, cwd, bin_dir, **env):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, input=env.pop("stdin", ""),
                          env={"PATH": f"{bin_dir}:{os.environ['PATH']}", "TZ": "Europe/Berlin", **env})


def test_deploy_appends_to_env_without_final_newline(tmp_path):
    (tmp_path / "deploy.sh").write_text((ROOT / "deploy.sh").read_text())
    (tmp_path / ".env").write_text("MQTT_PASSWORD=x\nBACKUP_KEEP_MONTHLY=12")  # letzte Zeile nicht abgeschlossen
    bin_dir = tmp_path / "bin"
    tool(bin_dir, "docker", "exit 0")
    tool(bin_dir, "git", "exit 1")  # hier endet das Skript, die .env ist dann schon ergänzt
    run(["bash", "deploy.sh"], tmp_path, bin_dir)
    lines = (tmp_path / ".env").read_text().splitlines()
    assert "BACKUP_KEEP_MONTHLY=12" in lines
    assert any(re.fullmatch(r"VM_DELETE_KEY=\w{20,}", x) for x in lines)
    assert any(re.fullmatch(r"HOFWATT_EINSTELLUNGEN_PIN=\d{6}", x) for x in lines)
