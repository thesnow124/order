import fs from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import type { OrderLogger } from "../runtime/logger.js";
import { toErrorToolResult, toJsonToolResult } from "./common.js";

const GenerateToolSchema = Type.Object({
  name: Type.String({ description: "工具名称，建议 custom.xxx" }),
  description: Type.String({ description: "工具用途描述" }),
  runtime: Type.Optional(Type.Union([Type.Literal("python"), Type.Literal("ts")])),
  capability: Type.Optional(Type.String({ description: "要解决的能力缺口描述" })),
  inputSchema: Type.Optional(Type.Any()),
  outputSchema: Type.Optional(Type.Any()),
});

const GenerateSkillSchema = Type.Object({
  name: Type.String({ description: "Skill 名称" }),
  description: Type.String({ description: "Skill 描述" }),
  workflow: Type.Optional(Type.String({ description: "推荐工作流说明" })),
});

/**
 * 生成新工具（TS/Python）并落盘。
 */
export function createGenerateToolTool(options: {
  orderRoot: string;
  logger: OrderLogger;
}): ToolDefinition<typeof GenerateToolSchema> {
  return {
    name: "generate_tool",
    label: "Generate Tool",
    description: "当能力不足时，自动生成新的 Tool 骨架并等待重载",
    parameters: GenerateToolSchema,
    async execute(_toolCallId, params) {
      const logger = options.logger.child("generate_tool");
      const runtime = params.runtime ?? "python";
      const safeDirName = normalizeNameForDir(params.name);
      const targetDir = path.join(options.orderRoot, "src", "tools_generated", safeDirName);

      logger.info("准备生成新工具", {
        phase: "tool_generation",
        status: "ok",
        toolName: params.name,
        runtime,
        targetDir,
      });

      try {
        await fs.access(targetDir);
        return toErrorToolResult(
          "ERR_TOOL_EXISTS",
          "目标工具目录已存在，请更换名称或删除后重试。",
          { targetDir },
        );
      } catch {
        // 目录不存在是正常路径。
      }

      await fs.mkdir(targetDir, { recursive: true });

      const metadata = {
        name: params.name,
        description: params.description,
        runtime,
        entry: runtime === "python" ? "tool.py" : "index.ts",
        inputSchema: sanitizeSchema(params.inputSchema),
        outputSchema: sanitizeSchema(params.outputSchema),
      };

      const metadataPath = path.join(targetDir, "tool.json");
      await fs.writeFile(metadataPath, JSON.stringify(metadata, null, 2), "utf-8");

      const entryPath = path.join(targetDir, metadata.entry);
      if (runtime === "python") {
        await fs.writeFile(entryPath, buildPythonTemplate(params), "utf-8");
      } else {
        await fs.writeFile(entryPath, buildTypeScriptTemplate(params), "utf-8");
      }

      const readmePath = path.join(targetDir, "README.md");
      await fs.writeFile(readmePath, buildToolReadme(params, runtime), "utf-8");

      logger.info("新工具生成完成", {
        phase: "tool_generation",
        status: "ok",
        toolName: params.name,
        runtime,
        targetDir,
      });

      return toJsonToolResult({
        ok: true,
        created: true,
        toolName: params.name,
        runtime,
        files: [metadataPath, entryPath, readmePath],
        next: "请调用 reload_runtime（或在会话中发送 /reload-runtime）使新工具立即生效。",
      });
    },
  };
}

/**
 * 生成新 Skill 模板并落盘。
 */
export function createGenerateSkillTool(options: {
  orderRoot: string;
  logger: OrderLogger;
}): ToolDefinition<typeof GenerateSkillSchema> {
  return {
    name: "generate_skill",
    label: "Generate Skill",
    description: "当流程可复用时，生成 Skill 模板并等待重载",
    parameters: GenerateSkillSchema,
    async execute(_toolCallId, params) {
      const logger = options.logger.child("generate_skill");
      const safeDirName = normalizeNameForDir(params.name);
      const targetDir = path.join(options.orderRoot, "src", "skills_generated", safeDirName);
      const skillPath = path.join(targetDir, "SKILL.md");

      logger.info("准备生成新 Skill", {
        phase: "skill_generation",
        status: "ok",
        skillName: params.name,
        targetDir,
      });

      try {
        await fs.access(skillPath);
        return toErrorToolResult("ERR_SKILL_EXISTS", "目标 Skill 已存在。", { skillPath });
      } catch {
        // 文件不存在是正常路径。
      }

      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(skillPath, buildSkillTemplate(params), "utf-8");

      logger.info("新 Skill 生成完成", {
        phase: "skill_generation",
        status: "ok",
        skillName: params.name,
        skillPath,
      });

      return toJsonToolResult({
        ok: true,
        created: true,
        skillName: params.name,
        files: [skillPath],
        next: "请调用 reload_runtime（或在会话中发送 /reload-runtime）使新 Skill 立即生效。",
      });
    },
  };
}

function normalizeNameForDir(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s/\\]+/g, "-")
    .replace(/[^a-z0-9._-]/g, "-")
    .replace(/\.+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "generated-tool";
}

function sanitizeSchema(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {
    type: "object",
    properties: {},
    additionalProperties: true,
  };
}

function buildPythonTemplate(params: {
  name: string;
  description: string;
  capability?: string;
}): string {
  const capabilityLine = params.capability ? `# 能力目标：${params.capability}` : "# 能力目标：请在这里补充具体实现逻辑";
  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
${params.name}
${params.description}
"""

import json
import sys

${capabilityLine}


def main() -> None:
    """
    约定：
    1. 从 stdin 读取 JSON 入参
    2. 向 stdout 输出 ToolResult(JSON)
    """
    raw = sys.stdin.read().strip()
    args = json.loads(raw) if raw else {}

    # TODO: 在这里实现真实逻辑
    result = {
        "ok": True,
        "data": {
            "message": "TODO: 请实现 ${params.name}",
            "receivedArgs": args,
        },
    }

    sys.stdout.write(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
`;
}

function buildTypeScriptTemplate(params: {
  name: string;
  description: string;
  capability?: string;
}): string {
  const capabilityLine = params.capability
    ? ` * 能力目标：${params.capability}`
    : " * 能力目标：请在这里补充具体实现逻辑";

  return `import type { ToolContext, ToolResult } from "../../types/tool.js";

/**
 * ${params.name}
 * ${params.description}
${capabilityLine}
 */
export async function run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  // TODO: 在这里实现真实逻辑
  return {
    ok: false,
    error: {
      code: "ERR_NOT_IMPLEMENTED",
      message: "TODO: ${params.name} 尚未实现",
      detail: {
        args,
        cwd: ctx.cwd,
        sessionId: ctx.sessionId,
      },
    },
  };
}
`;
}

function buildToolReadme(
  params: { name: string; description: string; capability?: string },
  runtime: "python" | "ts",
): string {
  return `# ${params.name}

## 说明
- 描述：${params.description}
- 运行时：${runtime}
- 能力目标：${params.capability ?? "待补充"}

## 下一步
1. 完善入口文件实现逻辑
2. 在会话中执行 \`/reload-runtime\` 或调用 \`reload_runtime\`
3. 重新执行原任务，验证工具是否满足需求
`;
}

function buildSkillTemplate(params: {
  name: string;
  description: string;
  workflow?: string;
}): string {
  return `---
name: ${params.name}
description: ${params.description}
---

# ${params.name}

## 目的
${params.description}

## 推荐流程
${params.workflow ?? "1. 理解任务\n2. 调用必要工具\n3. 汇总结果并给出可复现证据"}

## 使用建议
- 优先复用已有工具
- 如能力不足，调用 generate_tool 生成新工具后再重试
`;
}
