import { buildExecutionPlan } from "../../runtime/planner.js";
import { buildFinalReport } from "../../runtime/reporter.js";
import { createOrderAgentRuntime } from "../../runtime/agent.js";
import { executeTask } from "../../runtime/executor.js";
import { renderExecutionPlan } from "../ui.js";

/**
 * `order run "<task>"`
 * 执行单轮任务：plan -> execute -> report。
 */
export async function runTaskCommand(task: string, options?: { cwd?: string }): Promise<void> {
  const runtime = await createOrderAgentRuntime({ cwd: options?.cwd, requireModel: true });

  try {
    const plan = buildExecutionPlan(task);
    renderExecutionPlan(plan);

    const artifacts = await executeTask({
      session: runtime.session,
      task,
      logger: runtime.logger,
      printRawModelOutput: runtime.config.logging.printRawModelOutput,
    });

    const finalReport = buildFinalReport({
      task,
      artifacts: artifacts.list(),
    });

    console.log(finalReport);
  } finally {
    runtime.dispose();
  }
}
