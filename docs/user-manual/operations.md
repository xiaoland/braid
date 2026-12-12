# Braid 运维

## 升级与恢复

用候选版本检查现有实例。替换实例名后执行以下命令。

```sh
braid doctor --instance KEY
braid migrate plan --instance KEY
```

停掉旧服务，再运行 `braid migrate apply --instance KEY`。保留迁移前备份。
回退到无法读取新 schema 的版本时，把迁移前备份恢复到独立的运行目录。
不要让两个进程同时管理同一个实例。

升级二进制不会更新已安装的 Pi 材料。把[新材料](../../native/pi/README.md)
安装到新目录，切换配置前用 `braid doctor --config PATH` 检查会话兼容性。
如果停止状态仍未确认，先查清原执行是否结束。更换凭据或恢复 API 配额后，
已阻塞的工作项可能仍需 `braid assignment reactivate`。重启不会重置 GitHub 配额。

## OpenTelemetry

采样记录可能包含凭据、完整工具输出和对话。按同等敏感级别限制读写、备份和保留期。
本机可用 [Console](console.md) 保存并查询原始证据。以下步骤适用于外部 Grafana 后端。

### 临时验证

仅使用合成数据。用本地 Docker 从源码目录启动服务。

```sh
docker compose -p braid-observability -f deploy/compose.observability.yaml up -d
```

在现有配置的 `[telemetry]` 中设置 `endpoint = "http://127.0.0.1:14318"` 和
`sample_ratio = 1.0`，然后执行探针。

```sh
braid telemetry probe --config /path/to/config.toml --marker CONTROLLED_PROBE --json
curl -fsS http://127.0.0.1:18888/metrics | grep -E 'otelcol_(receiver|exporter)_.*(accepted|refused|sent|failed)'
```

在 [Grafana Explore](http://127.0.0.1:3300) 中用探针返回的 trace ID 查询
Tempo 和 Loki。默认服务名对应的 Loki 查询为
`{service_name="braid"} | trace_id="<trace_id>"`。在 Prometheus 查询
`braid_telemetry_probes_total`。SDK 发送成功后仍需确认后端可读。
测试结束后恢复采样设置。以下命令会销毁本次临时数据。

```sh
docker compose -p braid-observability -f deploy/compose.observability.yaml down -v
```

### 单机持久存储

仅在可信主机上使用。Grafana 查询需要登录，同机用户仍可访问接收端口，
Docker 管理员可读取全部证据。避免向公网开放这些端口。
以下命令从源码目录创建独立配置和持久卷，设置七天保留期。

```sh
umask 077
managed="$HOME/.braid-inkcre/observability/dogfood2"
mkdir -p "$managed"
chmod 700 "$managed"
cp deploy/compose.observability*.yaml deploy/otel-collector.example.yaml \
   deploy/loki.observability.yaml deploy/start-dogfood-lgtm.sh "$managed/"
cd "$managed"
sed 's/retention_period: 24h/retention_period: 168h/' loki.observability.yaml > loki.tmp
mv loki.tmp loki.observability.yaml
test -e grafana-admin-password || openssl rand -hex 32 > grafana-admin-password
chmod 600 grafana-admin-password
chmod 644 otel-collector.example.yaml loki.observability.yaml start-dogfood-lgtm.sh
docker compose -p braid-dogfood2 -f compose.observability.yaml \
  -f compose.observability.dogfood.yaml config --quiet
docker compose -p braid-dogfood2 -f compose.observability.yaml \
  -f compose.observability.dogfood.yaml up -d
```

先以合成探针检查未登录访问 `/api/datasources` 返回 401，登录后可查询，
重启后记录仍在。管理员名为 `admin`。初始化后通过 Grafana 修改密码，
只替换引导文件不会更改账户密码。删除异步进行，备份另行管理。

在上面的私有目录内，用相同项目名和两个 Compose 文件执行 `stop` 可保留数据。
仅在确认销毁时执行 `down -v`，它会删除持久卷。
