import fs from "node:fs/promises";
import type { ToolDefinition } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import type { ResolvedOrderConfig } from "../../runtime/config.js";
import type { OrderLogger } from "../../runtime/logger.js";
import { toErrorToolResult, toJsonToolResult } from "../common.js";
import { queryRepoIndex } from "../indexer.js";

const IndexQuerySchema = Type.Object({
  q: Type.String({ description: "搜索词" }),
  topK: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
});

/**
 * index_query 工具。
 * 在本地索引上做关键词检索，减少“盲读文件”。
 */
export function createIndexQueryTool(options: {
  config: ResolvedOrderConfig;
  logger: OrderLogger;
}): ToolDefinition<typeof IndexQuerySchema> {
  return {
    name: "index_query",
    label: "Index Query",
    description: "查询项目索引并返回命中候选文件",
    parameters: IndexQuerySchema,
    async execute(_toolCallId, params) {
      try {
        await fs.access(options.config.index.path);
      } catch {
        return toErrorToolResult(
          "ERR_INDEX_NOT_FOUND",
          "索引文件不存在，请先执行 index_build 或 `order index build`。",
          { indexPath: options.config.index.path },
        );
      }

      try {
        const result = await queryRepoIndex({
          indexPath: options.config.index.path,
          query: params.q,
          topK: params.topK,
          logger: options.logger.child("index_query"),
        });

        return toJsonToolResult({
          ok: true,
          query: params.q,
          topK: params.topK ?? 8,
          indexBuiltAt: result.indexBuiltAt,
          hits: result.hits,
        });
      } catch (error) {
        return toErrorToolResult("ERR_INDEX_QUERY", "查询索引失败", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}
