import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ToolDefinition } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import type { OrderLogger } from "../../runtime/logger.js";
import { toErrorToolResult, toJsonToolResult } from "../common.js";

const PythonRunSchema = Type.Object({
  code: Type.String({ description: "Python 代码，直接作为脚本执行" }),
  args: Type.Optional(Type.Any()),
  timeoutMs: Type.Optional(Type.Number({ minimum: 100, maximum: 600_000 })),
});

/**
 * python_run 工具。
 *
 * 设计点：
 * 1. 临时脚本写入 .order/cache/python_runs，便于排查；
 * 2. args 通过 stdin 传入 JSON；
 * 3. 返回 stdout/stderr/exitCode。
 */
export function createPythonRunTool(options: {
  orderRoot: string;
  projectRoot: string;
  logger: OrderLogger;
  pythonBin?: string;
  defaultTimeoutMs?: number;
  maxTimeoutMs?: number;
}): ToolDefinition<typeof PythonRunSchema> {
  return {
    name: "python_run",
    label: "Python Run",
    description: "执行临时 Python 代码（stdin 输入 JSON 参数）",
    parameters: PythonRunSchema,
    async execute(_toolCallId, params, signal) {
      const maxTimeoutMs = Math.max(100, Math.floor(options.maxTimeoutMs ?? 600_000));
      const timeoutMs = clampTimeout(params.timeoutMs ?? options.defaultTimeoutMs ?? 120_000, maxTimeoutMs);
      const runId = randomUUID();
      const logger = options.logger.child("python_run");

      const cacheDir = path.join(options.orderRoot, ".order", "cache", "python_runs");
      const scriptPath = path.join(cacheDir, `${Date.now()}-${runId}.py`);
      const pythonBin = (options.pythonBin ?? process.env.ORDER_PYTHON_BIN ?? "python3").trim();

      await fs.mkdir(cacheDir, { recursive: true });
      await fs.writeFile(scriptPath, params.code, "utf-8");

      logger.info("开始执行 python_run", {
        phase: "tool_execution",
        toolName: "python_run",
        status: "ok",
        runId,
        scriptPath,
        timeoutMs,
      });

      try {
        const result = await execPython({
          pythonBin,
          scriptPath,
          stdinJson: JSON.stringify(params.args ?? {}),
          cwd: options.projectRoot,
          timeoutMs,
          signal,
        });

        logger.info("python_run 执行结束", {
          phase: "tool_execution",
          toolName: "python_run",
          status: result.exitCode === 0 ? "ok" : "fail",
          runId,
          exitCode: result.exitCode,
        });

        return toJsonToolResult({
          ok: result.exitCode === 0,
          runId,
          exitCode: result.exitCode,
          stdout: result.stdout,
          stderr: result.stderr,
          scriptPath,
        });
      } catch (error) {
        return toErrorToolResult("ERR_PYTHON_RUN", "python_run 执行异常", {
          runId,
          scriptPath,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

function clampTimeout(timeoutMs: number, maxTimeoutMs: number): number {
  return Math.max(100, Math.min(maxTimeoutMs, Math.floor(timeoutMs)));
}

async function execPython(params: {
  pythonBin: string;
  scriptPath: string;
  stdinJson: string;
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return await new Promise((resolve, reject) => {
    const child = spawn(params.pythonBin, [params.scriptPath], {
      cwd: params.cwd,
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
      reject(new Error(`Python 执行超时（>${params.timeoutMs}ms）`));
    }, params.timeoutMs);

    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill("SIGKILL");
      clearTimeout(timeout);
      reject(new Error("Python 执行被中断"));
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
      reject(error);
    });

    child.once("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      params.signal?.removeEventListener("abort", onAbort);
      resolve({
        exitCode: code ?? -1,
        stdout,
        stderr,
      });
    });

    child.stdin.write(params.stdinJson);
    child.stdin.end();
  });
}
