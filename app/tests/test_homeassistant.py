"""Das Home-Assistant-Add-on muss zur Docker-Compose-Fassung passen."""
import importlib.util
import re
from datetime import datetime
from pathlib import Path

import pytest

from hofwatt.config import load_settings

yaml = pytest.importorskip("yaml")
ROOT = Path(__file__).resolve().parents[2]
HA = ROOT / "homeassistant"
CONFIG = yaml.safe_load((HA / "config.yaml").read_text())

spec = importlib.util.spec_from_file_location("ha_run", HA / "run.py")
run = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run)


def test_options_reach_the_app(tmp_path):
    options = {**CONFIG["options"], "faktor_z2": 40.0, "leistung_invertiert_z2": True, "einstellungen_pin": "4711"}
    s = load_settings({**run.environment(options, "key"), "HOFWATT_EINSTELLUNGEN": str(tmp_path / "e.json")})
    assert s.factors == {"z1": 50, "z2": 40}
    assert s.inverted_power == {"z2"}
    assert (s.max_kw, s.pin) == (200, "4711")


def test_every_option_is_described():
    texts = yaml.safe_load((HA / "translations/de.yaml").read_text())
    assert CONFIG["options"].keys() == CONFIG["schema"].keys() == texts["configuration"].keys()
    assert CONFIG["ports"].keys() == texts["network"].keys()


def test_changelog_describes_this_version():
    newest = re.search(r"^## (.+)$", (HA / "CHANGELOG.md").read_text(), re.M).group(1)
    assert newest == CONFIG["version"]


def test_ports_are_closed_by_default():
    """Beide Ports gehen ohne Anmeldung, über Home Assistant (Ingress) ist die App auch so erreichbar."""
    assert set(CONFIG["ports"].values()) == {None}


def test_same_database_flags_and_versions_as_compose():
    compose = re.sub(r"\$\{[^}]*\}", "X", (ROOT / "docker-compose.yml").read_text())
    vm = yaml.safe_load(compose)["services"]["victoriametrics"]
    skip = ("-storageDataPath", "-deleteAuthKey")
    flags = lambda cmd: sorted(c for c in cmd if c.startswith("-") and not c.startswith(skip))  # noqa: E731
    assert flags(run.commands("key")["victoriametrics"]) == flags(vm["command"])
    bases = lambda path: re.findall(r"^FROM (\S+)", path.read_text(), re.M)  # noqa: E731
    assert bases(HA / "Dockerfile") == [vm["image"], *bases(ROOT / "telegraf/Dockerfile"), *bases(ROOT / "app/Dockerfile")]


def test_mqtt_access_from_supervisor():
    env = run.mqtt_environment({"host": "core-mosquitto", "port": 1883, "ssl": False, "username": "addons", "password": "x"})
    assert env == {"MQTT_SERVER": "tcp://core-mosquitto:1883", "MQTT_USER": "addons", "MQTT_PASSWORD": "x"}


def test_backup_runs_once_per_night():
    assert not run.backup_due(datetime(2027, 1, 2, 2, 29), "2027-01-01")
    assert run.backup_due(datetime(2027, 1, 2, 2, 30), "2027-01-01")
    assert not run.backup_due(datetime(2027, 1, 2, 2, 31), "2027-01-02")


def test_frontend_uses_relative_addresses():
    """In der Seitenleiste von Home Assistant liegt die App unter /api/hassio_ingress/<Schlüssel>/."""
    for name in ("app.js", "akku.js", "settings.js"):
        assert not re.search(r"""['"`]/api/""", (ROOT / "app/static" / name).read_text()), name
    assert not re.search(r"""(?:href|src)="/""", (ROOT / "app/static/index.html").read_text())
