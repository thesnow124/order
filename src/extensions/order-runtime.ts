import type { ExtensionFactory } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import type { ResolvedOrderConfig } from "../runtime/config.js";
import type { OrderLogger } from "../runtime/logger.js";
import { toJsonToolResult } from "../tools/common.js";
import { createIndexBuildTool } from "../tools/index_build/index.js";
import { createIndexQueryTool } from "../tools/index_query/index.js";
import { createPythonRunTool } from "../tools/python_run/index.js";
import { createGeneratedToolDefinitions } from "../tools/registry.js";
import { createGenerateSkillTool, createGenerateToolTool } from "../tools/toolsmith.js";
import { createWebSearchTool } from "../tools/web_search/index.js";

export const ORDER_STATIC_TOOL_NAMES = [
  "web_search",
  "python_run",
  "index_build",
  "index_query",
  "generate_tool",
  "generate_skill",
  "reload_runtime",
] as const;

const ORDER_RUNTIME_PROMPT_TAG = "<order-runtime-rules>";

/**
 * 构建 order runtime extension。
 *
 * 目标：
 * 1. 注册核心工具（搜索、Python、索引、toolsmith）；
 * 2. 注册 reload 命令与 reload 工具；
 * 3. 扫描并注册 generated tools；
 * 4. 输出清晰中文日志，便于追踪。
 */
export function createOrderRuntimeExtensionFactory(params: {
  config: ResolvedOrderConfig;
  logger: OrderLogger;
}): ExtensionFactory {
  return async (pi) => {
    const logger = params.logger.child("extension");
    let lastReloadToolHintAt = 0;

    logger.info("初始化 order runtime extension", {
      phase: "extension_init",
      status: "ok",
      projectRoot: params.config.projectRoot,
    });

    // 每轮执行前注入运行规则（只注入一次标记，避免重复累加）。
    pi.on("before_agent_start", (event) => {
      if (event.systemPrompt.includes(ORDER_RUNTIME_PROMPT_TAG)) {
        return;
      }

      return {
        systemPrompt: `${event.systemPrompt}\n\n${ORDER_RUNTIME_PROMPT_TAG}\n你是 order 本地 CLI AI 助手。\n能力优先级：1) read/edit/write/bash 2) web_search/index_query/python_run 3) 如能力不足则调用 generate_tool 或 generate_skill，然后调用 reload_runtime 获取重载指引，并明确提示用户手动输入 /reload-runtime 后再继续任务。\n约束：不要重复调用 reload_runtime。\n输出要求：结论 + 关键证据（文件路径/命令/工具结果）。`,
      };
    });

    pi.on("agent_start", () => {
      logger.info("Agent 开始新一轮执行", {
        phase: "agent",
        status: "ok",
      });
    });

    pi.on("agent_end", () => {
      logger.info("Agent 本轮执行结束", {
        phase: "agent",
        status: "ok",
      });
    });

    pi.on("tool_call", (event) => {
      logger.info("收到工具调用", {
        phase: "tool_call",
        status: "ok",
        toolName: event.toolName,
        stepId: event.toolCallId,
      });
    });

    // 1) 命令：/reload-runtime
    pi.registerCommand("reload-runtime", {
      description: "重载 extensions/skills/prompts/themes，使新工具与新技能立即生效",
      handler: async (_args, ctx) => {
        logger.info("收到 /reload-runtime 命令，开始重载", {
          phase: "reload",
          status: "ok",
        });

        await ctx.reload();

        if (ctx.hasUI) {
          ctx.ui.notify("runtime 已重载，新工具/新技能已刷新。", "info");
        }
      },
    });

    // 2) 工具：reload_runtime（LLM 可调用）
    // 说明：
    // - 工具上下文里拿不到 CommandContext.reload()，无法直接触发真正的 runtime reload。
    // - 这里返回“请用户执行 /reload-runtime”的结构化指引，避免通过 sendUserMessage 造成循环触发。
    pi.registerTool({
      name: "reload_runtime",
      label: "Reload Runtime",
      description: "返回 runtime 重载指引（请用户手动执行 /reload-runtime）",
      parameters: Type.Object({}),
      async execute() {
        const now = Date.now();
        const dedupWindowMs = 15_000;
        const isDeduped = now - lastReloadToolHintAt < dedupWindowMs;
        if (!isDeduped) {
          lastReloadToolHintAt = now;
        }

        return toJsonToolResult({
          ok: true,
          queued: false,
          requiresUserAction: true,
          command: "/reload-runtime",
          deduped: isDeduped,
          message: isDeduped
            ? "reload_runtime 已提示过，请不要重复调用；请由用户手动输入 /reload-runtime。"
            : "当前上下文无法直接执行热加载，请由用户手动输入 /reload-runtime 一次。",
        });
      },
    });

    // 3) 注册静态核心工具
    pi.registerTool(
      createWebSearchTool({
        logger: logger.child("web_search"),
        defaultNum: params.config.webSearch.num,
        timeoutMs: params.config.webSearch.timeoutMs,
        endpoint: params.config.webSearch.endpoint,
        apiKey: params.config.webSearch.apiKey,
      }),
    );
    pi.registerTool(
      createPythonRunTool({
        orderRoot: params.config.orderRoot,
        projectRoot: params.config.projectRoot,
        logger: logger.child("python_run"),
        pythonBin: params.config.python.bin,
        defaultTimeoutMs: params.config.python.defaultTimeoutMs,
        maxTimeoutMs: params.config.python.maxTimeoutMs,
      }),
    );
    pi.registerTool(
      createIndexBuildTool({
        config: params.config,
        logger: logger.child("index_build"),
      }),
    );
    pi.registerTool(
      createIndexQueryTool({
        config: params.config,
        logger: logger.child("index_query"),
      }),
    );
    pi.registerTool(
      createGenerateToolTool({
        orderRoot: params.config.orderRoot,
        logger: logger.child("generate_tool"),
      }),
    );
    pi.registerTool(
      createGenerateSkillTool({
        orderRoot: params.config.orderRoot,
        logger: logger.child("generate_skill"),
      }),
    );

    // 4) 动态注册 generated tools
    const generatedTools = createGeneratedToolDefinitions({
      orderRoot: params.config.orderRoot,
      projectRoot: params.config.projectRoot,
      logger: logger.child("generated"),
    });

    for (const tool of generatedTools) {
      pi.registerTool(tool);
    }

    logger.info("order runtime extension 注册完成", {
      phase: "extension_init",
      status: "ok",
      staticToolCount: ORDER_STATIC_TOOL_NAMES.length,
      generatedToolCount: generatedTools.length,
      generatedToolNames: generatedTools.map((item) => item.name),
    });
  };
}
