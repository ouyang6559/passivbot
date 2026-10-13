"""静态监控面板资源包。

将此目录声明为 Python 包，是为了让 index.html / dashboard.js / dashboard.css
能够被打包进 wheel（见 setup.py 的 package_data），
从而在 Docker 等仅安装 wheel 的部署环境中，
`monitor_relay.py` 依然能通过
`Path(__file__).resolve().parent / "monitor_dashboard_static"` 找到面板文件。
"""