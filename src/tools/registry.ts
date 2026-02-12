import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import type { ToolDefinition } from "@mariozechner/pi-coding-agent";
import { Type, type TSchema } from "@sinclair/typebox";
import { normalizeToolResult, parseJsonFromStdout, toJsonToolResult } from "./common.js";
import type { JsonSchema } from "../types/schemas.js";
import type {
  GeneratedToolDefinition,
  ToolContext,
  ToolMetadata,
  ToolResult,
} from "../types/tool.js";
import type { OrderLogger } from "../runtime/logger.js";

export type GeneratedToolSummary = {
  name: string;
  description: string;
  runtime: "python" | "ts";
  dir: string;
  entryPath: string;
};

const GENERATED_TOOL_DIRS = [
  path.join("src", "tools_generated"),
  path.join(".order", "generated-tools"),
];

/**
 * 扫描 generated tools。
 *
 * 目录约定：
 * - src/tools_generated/<toolDir>/tool.json
 * - .order/generated-tools/<toolDir>/tool.json（兼容保留）
 */
export function discoverGeneratedTools(params: {
  orderRoot: string;
  logger?: OrderLogger;
}): GeneratedToolDefinition[] {
  const logger = params.logger;
  const found = new Map<string, GeneratedToolDefinition>();

  for (const relativeDir of GENERATED_TOOL_DIRS) {
    const absoluteDir = path.join(params.orderRoot, relativeDir);
    if (!fs.existsSync(absoluteDir)) {
      continue;
    }

    const dirents = fs.readdirSync(absoluteDir, { withFileTypes: true });
    for (const item of dirents) {
      if (!item.isDirectory()) {
        continue;
      }

      const toolDir = path.join(absoluteDir, item.name);
      const metadataPath = path.join(toolDir, "tool.json");
      if (!fs.existsSync(metadataPath)) {
        continue;
      }

      try {
        const raw = fs.readFileSync(metadataPath, "utf-8");
        const metadata = JSON.parse(raw) as ToolMetadata;

        if (!metadata?.name || !metadata?.description || !metadata?.inputSchema) {
          logger?.warn("跳过无效 generated tool（元数据不完整）", {
            phase: "tool_discovery",
            status: "skip",
            metadataPath,
          });
          continue;
        }

        const runtime = metadata.runtime ?? inferRuntimeFromEntry(metadata.entry);
        const entryPath = resolveEntryPath(toolDir, metadata);
        if (!fs.existsSync(entryPath)) {
          logger?.warn("跳过 generated tool（入口文件不存在）", {
            phase: "tool_discovery",
            status: "skip",
            toolName: metadata.name,
            entryPath,
          });
          continue;
        }

        found.set(metadata.name, {
          dir: toolDir,
          metadataPath,
          entryPath,
          metadata: {
            ...metadata,
            runtime,
          },
        });
      } catch (error) {
        logger?.warn("解析 generated tool 失败，已跳过", {
          phase: "tool_discovery",
          status: "skip",
          metadataPath,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return Array.from(found.values()).sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
}

/**
 * 返回简化后的 generated tool 列表（给 CLI 展示）。
 */
export function listGeneratedToolSummaries(params: {
  orderRoot: string;
  logger?: OrderLogger;
}): GeneratedToolSummary[] {
  return discoverGeneratedTools(params).map((item) => ({
    name: item.metadata.name,
    description: item.metadata.description,
    runtime: item.metadata.runtime ?? "ts",
    dir: item.dir,
    entryPath: item.entryPath,
  }));
}

/**
 * 将 generated tool 转为 pi-coding-agent 可注册工具。
 */
export function createGeneratedToolDefinitions(params: {
  orderRoot: string;
  projectRoot: string;
  logger: OrderLogger;
}): ToolDefinition[] {
  const discovered = discoverGeneratedTools({
    orderRoot: params.orderRoot,
    logger: params.logger.child("tool_discovery"),
  });

  return discovered.map((definition) => {
    const inputSchema = jsonSchemaToTypeBox(definition.metadata.inputSchema);

    return {
      name: definition.metadata.name,
      label: `Generated: ${definition.metadata.name}`,
      description: `${definition.metadata.description}（generated）`,
      parameters: inputSchema,
      async execute(toolCallId, toolArgs, signal, _onUpdate, ctx) {
        const log = params.logger.child(`generated/${definition.metadata.name}`);

        const toolContext: ToolContext = {
          cwd: params.projectRoot,
          sessionId: ctx.sessionManager.getSessionId(),
          runId: toolCallId,
        };

        log.info("开始执行 generated tool", {
          phase: "tool_execution",
          status: "ok",
          toolName: definition.metadata.name,
          runtime: definition.metadata.runtime,
          entryPath: definition.entryPath,
        });

        const result = await executeGeneratedTool({
          definition,
          args: toolArgs as Record<string, unknown>,
          signal,
          ctx: toolContext,
        });

        log.info("generated tool 执行结束", {
          phase: "tool_execution",
          status: result.ok ? "ok" : "fail",
          toolName: definition.metadata.name,
        });

        return toJsonToolResult(result);
      },
    } satisfies ToolDefinition<TSchema>;
  });
}

function resolveEntryPath(toolDir: string, metadata: ToolMetadata): string {
  const defaultEntry = metadata.runtime === "python" ? "tool.py" : "index.ts";
  const entry = metadata.entry?.trim() || defaultEntry;
  return path.resolve(toolDir, entry);
}

function inferRuntimeFromEntry(entry?: string): "python" | "ts" {
  if (entry?.toLowerCase().endsWith(".py")) {
    return "python";
  }
  return "ts";
}

async function executeGeneratedTool(params: {
  definition: GeneratedToolDefinition;
  args: Record<string, unknown>;
  signal?: AbortSignal;
  ctx: ToolContext;
}): Promise<ToolResult> {
  const runtime = params.definition.metadata.runtime ?? "ts";
  if (runtime === "python") {
    return await executePythonGeneratedTool(params);
  }
  return await executeTypeScriptGeneratedTool(params);
}

async function executeTypeScriptGeneratedTool(params: {
  definition: GeneratedToolDefinition;
  args: Record<string, unknown>;
  ctx: ToolContext;
}): Promise<ToolResult> {
  try {
    const moduleUrl = `${pathToFileURL(params.definition.entryPath).href}?v=${Date.now()}`;
    const imported = (await import(moduleUrl)) as {
      run?: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
    };

    if (typeof imported.run !== "function") {
      return {
        ok: false,
        error: {
          code: "ERR_GENERATED_TS_ENTRY",
          message: "generated TS 工具缺少 run(args, ctx) 导出函数。",
          detail: { entryPath: params.definition.entryPath },
        },
      };
    }

    const raw = await imported.run(params.args, params.ctx);
    return normalizeToolResult(raw);
  } catch (error) {
    return {
      ok: false,
      error: {
        code: "ERR_GENERATED_TS_EXEC",
        message: "执行 generated TS 工具失败。",
        detail: {
          entryPath: params.definition.entryPath,
          error: error instanceof Error ? error.message : String(error),
          hint: "如果你在 dist 模式运行且入口为 .ts，建议改为 python runtime 或使用 npm run dev。",
        },
      },
    };
  }
}

async function executePythonGeneratedTool(params: {
  definition: GeneratedToolDefinition;
  args: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<ToolResult> {
  return await new Promise((resolve) => {
    const pythonBin = (process.env.ORDER_PYTHON_BIN ?? "python3").trim();
    const child = spawn(pythonBin, [params.definition.entryPath], {
      cwd: path.dirname(params.definition.entryPath),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill("SIGKILL");
      resolve({
        ok: false,
        error: {
          code: "ERR_GENERATED_PY_TIMEOUT",
          message: "generated Python 工具执行超时。",
          detail: { entryPath: params.definition.entryPath },
        },
      });
    }, 120_000);

    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill("SIGKILL");
      clearTimeout(timeout);
      resolve({
        ok: false,
        error: {
          code: "ERR_GENERATED_PY_ABORTED",
          message: "generated Python 工具被中断。",
        },
      });
    };

    params.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf-8");
    child.stderr.setEncoding("utf-8");

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.once("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      params.signal?.removeEventListener("abort", onAbort);
      resolve({
        ok: false,
        error: {
          code: "ERR_GENERATED_PY_EXEC",
          message: "调用 Python 子进程失败。",
          detail: error instanceof Error ? error.message : String(error),
        },
      });
    });

    child.once("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      params.signal?.removeEventListener("abort", onAbort);

      if (code !== 0) {
        resolve({
          ok: false,
          error: {
            code: "ERR_GENERATED_PY_EXIT",
            message: `generated Python 工具退出码非 0（${code ?? "unknown"}）。`,
            detail: {
              stdout,
              stderr,
            },
          },
        });
        return;
      }

      try {
        const parsed = parseJsonFromStdout(stdout);
        resolve(normalizeToolResult(parsed));
      } catch (error) {
        resolve({
          ok: false,
          error: {
            code: "ERR_GENERATED_PY_OUTPUT",
            message: "generated Python 工具输出不是合法 JSON。",
            detail: {
              stdout,
              stderr,
              error: error instanceof Error ? error.message : String(error),
            },
          },
        });
      }
    });

    child.stdin.write(JSON.stringify(params.args ?? {}));
    child.stdin.end();
  });
}

function jsonSchemaToTypeBox(schema: JsonSchema | undefined): TSchema {
  if (!schema) {
    return Type.Any();
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    // 这里用 Unsafe 兼容混合 enum（含 null）场景，避免 TypeBox 字面量泛型限制。
    return Type.Unsafe({
      enum: schema.enum,
      description: schema.description,
    });
  }

  switch (schema.type) {
    case "string":
      return Type.String({ description: schema.description });
    case "number":
      return Type.Number({ description: schema.description });
    case "integer":
      return Type.Integer({ description: schema.description });
    case "boolean":
      return Type.Boolean({ description: schema.description });
    case "null":
      return Type.Null();
    case "array": {
      const itemSchema = jsonSchemaToTypeBox(schema.items);
      return Type.Array(itemSchema, { description: schema.description });
    }
    case "object": {
      const properties = schema.properties ?? {};
      const requiredSet = new Set(schema.required ?? []);

      // 当对象没有固定属性且允许附加属性时，退化为 Any，避免错误限制。
      if (Object.keys(properties).length === 0) {
        return Type.Object({}, {
          description: schema.description,
          additionalProperties: schema.additionalProperties !== false,
        });
      }

      const mapped: Record<string, TSchema> = {};
      for (const [key, value] of Object.entries(properties)) {
        const child = jsonSchemaToTypeBox(value);
        mapped[key] = requiredSet.has(key) ? child : Type.Optional(child);
      }

      return Type.Object(mapped, {
        description: schema.description,
        additionalProperties: schema.additionalProperties !== false,
      });
    }
    default:
      return Type.Any({ description: schema.description });
  }
}
