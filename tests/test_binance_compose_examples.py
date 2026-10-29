from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest


ROOT = Path(__file__).resolve().parents[1] / "container" / "examples"
ENVIRONMENTS = [
    ("testnet-usdt", "passivbot-demo", "binance_my_user_01", 8765),
    ("production-usdt", "passivbot-production", "binance_mainnet_01", 8766),
]


@pytest.fixture
def compose_config(tmp_path):
    if not shutil.which("docker"):
        pytest.skip("需要 Docker Compose 命令，只解析配置，不连接守护进程")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("PB_", "COMPOSE_"))}
    check = subprocess.run(["docker", "compose", "version"], capture_output=True, env=env)
    if check.returncode:
        pytest.skip("需要 Docker Compose 插件")

    def parse(directory, settings=None, *, success=True):
        # 使用临时目录与虚构密码，绝不加载部署目录的本地私有设置。
        work = tmp_path / directory
        work.mkdir(exist_ok=True)
        shutil.copyfile(ROOT / directory / "docker-compose.yaml", work / "docker-compose.yaml")
        (work / ".env").write_text(
            "".join(f"{key}={value}\n" for key, value in (settings or {}).items())
        )
        result = subprocess.run(
            ["docker", "compose", "config", "--no-path-resolution", "--format", "json"],
            cwd=work, env=env, capture_output=True, text=True,
        )
        if not success:
            assert result.returncode != 0
            return result.stderr
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)

    return parse


@pytest.mark.parametrize("directory,project,user,port", ENVIRONMENTS)
def test_defaults_and_mount_permissions(compose_config, directory, project, user, port):
    config = compose_config(directory, {"PB_MONITOR_PASSWORD": "offline-test-only"})
    assert config["name"] == project
    bot = config["services"]["passivbot"]
    monitor = config["services"]["monitor"]
    assert "container_name" not in bot and "container_name" not in monitor
    assert bot["working_dir"] == "/app"
    assert bot["environment"]["PB_USER"] == user
    assert "PB_FILL_CACHE_ROOT" not in bot["environment"]
    assert "PB_DEFAULT_QUOTE" not in bot["environment"]
    assert "PB_MONITOR_PASSWORD" not in bot["environment"]
    assert monitor["ports"][0]["published"] == str(port)
    assert monitor["ports"][0]["target"] == 8765
    assert monitor["ports"][0]["host_ip"] == "127.0.0.1"
    assert "depends_on" not in monitor
    assert monitor["environment"]["PB_PNL_TIMEZONE"] == "Asia/Shanghai"
    assert monitor["environment"]["PB_MONITOR_USERNAME"] == "admin"
    for service in (bot, monitor):
        for mount in service["volumes"]:
            assert mount["source"].startswith("./")
            assert mount["target"].startswith("/")
    bot_mounts = {m["target"]: m for m in bot["volumes"]}
    for target in ("/data/config.json", "/data/api-keys.json", "/app/configs/custom_endpoints.json"):
        assert bot_mounts[target]["read_only"]
        assert bot_mounts[target]["bind"].get("create_host_path", False) is False
    assert bot_mounts["/data/config.json"]["source"] == "./configs/pb_xmr.json"
    monitor_mounts = {m["target"]: m for m in monitor["volumes"]}
    assert monitor_mounts["/data/monitor"]["source"] == bot_mounts["/data/monitor"]["source"]
    assert monitor_mounts["/data/monitor"]["read_only"]
    cache = monitor_mounts["/data/caches/fill_events"]
    assert cache["source"] == bot_mounts["/app/caches"]["source"] + "/fill_events"
    assert cache["read_only"]
    assert not monitor_mounts["/data/notify"].get("read_only", False)
    assert all("api-keys" not in m["source"] for m in monitor["volumes"])
    args = monitor["command"]
    assert args[args.index("--fill-cache-root") + 1] == "/data/caches/fill_events"
    assert args[args.index("--allowed-origin") + 1] == f"http://localhost:{port}"
    assert args[args.index("--notify-mode") + 1] == "web"


@pytest.mark.parametrize("directory,project,user,port", ENVIRONMENTS)
def test_deployment_overrides_do_not_change_internal_paths(compose_config, directory, project, user, port):
    config = compose_config(directory, {
        "COMPOSE_PROJECT_NAME": "offline-check", "PB_IMAGE": "example.invalid/bot:v1",
        "PB_USER": "offline-account", "PB_CONFIG_FILE": "other.json",
        "PB_MONITOR_PASSWORD": "offline-test-only", "PB_MONITOR_PORT": "9876",
        "PB_MONITOR_BIND_IP": "0.0.0.0", "PB_MONITOR_ALLOWED_ORIGIN": "https://monitor.example.com",
        "PB_PNL_TIMEZONE": "UTC", "PB_NOTIFY_MODE": "off",
    })
    assert config["name"] == "offline-check"
    bot = config["services"]["passivbot"]
    monitor = config["services"]["monitor"]
    assert bot["image"] == monitor["image"] == "example.invalid/bot:v1"
    assert bot["environment"]["PB_USER"] == "offline-account"
    assert bot["environment"]["PB_CONFIG_PATH"] == "/data/config.json"
    assert bot["volumes"][0]["source"] == "./configs/other.json"
    assert monitor["ports"][0]["published"] == "9876"
    assert monitor["ports"][0]["target"] == 8765
    assert monitor["ports"][0]["host_ip"] == "0.0.0.0"
    assert "https://monitor.example.com" in monitor["command"]
    assert monitor["environment"]["PB_PNL_TIMEZONE"] == "UTC"
    assert monitor["command"][-1] == "off"


@pytest.mark.parametrize("directory,project,user,port", ENVIRONMENTS)
@pytest.mark.parametrize("password", [None, ""])
def test_missing_panel_password_is_rejected(compose_config, directory, project, user, port, password):
    settings = {} if password is None else {"PB_MONITOR_PASSWORD": password}
    assert "PB_MONITOR_PASSWORD" in compose_config(directory, settings, success=False)


def test_environment_templates_are_complete_and_separate():
    for directory, project, user, port in ENVIRONMENTS:
        path = ROOT / directory
        settings = dict(line.split("=", 1) for line in (path / ".env.example").read_text().splitlines()
                        if line and not line.startswith("#"))
        assert settings["COMPOSE_PROJECT_NAME"] == project
        assert settings["PB_MONITOR_PASSWORD"] == settings["PB_MONITOR_SMTP_PASSWORD"] == ""
        assert all(value for key, value in settings.items()
                   if key not in {"PB_MONITOR_PASSWORD", "PB_MONITOR_SMTP_PASSWORD"})
        keys = json.loads((path / "api-keys.example.json").read_text())[user]
        assert keys["key"] == keys["secret"] == ""
        assert keys["quote"] == "USDT"
        demo = directory == "testnet-usdt"
        assert keys["options"]["enableDemoTrading"] is demo
        endpoints = json.loads((path / "custom_endpoints.json").read_text())["exchanges"]["binanceusdm"]
        assert endpoints["disable_ws"] is demo
        rewrites = endpoints["rest"]["rewrite_domains"]
        assert rewrites == ({"fapi.binance.com": "demo-fapi.binance.com",
                             "api.binance.com": "demo-api.binance.com"} if demo else {})
        # 原始配置显式禁止将缺失文件创建成目录，展开结果可能省略值为假的字段。
        import yaml
        raw = yaml.safe_load((path / "docker-compose.yaml").read_text())
        file_mounts = raw["services"]["passivbot"]["volumes"][:3]
        assert all(m["bind"]["create_host_path"] is False for m in file_mounts)
        strategy = json.loads((path / "configs/pb_xmr.json").read_text())
        assert strategy["live"]["user"] == user
        assert {"bot", "live", "backtest", "optimize"}.issubset(strategy)
        assert (path / "notify/notify.json").is_file()


@pytest.mark.parametrize("directory,project,user,port", ENVIRONMENTS)
def test_endpoints_apply_to_installed_ccxt_without_network(directory, project, user, port):
    import ccxt
    from urllib.parse import urlsplit

    from custom_endpoint_overrides import apply_rest_overrides_to_ccxt, load_custom_endpoint_config

    # 仅构造无密钥客户端并检查 URL，不加载市场、不发送请求。
    path = ROOT / directory
    client = ccxt.binanceusdm()
    original = dict(client.urls["api"])
    override = load_custom_endpoint_config(str(path / "custom_endpoints.json")).get_override("binanceusdm")
    apply_rest_overrides_to_ccxt(client, override)
    demo = directory == "testnet-usdt"
    if demo:
        futures = [value for key, value in client.urls["api"].items() if key.startswith("fapi")]
        assert futures
        assert all(urlsplit(value).hostname == "demo-fapi.binance.com" for value in futures)
        assert urlsplit(client.urls["api"]["public"]).hostname == "demo-api.binance.com"
    else:
        assert client.urls["api"] == original
        assert urlsplit(client.urls["api"]["fapiPrivate"]).hostname == "fapi.binance.com"
