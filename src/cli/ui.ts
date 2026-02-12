import type { ExecutionPlan } from "../types/plan.js";
import type { RuntimeToolCatalogItem } from "../runtime/agent.js";

/**
 * 输出执行计划。
 */
export function renderExecutionPlan(plan: ExecutionPlan): void {
  console.log("\n========== 执行计划 ==========");
  console.log(plan.summary);
  for (const step of plan.steps) {
    console.log(`- [${step.id}] ${step.title}`);
    console.log(`  意图：${step.intent}`);
    if (step.toolHints?.length) {
      console.log(`  工具提示：${step.toolHints.join(", ")}`);
    }
  }
  console.log("==============================\n");
}

/**
 * 输出工具清单。
 */
export function renderToolCatalog(tools: RuntimeToolCatalogItem[]): void {
  console.log("\n========== 工具清单 ==========");
  for (const tool of tools) {
    const runtimeTag = tool.runtime ? ` runtime=${tool.runtime}` : "";
    console.log(`- ${tool.name} [${tool.source}${runtimeTag}]`);
    console.log(`  ${tool.description}`);
  }
  console.log("==============================\n");
}

/**
 * 输出技能清单。
 */
export function renderSkillList(skills: string[]): void {
  console.log("\n========== 技能清单 ==========");
  if (skills.length === 0) {
    console.log("- (暂无可发现技能)");
  } else {
    for (const item of skills) {
      console.log(`- ${item}`);
    }
  }
  console.log("==============================\n");
}
