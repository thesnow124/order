/**
 * 计划步骤定义。
 * 说明：用于 CLI 输出“计划 -> 执行”的可观测结构。
 */
export type PlanStep = {
  id: string;
  title: string;
  intent: string;
  toolHints?: string[];
};

/**
 * 执行计划定义。
 */
export type ExecutionPlan = {
  summary: string;
  steps: PlanStep[];
};
