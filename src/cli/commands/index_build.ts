import path from "node:path";
import { inspectRuntimeResources } from "../../runtime/agent.js";
import { OrderLogger } from "../../runtime/logger.js";
import { buildRepoIndex } from "../../tools/indexer.js";

/**
 * `order index build`
 * 手动构建索引文件。
 */
export async function indexBuildCommand(options?: { cwd?: string; root?: string }): Promise<void> {
  const { config } = inspectRuntimeResources({ cwd: options?.cwd });

  const root = options?.root ? path.resolve(config.projectRoot, options.root) : config.projectRoot;
  const logger = new OrderLogger("order/index", "info");

  const result = await buildRepoIndex({
    root,
    indexPath: config.index.path,
    logger,
  });

  console.log("索引构建完成：");
  console.log(`- root: ${root}`);
  console.log(`- indexPath: ${result.indexPath}`);
  console.log(`- fileCount: ${result.fileCount}`);
  console.log(`- builtAt: ${result.builtAt}`);
}
