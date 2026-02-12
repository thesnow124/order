import { inspectRuntimeResources } from "../../runtime/agent.js";

/**
 * `order tool reload`
 *
 * 说明：CLI 是短生命周期进程，本命令的核心是“重新扫描并验证资源是否可发现”。
 * 真正会话内热加载请使用 /reload-runtime。
 */
export function toolReloadCommand(options?: { cwd?: string }): void {
  const resources = inspectRuntimeResources({ cwd: options?.cwd });

  const generated = resources.tools.filter((item) => item.source === "generated");

  console.log("资源扫描完成：");
  console.log(`- 可用工具总数：${resources.tools.length}`);
  console.log(`- Generated 工具数：${generated.length}`);
  console.log(`- 可发现技能数：${resources.skills.length}`);

  if (generated.length > 0) {
    console.log("\nGenerated 工具：");
    for (const item of generated) {
      console.log(`- ${item.name}${item.runtime ? ` (${item.runtime})` : ""}`);
    }
  }

  console.log("\n如果你正在 `order chat` 会话中，请输入 /reload-runtime 立即热加载。\n");
}
