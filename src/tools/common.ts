import type { AgentToolResult } from "@mariozechner/pi-agent-core";
import type { ToolResult } from "../types/tool.js";

/**
 * 将任意对象包装成 AgentToolResult。
 * 统一用 JSON 文本输出，便于模型继续解析链路结果。
 */
export function toJsonToolResult(payload: unknown): AgentToolResult<unknown> {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    details: payload,
  };
}

/**
 * 统一错误结果包装。
 */
export function toErrorToolResult(code: string, message: string, detail?: unknown): AgentToolResult<unknown> {
  return toJsonToolResult({
    ok: false,
    error: {
      code,
      message,
      detail,
    },
  });
}

/**
 * 标准化工具执行结果（兼容 ToolResult 协议与普通对象）。
 */
export function normalizeToolResult(result: unknown): ToolResult {
  if (
    typeof result === "object" &&
    result !== null &&
    "ok" in result &&
    typeof (result as { ok: unknown }).ok === "boolean"
  ) {
    return result as ToolResult;
  }

  return {
    ok: true,
    data: result,
  };
}

/**
 * 尝试从 stdout 中提取 JSON（容忍前置日志）。
 */
export function parseJsonFromStdout(stdout: string): unknown {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    // 兼容“前面有日志，最后一段是 JSON”的情况。
    const match = trimmed.match(/({[\s\S]*}|\[[\s\S]*])\s*$/);
    if (!match?.[1]) {
      throw new Error("stdout 不是合法 JSON");
    }
    return JSON.parse(match[1]);
  }
}
