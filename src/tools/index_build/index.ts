import path from "node:path";
import type { ToolDefinition } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import type { ResolvedOrderConfig } from "../../runtime/config.js";
import type { OrderLogger } from "../../runtime/logger.js";
import { toErrorToolResult, toJsonToolResult } from "../common.js";
import { buildRepoIndex } from "../indexer.js";

const IndexBuildSchema = Type.Object({
  root: Type.Optional(Type.String({ description: "要索引的根目录（默认项目根目录）" })),
});

/**
 * index_build 工具。
 * 构建轻量仓库索引，供 index_query 使用。
 */
export function createIndexBuildTool(options: {
  config: ResolvedOrderConfig;
  logger: OrderLogger;
}): ToolDefinition<typeof IndexBuildSchema> {
  return {
    name: "index_build",
    label: "Index Build",
    description: "构建项目索引（.order/index/repo_index.json）",
    parameters: IndexBuildSchema,
    async execute(_toolCallId, params) {
      const root = params.root
        ? path.resolve(options.config.projectRoot, params.root)
        : options.config.projectRoot;

      try {
        const result = await buildRepoIndex({
          root,
          indexPath: options.config.index.path,
          logger: options.logger.child("index_build"),
        });

        return toJsonToolResult({
          ok: true,
          ...result,
        });
      } catch (error) {
        return toErrorToolResult("ERR_INDEX_BUILD", "构建索引失败", {
          error: error instanceof Error ? error.message : String(error),
          root,
          indexPath: options.config.index.path,
        });
      }
    },
  };
}
