"""Die Compose-Datei für den Synology Container Manager muss zur Haupt-Compose-Datei passen."""
import re
from pathlib import Path

import pytest

yaml = pytest.importorskip("yaml")
ROOT = Path(__file__).resolve().parents[2]


def services(name):
    text = re.sub(r"\$\{[^}]*\}", "X", (ROOT / name).read_text())  # ${VAR:-…} aus der .env-Variante
    return yaml.safe_load(text)["services"]


def test_synology_compose_matches_main():
    main = {k: v for k, v in services("docker-compose.yml").items() if "dev" not in v.get("profiles", [])}
    syn = services("synology/docker-compose.yml")
    assert syn.keys() == main.keys()
    for name, m in main.items():
        s = syn[name]
        assert s["image"].rsplit(":", 1)[0] == m["image"].rsplit(":", 1)[0], name
        assert set(m.get("environment", {})) - {"VM_DELETE_KEY"} <= set(s["environment"]), name
        targets = lambda svc: sorted(v.split(":")[1] for v in svc.get("volumes", []))  # noqa: E731
        assert targets(s) == targets(m), name
        ports = lambda svc: sorted(p.split(":")[-1] for p in svc.get("ports", []))  # noqa: E731
        assert ports(s) == ports(m), name
        assert s.get("depends_on") == m.get("depends_on"), name
        assert s["restart"] == "unless-stopped", name
        assert all(isinstance(v, str) for v in s.get("environment", {}).values()), name
    flags = lambda svc: sorted(c.split("=")[0] for c in svc["command"])  # noqa: E731
    assert flags(syn["victoriametrics"]) == flags(main["victoriametrics"])


def test_synology_compose_is_plain():
    """Der Container Manager verträgt keine YAML-Anker, Merge-Keys oder x-Blöcke – also schlicht und ASCII."""
    text = (ROOT / "synology/docker-compose.yml").read_text()
    assert text.isascii()
    assert not re.search(r"^x-|&\w|\*\w|<<:", text, re.M)
    syn = yaml.safe_load(text)
    assert set(syn) == {"services"}


def test_synology_compose_repeated_values_match():
    syn = services("synology/docker-compose.yml")
    env = {name: svc.get("environment", {}) for name, svc in syn.items()}
    assert env["mosquitto"]["MQTT_PASSWORD"] == env["telegraf"]["MQTT_PASSWORD"]
    for k in ("HOFWATT_FAKTOR_Z1", "HOFWATT_FAKTOR_Z2", "HOFWATT_LEISTUNG_INVERTIERT"):
        assert env["telegraf"][k] == env["app"][k], k
    key = next(c for c in syn["victoriametrics"]["command"] if c.startswith("-deleteAuthKey="))
    assert key.split("=", 1)[1] == env["backup"]["VM_DELETE_KEY"]


def test_database_port_is_not_open_to_the_network():
    """VictoriaMetrics nimmt Messwerte ohne Anmeldung an – der Port gehört ohne ausdrückliche Wahl nur der NAS selbst."""
    assert services("synology/docker-compose.yml")["victoriametrics"]["ports"] == ["127.0.0.1:8428:8428"]
    assert '- "${VM_BIND:-127.0.0.1}:${VM_PORT:-8428}:8428"' in (ROOT / "docker-compose.yml").read_text()
