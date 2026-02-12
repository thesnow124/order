# tools_generated

此目录用于存放 AI 自动生成的工具。

每个工具建议结构：
- `tool.json`：工具元数据与输入输出 schema
- `index.ts` 或 `tool.py`：工具实现
- `README.md`：能力说明与后续维护备注

生成后在会话中执行：
- `/reload-runtime`
- 或调用工具 `reload_runtime`

即可热加载并生效。
