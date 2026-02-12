import type { JsonSchema } from "./schemas.js";

/**
 * 统一工具结果结构。
 * ok=true 表示执行成功，ok=false 表示可预期失败。
 */
export type ToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; detail?: unknown } };

/**
 * 生成工具的元数据。
 * runtime 用于决定执行方式（python/ts）。
 */
export type ToolMetadata = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  runtime?: "python" | "ts";
  entry?: string;
};

/**
 * 工具执行上下文。
 * cwd：当前项目目录；sessionId：用于日志关联。
 */
export type ToolContext = {
  cwd: string;
  sessionId: string;
  runId: string;
};

/**
 * 生成工具解析后的定义。
 */
export type GeneratedToolDefinition = {
  dir: string;
  metadataPath: string;
  entryPath: string;
  metadata: ToolMetadata;
};
