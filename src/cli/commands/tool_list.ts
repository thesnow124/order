import { inspectRuntimeResources } from "../../runtime/agent.js";
import { renderSkillList, renderToolCatalog } from "../ui.js";

/**
 * `order tool list`
 * 列出当前可发现工具（builtin + static + generated）。
 */
export function toolListCommand(options?: { cwd?: string }): void {
  const resources = inspectRuntimeResources({ cwd: options?.cwd });

  console.log(`orderRoot: ${resources.config.orderRoot}`);
  console.log(`projectRoot: ${resources.config.projectRoot}`);

  renderToolCatalog(resources.tools);
  renderSkillList(resources.skills);
}
