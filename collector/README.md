# Qollect Collector

一个轻量的剪贴板文本与聊天上下文归档服务（JSONL 文件落盘，不使用数据库，也不维护客户端待上传队列；视觉 AI 解析仅在客户端发送截图且配置 `QOLLECT_AI_API_KEY` 时按需启用）。

## AI 与部署入口

后续让 AI 部署或修改此服务时，先阅读本 README。它是 Collector 部署方式、环境变量、网络边界和 HTTP 契约的唯一入口；不要把桌面客户端的 `npm run tauri build` / Release 流程用于此服务。

按任务继续读取：

| 场景 | 必读文件 |
| --- | --- |
| 已有 Caddy/Nginx 等 HTTPS 反向代理 | `docker-compose.yml`、`.env.example` |
| 没有反向代理，需要本服务自动申请 HTTPS 证书 | `docker-compose.standalone.yml`、`Caddyfile`、`.env.example` |
| 修改 Collector 接收、鉴权、文本截断、归档或保留规则 | `main.go`、`main_test.go` |
| 发布多架构 Docker 镜像 | `../.github/workflows/collector-image.yml` |

`docker-compose.yml` 和 `docker-compose.standalone.yml` 只能选择一个：前者复用已有反向代理，后者自带 Caddy 并独占宿主机 `80/443`。

## 启动

```bash
cp .env.example .env
# 编辑 .env，至少替换 QOLLECT_TOKEN
mkdir -p data && chown 1000:1000 data
docker compose up -d
```

容器默认以非 root 用户 `1000:1000` 运行（可通过 `.env` 中 `QOLLECT_UID`/`QOLLECT_GID` 对齐宿主机 `./data` 属主）。

默认 Compose 只启动 Collector，并绑定到 `127.0.0.1:18080`，适合复用服务器已有的 Caddy/Nginx。现有反向代理转发到 `http://127.0.0.1:18080` 即可。

没有现成反向代理时使用独立模式：

```bash
docker compose -f docker-compose.standalone.yml up -d
```

独立模式会启动一个 Caddy，并占用宿主机 `80/443`。先在 `.env` 中设置真实域名，Caddy 会自动申请和续期 HTTPS 证书。镜像尚未存在或需要本地开发时，增加 `--build` 即可。

如果服务器已有 Caddy，不要启动独立模式，避免两个容器竞争 `80/443`。

默认 Compose 使用 GHCR 公共镜像。GHCR 允许公开匿名拉取；GitHub Actions 使用仓库自带的 `GITHUB_TOKEN` 推送，不需要额外配置镜像仓库密码。

## 镜像发布

GitHub Actions 在推送 `collector-v0.1.0` 这类标签时发布 GHCR 镜像。首次发布后，需要在 GitHub Package 设置中将该包设为 Public，用户即可匿名拉取。

任何公共镜像仓库都要求推送方认证；“公共”指匿名拉取，不代表可以匿名推送。因此本项目先只使用 GHCR，不把国内镜像仓库作为发布前置条件。后续如果确实需要国内镜像，再增加同步步骤即可。

日志会写入 `./data`，按服务端时区归档：

```text
data/events/2026/08/22.jsonl
```

## 接口

健康检查不需要 Token：

```text
GET /healthz
```

上传接口需要 Bearer Token：

```text
POST /v1/clipboard-events
Authorization: Bearer <QOLLECT_TOKEN>
Content-Type: application/json
```

请求示例：

```json
{
  "event_id": "local-item-id",
  "captured_at": "2026-08-22T10:20:30.000Z",
  "content_type": "text/plain",
  "content": "clipboard text",
  "ai_tags": ["project", "research"],
  "source_app": "example.exe"
}
```

客户端会每 5 分钟批量上传最近 24 小时内尚未上传的文本和链接记录；用户点击“立即同步”时会立刻执行同一批处理。`ai_tags` 是可选字段，仅包含客户端本地 AI 生成的标签；没有生成标签时会省略，用户手动标签不会上传。

聊天上下文快照接口：

```text
POST /v1/context-snapshots
Authorization: Bearer <QOLLECT_TOKEN>
Content-Type: application/json
```

请求示例（本地 OCR 模式，直接传输客户端提取的对话流）：

```json
{
  "captured_at": "2026-11-01T12:00:00Z",
  "source_app": "企业微信",
  "window_title": "项目群",
  "engine": "local_ocr",
  "messages": [
    { "speaker": "我", "role": "user", "content": "好的马上处理" },
    { "speaker": "张三", "role": "peer", "content": "麻烦尽快" }
  ]
}
```

请求示例（服务端大模型模式，传输截图由服务端视觉 AI 解析）：

```json
{
  "captured_at": "2026-11-01T12:00:00Z",
  "source_app": "企业微信",
  "window_title": "项目群",
  "image_format": "jpeg",
  "image_base64": "..."
}
```

- 若请求体已携带 `messages`（客户端本地 OCR 模式），Collector 直接结构化归档，跳过外部 AI 模型调用，实现 0 费用极速入库。
- 若仅携带 `image_base64`（服务端大模型模式），且配置了 `QOLLECT_AI_API_KEY`（如硅基流动 SiliconFlow 或通义千问），服务端会自动异步调用多模态视觉模型（如 `Qwen/Qwen3-VL-32B-Instruct`）解析聊天截图中的发言人与连续对话，清洗后结构化归档到 `data/context/YYYY/MM/DD.jsonl`。未配置 AI Key 时仅保留快照元数据。

只接受文本类型。图片、二进制和其他类型会返回 `415`。超过 `QOLLECT_MAX_TEXT_CHARS` 的文本只保存前 `QOLLECT_PREVIEW_CHARS` 个 Unicode 字符，并标记 `truncated: true`，同时保留原始字符数和 SHA-256。

每个来源 IP 每分钟最多接受 120 条上传请求；超过后返回 `429`。这是一个轻量防刷限制，公网部署仍建议放在 HTTPS 反向代理和防火墙后面。

服务只保留成功接收的事件。客户端上传失败不会在 Collector 侧形成长期积压；过期 JSONL 文件会按 `QOLLECT_RETENTION_DAYS` 自动清理。

生产环境建议把服务放在现有 HTTPS 反向代理后面，不要直接把 HTTP 端口暴露到公网。
