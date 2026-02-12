import type { ToolDefinition } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import type { OrderLogger } from "../../runtime/logger.js";
import { toErrorToolResult, toJsonToolResult } from "../common.js";

const SearchTypeSchema = Type.Union([
  Type.Literal("search"),
  Type.Literal("news"),
  Type.Literal("images"),
]);

const WebSearchSchema = Type.Object({
  query: Type.String({ description: "搜索关键词" }),
  num: Type.Optional(Type.Number({ minimum: 1, maximum: 20 })),
  type: Type.Optional(SearchTypeSchema),
});

type SerperItem = {
  title: string;
  snippet: string;
  link: string;
  source?: string;
};

/**
 * Serper 搜索工具。
 * - 统一支持 search/news/images
 * - 输出统一 items 结构，便于后续工具继续处理
 */
export function createWebSearchTool(options: {
  logger: OrderLogger;
  defaultNum?: number;
  apiKey?: string;
  timeoutMs?: number;
  endpoint?: string;
}): ToolDefinition<typeof WebSearchSchema> {
  const defaultNum = clampNum(options.defaultNum ?? 8, 1, 20);
  const timeoutMs = clampNum(options.timeoutMs ?? 20_000, 1_000, 120_000);
  const endpointBase = normalizeEndpoint(options.endpoint ?? "https://google.serper.dev");

  return {
    name: "web_search",
    label: "Web Search",
    description: "通过 Serper 联网搜索（search/news/images）",
    parameters: WebSearchSchema,
    async execute(_toolCallId, params) {
      const apiKey = (options.apiKey ?? process.env.SERPER_API_KEY ?? "").trim();
      if (!apiKey) {
        return toErrorToolResult(
          "ERR_MISSING_SERPER_API_KEY",
          "缺少 Serper API Key。请在 .order/config.json 的 webSearch.apiKey 或 webSearch.apiKeyEnv 中配置。",
        );
      }

      const type = params.type ?? "search";
      const endpoint = type === "search" ? "search" : type;
      const num = clampNum(params.num ?? defaultNum, 1, 20);

      options.logger.info("开始执行 web_search", {
        phase: "tool_execution",
        toolName: "web_search",
        status: "ok",
        query: params.query,
        searchType: type,
        num,
      });

      const url = `${endpointBase}/${endpoint}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "X-API-KEY": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            q: params.query,
            num,
          }),
          signal: controller.signal,
        });

        const text = await response.text();
        if (!response.ok) {
          return toErrorToolResult(
            "ERR_SERPER_HTTP",
            `Serper 请求失败（HTTP ${response.status}）`,
            text,
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch (error) {
          return toErrorToolResult("ERR_SERPER_JSON", "Serper 返回的内容不是合法 JSON", {
            error: error instanceof Error ? error.message : String(error),
            raw: text,
          });
        }

        const items = mapSerperItems(parsed, type);

        options.logger.info("web_search 执行完成", {
          phase: "tool_execution",
          toolName: "web_search",
          status: "ok",
          resultCount: items.length,
        });

        return toJsonToolResult({
          ok: true,
          query: params.query,
          type,
          items,
        });
      } catch (error) {
        return toErrorToolResult("ERR_SERPER_FETCH", "调用 Serper 时发生异常", {
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function clampNum(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function normalizeEndpoint(endpoint: string): string {
  return endpoint.replace(/\/+$/, "");
}

function mapSerperItems(payload: unknown, type: "search" | "news" | "images"): SerperItem[] {
  if (typeof payload !== "object" || payload === null) {
    return [];
  }

  const obj = payload as Record<string, unknown>;
  const list =
    type === "search"
      ? (obj.organic as unknown[] | undefined)
      : type === "news"
        ? (obj.news as unknown[] | undefined)
        : (obj.images as unknown[] | undefined);

  if (!Array.isArray(list)) {
    return [];
  }

  const mapped: SerperItem[] = [];
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }

    const item = entry as Record<string, unknown>;
    const title = pickString(item.title, "");
    const snippet = pickString(item.snippet, pickString(item.description, ""));
    const link = pickString(item.link, pickString(item.imageUrl, ""));
    const source = pickString(item.source, pickString(item.siteName, ""));

    if (!title && !snippet && !link) {
      continue;
    }

    mapped.push({
      title,
      snippet,
      link,
      source: source || undefined,
    });
  }

  return mapped;
}

function pickString(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  return value.trim();
}
