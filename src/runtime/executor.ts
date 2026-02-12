import type { AgentSession } from "@mariozechner/pi-coding-agent";
import type { AssistantMessageEvent } from "@mariozechner/pi-ai";
import { randomUUID } from "node:crypto";
import { ArtifactStore } from "./artifacts.js";
import { AssistantOutputRenderer } from "./assistant-output.js";
import { OrderLogger } from "./logger.js";

/**
 * 单次任务执行器。
 *
 * 设计目标：
 * 1. 订阅事件并输出中文日志。
 * 2. 记录关键 artifacts，供最终报告使用。
 * 3. 保持与 pi-agent-core 事件模型兼容。
 */
export async function executeTask(params: {
  session: AgentSession;
  task: string;
  logger: OrderLogger;
  printRawModelOutput?: boolean;
}): Promise<ArtifactStore> {
  const artifacts = new ArtifactStore();
  const renderer = new AssistantOutputRenderer({
    printRawModelOutput: params.printRawModelOutput,
  });
  const runId = randomUUID();
  const log = params.logger.child("executor");

  log.info("开始执行任务", { phase: "execute", runId, status: "ok", detail: params.task });

  const unsubscribe = params.session.subscribe((event) => {
    if (event.type === "message_start") {
      const message = event.message as { role?: string } | undefined;
      if (message?.role === "assistant") {
        renderer.beginAssistantMessage();
      }
      return;
    }

    if (event.type === "message_update") {
      const streamEvent = event.assistantMessageEvent as AssistantMessageEvent;
      renderer.handleStreamEvent(streamEvent);
      return;
    }

    if (event.type === "message_end") {
      const message = event.message as { role?: string } | undefined;
      if (message?.role === "assistant") {
        renderer.finishAssistantMessage(event.message);
      }
      return;
    }

    if (event.type === "tool_execution_start") {
      log.info("工具开始执行", {
        runId,
        phase: "tool_execution",
        toolName: event.toolName,
        stepId: event.toolCallId,
        status: "ok",
      });
      artifacts.add({
        stepId: event.toolCallId,
        title: `工具调用：${event.toolName}`,
        status: "ok",
        detail: `参数摘要：${summarize(event.args)}`,
      });
      return;
    }

    if (event.type === "tool_execution_end") {
      const status = event.isError ? "fail" : "ok";
      log.info("工具执行结束", {
        runId,
        phase: "tool_execution",
        toolName: event.toolName,
        stepId: event.toolCallId,
        status,
      });
      artifacts.add({
        stepId: event.toolCallId,
        title: `工具结果：${event.toolName}`,
        status,
        detail: summarize(event.result),
      });
      return;
    }

    if (event.type === "agent_end") {
      log.info("Agent 本轮执行结束", { runId, phase: "agent_end", status: "ok" });
    }
  });

  try {
    await params.session.prompt(params.task);
  } catch (error) {
    log.error("任务执行异常", {
      runId,
      phase: "execute",
      status: "fail",
      error: error instanceof Error ? error.message : String(error),
    });
    artifacts.add({
      stepId: "execute-error",
      title: "执行异常",
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    unsubscribe();
  }

  return artifacts;
}

function summarize(value: unknown): string {
  if (typeof value === "string") {
    return value.length > 220 ? `${value.slice(0, 220)}...(truncated)` : value;
  }

  try {
    const text = JSON.stringify(value);
    if (!text) {
      return "";
    }
    return text.length > 220 ? `${text.slice(0, 220)}...(truncated)` : text;
  } catch {
    return "[无法序列化的对象]";
  }
}
