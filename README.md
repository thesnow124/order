# order

本地 AI 助手（CLI）。

## 目标能力
- 读写文件 / 写代码：通过内置 `read/edit/write` 工具
- 跑 bash：通过内置 `bash` 工具
- 联网搜索：`web_search`（Serper）
- Python 临时执行：`python_run`
- 项目索引：`index_build` / `index_query`
- 自举扩展：`generate_tool` / `generate_skill` + `reload_runtime`

## 技术栈
- TypeScript
- `@mariozechner/pi-agent-core`
- `@mariozechner/pi-coding-agent`
- 模型：`GLM-4.7`（配置驱动）

## 环境变量
默认按 `.order/config.json` 的 `apiKeyEnv` 读取：
- `ZHIPUAI_API_KEY`
- `SERPER_API_KEY`

可选：
- `OPENAI_BASE_URL`（仅当你切回 OpenAI 并配置了 `ai.baseUrlEnv`）
- `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`（若配置了 `network.*ProxyEnv`）
- `ORDER_LOG_LEVEL=debug|info|warn|error`
- `ORDER_PYTHON_BIN`（默认 `python3`）

也可以直接在 `.order/config.json` 中填写 `ai.apiKey`、`ai.baseUrl` 与 `webSearch.apiKey`，不依赖环境变量。

## 配置文件
路径：`.order/config.json`

示例：
```json
{
  "projectRoot": ".",
  "ai": {
    "provider": "zai",
    "model": "glm-4.7",
    "baseUrl": "https://open.bigmodel.cn/api/paas/v4",
    "thinkingLevel": "medium",
    "apiKeyEnv": "ZHIPUAI_API_KEY"
  },
  "webSearch": {
    "provider": "serper",
    "num": 8,
    "timeoutMs": 20000,
    "endpoint": "https://google.serper.dev",
    "apiKeyEnv": "SERPER_API_KEY"
  },
  "index": {
    "enabled": true,
    "path": ".order/index/repo_index.json"
  },
  "python": {
    "bin": "python3",
    "defaultTimeoutMs": 120000,
    "maxTimeoutMs": 600000
  },
  "network": {
    "httpProxyEnv": "HTTP_PROXY",
    "httpsProxyEnv": "HTTPS_PROXY",
    "allProxyEnv": "ALL_PROXY"
  },
  "logging": {
    "level": "info",
    "printRawModelOutput": false
  }
}
```

若你本机固定走代理，也可以直接写成：
```json
"network": {
  "httpProxy": "http://127.0.0.1:7890",
  "httpsProxy": "http://127.0.0.1:7890",
  "allProxy": "http://127.0.0.1:7890"
}
```

## 命令
```bash
# 单轮执行
order run "帮我分析当前仓库的构建失败原因并给修复建议"

# 交互会话
order chat

# 列出工具与技能
order tool list

# 重新扫描资源（会话内热加载请用 /reload-runtime）
order tool reload

# 手动构建索引
order index build
```

## 热加载与自举
1. 当现有工具无法完成任务时，调用 `generate_tool` 或 `generate_skill`
2. `reload_runtime` 会返回重载指引；需要用户在会话中手动输入 `/reload-runtime`
3. 继续原任务，运行时会使用新工具/新技能

## 目录说明
- `src/cli`：命令入口与子命令
- `src/runtime`：planner/executor/reporter/agent
- `src/tools`：核心工具实现
- `src/tools_generated`：自动生成工具
- `src/skills_generated`：自动生成技能
- `.order/index`：索引文件
- `.order/cache`：运行缓存

## 开发
```bash
npm install
npm run typecheck
npm run dev -- run "hello"
```

按这个顺序就能启动并使用：

1. 进入项目并加载环境变量

source ~/.zshrc
cd /Users/gaoshuanglong/IdeaProjects/order

2. 安装依赖并构建

npm install
npm run build

3. 启动方式（二选一）

- 开发模式（推荐，直接跑 TS）：

npm run dev -- chat

- 构建后运行：

node dist/cli/main.js chat

4. 常用命令

# 单次任务
node dist/cli/main.js run "帮我分析这个项目结构"

# 查看工具和技能
node dist/cli/main.js tool list

# 重扫工具/技能资源
node dist/cli/main.js tool reload

# 构建索引
node dist/cli/main.js index build
