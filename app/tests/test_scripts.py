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


# ---------- Backup ----------

VM_FAKE = """
case "$*" in
  *export/native*) cat "$EXPORT" ;;
  *export/csv*) : ;;
  *query*) echo '{"data":{"result":[{"value":[1,"5"]}]}}' ;;
  *delete_series*) echo geloescht >> "$CALLS" ;;
  *import/native*) cat > /dev/null; echo importiert >> "$CALLS" ;;
esac"""


@pytest.fixture
def backup(tmp_path):
    """backup.sh und restore.sh mit nachgestellter Datenbank; `export` ist, was sie als Komplett-Export liefert."""
    bin_dir, folder = tmp_path / "bin", tmp_path / "backup"
    tool(bin_dir, "curl", VM_FAKE)
    calls = tmp_path / "calls"

    class Backup:
        voll, monat = folder / "voll", folder / "monat"
        full = os.urandom(20000)  # nicht komprimierbar, wie echte Messwerte

        def run(self, export=full, **env):
            (tmp_path / "export").write_bytes(export)
            return run(["bash", str(ROOT / "backup/backup.sh")], tmp_path, bin_dir, BACKUP_DIR=str(folder),
                       EXPORT=str(tmp_path / "export"), CALLS=str(calls), **env)

        def restore(self, file, *args, answer="ja\n"):
            calls.unlink(missing_ok=True)
            r = run(["bash", str(ROOT / "backup/restore.sh"), str(file), *args], tmp_path, bin_dir,
                    CALLS=str(calls), stdin=answer)
            return r, calls.read_text().split() if calls.exists() else []

        def old(self, days, content=full):
            self.voll.mkdir(parents=True, exist_ok=True)
            f = self.voll / f"hofwatt-{date.today() - timedelta(days=days)}.native.gz"
            f.write_bytes(gzip.compress(content))
            stamp = f.stat().st_mtime - days * 86400
            os.utime(f, (stamp, stamp))
            return f

    return Backup()


def test_backup_warns_about_public_delete_key(backup):
    assert "WARNUNG" not in backup.run(VM_DELETE_KEY="eigener").stdout
    for key in ("bitte-aendern-lange-zeichenfolge", ""):
        r = backup.run(VM_DELETE_KEY=key)
        assert r.returncode == 0 and "WARNUNG" in r.stdout and "VM_DELETE_KEY" in r.stdout
