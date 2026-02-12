import type { ArtifactRecord } from "./artifacts.js";

/**
 * 生成最终执行报告。
 *
 * 报告目标：
 * 1. 让用户快速看到结论。
 * 2. 保留每个关键步骤的证据摘要，便于追溯。
 */
export function buildFinalReport(params: {
  task: string;
  artifacts: ArtifactRecord[];
}): string {
  const lines: string[] = [];
  lines.push("\n========== 最终报告 ==========");
  lines.push(`任务：${params.task}`);
  lines.push(`步骤记录数：${params.artifacts.length}`);

  if (params.artifacts.length > 0) {
    lines.push("\n关键证据：");
    for (const item of params.artifacts) {
      lines.push(`- [${item.status}] ${item.title} (${item.stepId})`);
      lines.push(`  说明：${item.detail}`);
    }
  }

  lines.push("=============================\n");
  return lines.join("\n");
}
