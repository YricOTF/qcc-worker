# qcc-worker

企查查 MCP 中转（给「老胡知识库」网页用）。

- `worker.mjs`：中转代码（CORS + 工商/主要人员/实控人/概况 四个工具聚合）
- 环境变量：`QCC_TOKEN` = `Bearer <企查查 API Key>`
- 接口：`POST /` body `{"name":"贵州茅台"}` → 返回 `{ok,data}`
