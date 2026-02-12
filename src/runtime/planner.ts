import type { ExecutionPlan } from "../types/plan.js";

/**
 * 轻量 Planner。
 *
 * 说明：
 * - 当前阶段先提供可观测计划输出，帮助用户理解 Agent 接下来会做什么。
 * - 真正的工具选择与调用，仍由模型在会话中自行完成。
 */
export function buildExecutionPlan(task: string): ExecutionPlan {
  return {
    summary: `准备执行任务：${task}`,
    steps: [
      {
        id: "step-1",
        title: "理解任务与拆解目标",
        intent: "识别任务目标、输入约束与期望输出。",
      },
      {
        id: "step-2",
        title: "调用工具执行",
        intent: "按需调用读写文件、bash、搜索、索引等工具。",
        toolHints: [
          "read",
          "edit",
          "write",
          "bash",
          "web_search",
          "index_build",
          "index_query",
          "python_run",
          "generate_tool",
          "reload_runtime",
        ],
      },
      {
        id: "step-3",
        title: "汇总结果",
        intent: "输出结论、关键证据与后续建议。",
      },
    ],
  };
}
