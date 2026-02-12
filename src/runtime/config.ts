import type { ThinkingLevel } from "@mariozechner/pi-agent-core";
import fs from "node:fs";
import path from "node:path";
import type { LogLevel } from "./logger.js";

const DEFAULT_PROJECT_ROOT = ".";
const DEFAULT_INDEX_PATH = ".order/index/repo_index.json";
const DEFAULT_WEBSEARCH_ENDPOINT = "https://google.serper.dev";
const DEFAULT_WEBSEARCH_NUM = 8;
const DEFAULT_WEBSEARCH_TIMEOUT_MS = 20_000;
const DEFAULT_PYTHON_BIN = "python3";
const DEFAULT_PYTHON_TIMEOUT_MS = 120_000;
const DEFAULT_PYTHON_MAX_TIMEOUT_MS = 600_000;
const DEFAULT_LOG_LEVEL: LogLevel = "info";
const DEFAULT_THINKING_LEVEL: ThinkingLevel = "medium";

/**
 * order 配置结构。
 *
 * 说明：
 * 1. 支持新结构（ai/webSearch/python/logging）；
 * 2. 兼容旧字段 `model`；
 * 3. 敏感值可写在 `apiKey`，也可写 `apiKeyEnv` 引用环境变量。
 */
export type OrderConfig = {
  model?: string;
  projectRoot?: string;
  ai?: {
    provider?: string;
    model?: string;
    modelRef?: string;
    thinkingLevel?: ThinkingLevel;
    baseUrl?: string;
    baseUrlEnv?: string;
    apiKey?: string;
    apiKeyEnv?: string;
  };
  webSearch?: {
    provider?: "serper";
    num?: number;
    timeoutMs?: number;
    endpoint?: string;
    apiKey?: string;
    apiKeyEnv?: string;
  };
  index?: {
    enabled?: boolean;
    path?: string;
  };
  python?: {
    bin?: string;
    defaultTimeoutMs?: number;
    maxTimeoutMs?: number;
  };
  network?: {
    httpProxy?: string;
    httpProxyEnv?: string;
    httpsProxy?: string;
    httpsProxyEnv?: string;
    allProxy?: string;
    allProxyEnv?: string;
    noProxy?: string;
    noProxyEnv?: string;
  };
  logging?: {
    level?: LogLevel;
    printRawModelOutput?: boolean;
  };
};

export type ResolvedOrderConfig = {
  orderRoot: string;
  configPath: string;
  projectRoot: string;
  ai: {
    provider: string;
    modelId?: string;
    modelRef?: string;
    thinkingLevel: ThinkingLevel;
    baseUrl?: string;
    baseUrlSource?: string;
    apiKey?: string;
    apiKeySource?: string;
  };
  index: {
    enabled: boolean;
    path: string;
  };
  webSearch: {
    provider: "serper";
    num: number;
    timeoutMs: number;
    endpoint: string;
    apiKey?: string;
    apiKeySource?: string;
  };
  python: {
    bin: string;
    defaultTimeoutMs: number;
    maxTimeoutMs: number;
  };
  network: {
    httpProxy?: string;
    httpProxySource?: string;
    httpsProxy?: string;
    httpsProxySource?: string;
    allProxy?: string;
    allProxySource?: string;
    noProxy?: string;
    noProxySource?: string;
  };
  logging: {
    level: LogLevel;
    printRawModelOutput: boolean;
  };
};

/**
 * 向上查找 order 根目录。
 * 判定条件：目录下存在 `.order`。
 */
export function resolveOrderRoot(startDir: string = process.cwd()): string {
  let cursor = path.resolve(startDir);
  const root = path.parse(cursor).root;

  while (true) {
    if (fs.existsSync(path.join(cursor, ".order"))) {
      return cursor;
    }
    if (cursor === root) {
      throw new Error("未找到 order 项目根目录（缺少 .order 目录）");
    }
    cursor = path.dirname(cursor);
  }
}

/**
 * 加载并解析配置。
 *
 * @param requireModel true 时强制要求模型字段存在（用于 run/chat）
 */
export function loadOrderConfig(options?: {
  orderRoot?: string;
  requireModel?: boolean;
}): ResolvedOrderConfig {
  const orderRoot = options?.orderRoot ?? resolveOrderRoot();
  const configPath = path.join(orderRoot, ".order", "config.json");

  if (!fs.existsSync(configPath)) {
    throw new Error(
      `配置文件不存在：${configPath}。请复制 .order/config.example.json 为 .order/config.json 后重试。`,
    );
  }

  const raw = fs.readFileSync(configPath, "utf-8");
  const parsed = JSON.parse(raw) as OrderConfig;

  const configuredProvider = normalizeText(parsed.ai?.provider) ?? "openai";
  const modelCandidate =
    normalizeText(parsed.ai?.modelRef) ??
    normalizeText(parsed.ai?.model) ??
    normalizeText(parsed.model);

  const normalizedModelRef = modelCandidate
    ? modelCandidate.includes("/")
      ? modelCandidate
      : `${configuredProvider}/${modelCandidate}`
    : undefined;

  if (options?.requireModel && !normalizedModelRef) {
    throw new Error(
      `配置缺少 ai.model（或旧字段 model）：${configPath}。示例：{ "ai": { "provider": "openai", "model": "gpt-5.2" } }`,
    );
  }

  const parsedModel = normalizedModelRef ? parseModelRef(normalizedModelRef) : undefined;
  const provider = parsedModel?.provider ?? configuredProvider;

  const aiApiKey = resolveSecret({
    inline: parsed.ai?.apiKey,
    envNames: [parsed.ai?.apiKeyEnv, `${normalizeEnvToken(provider)}_API_KEY`],
  });
  const aiBaseUrl = resolveConfigValue({
    inline: parsed.ai?.baseUrl,
    envNames: [
      parsed.ai?.baseUrlEnv,
      `${normalizeEnvToken(provider)}_BASE_URL`,
      provider === "openai" ? "OPENAI_BASE_URL" : undefined,
    ],
  });

  const webSearchApiKey = resolveSecret({
    inline: parsed.webSearch?.apiKey,
    envNames: [parsed.webSearch?.apiKeyEnv, "SERPER_API_KEY"],
  });

  const projectRoot = path.resolve(orderRoot, normalizeText(parsed.projectRoot) ?? DEFAULT_PROJECT_ROOT);
  const indexPath = path.resolve(
    orderRoot,
    normalizeText(parsed.index?.path) ?? DEFAULT_INDEX_PATH,
  );

  const thinkingLevel = normalizeThinkingLevel(parsed.ai?.thinkingLevel) ?? DEFAULT_THINKING_LEVEL;
  const logLevel =
    normalizeLogLevel(parsed.logging?.level) ??
    normalizeLogLevel(process.env.ORDER_LOG_LEVEL) ??
    DEFAULT_LOG_LEVEL;
  const printRawModelOutput = normalizeBoolean(parsed.logging?.printRawModelOutput) ?? false;

  const maxPythonTimeoutMs = clampInt(
    parsed.python?.maxTimeoutMs,
    100,
    3_600_000,
    DEFAULT_PYTHON_MAX_TIMEOUT_MS,
  );

  const defaultPythonTimeoutMs = clampInt(
    parsed.python?.defaultTimeoutMs,
    100,
    maxPythonTimeoutMs,
    DEFAULT_PYTHON_TIMEOUT_MS,
  );

  /**
   * 网络代理配置：
   * 1. 优先读取 config 内联值；
   * 2. 其次读取 config 中指定的 env 名称；
   * 3. 最后兜底系统常见变量名。
   */
  const httpProxy = resolveConfigValue({
    inline: parsed.network?.httpProxy,
    envNames: [parsed.network?.httpProxyEnv, "HTTP_PROXY", "http_proxy"],
  });
  const httpsProxy = resolveConfigValue({
    inline: parsed.network?.httpsProxy,
    envNames: [parsed.network?.httpsProxyEnv, "HTTPS_PROXY", "https_proxy"],
  });
  const allProxy = resolveConfigValue({
    inline: parsed.network?.allProxy,
    envNames: [parsed.network?.allProxyEnv, "ALL_PROXY", "all_proxy"],
  });
  const noProxy = resolveConfigValue({
    inline: parsed.network?.noProxy,
    envNames: [parsed.network?.noProxyEnv, "NO_PROXY", "no_proxy"],
  });

  return {
    orderRoot,
    configPath,
    projectRoot,
    ai: {
      provider,
      modelId: parsedModel?.modelId,
      modelRef: parsedModel ? `${parsedModel.provider}/${parsedModel.modelId}` : undefined,
      thinkingLevel,
      baseUrl: normalizeEndpoint(aiBaseUrl.value ?? ""),
      baseUrlSource: aiBaseUrl.source,
      apiKey: aiApiKey.value,
      apiKeySource: aiApiKey.source,
    },
    index: {
      enabled: parsed.index?.enabled !== false,
      path: indexPath,
    },
    webSearch: {
      provider: "serper",
      num: clampInt(parsed.webSearch?.num, 1, 20, DEFAULT_WEBSEARCH_NUM),
      timeoutMs: clampInt(parsed.webSearch?.timeoutMs, 1_000, 120_000, DEFAULT_WEBSEARCH_TIMEOUT_MS),
      endpoint: normalizeEndpoint(parsed.webSearch?.endpoint) ?? DEFAULT_WEBSEARCH_ENDPOINT,
      apiKey: webSearchApiKey.value,
      apiKeySource: webSearchApiKey.source,
    },
    python: {
      bin:
        normalizeText(parsed.python?.bin) ??
        normalizeText(process.env.ORDER_PYTHON_BIN) ??
        DEFAULT_PYTHON_BIN,
      defaultTimeoutMs: defaultPythonTimeoutMs,
      maxTimeoutMs: maxPythonTimeoutMs,
    },
    network: {
      httpProxy: httpProxy.value,
      httpProxySource: httpProxy.source,
      httpsProxy: httpsProxy.value,
      httpsProxySource: httpsProxy.source,
      allProxy: allProxy.value,
      allProxySource: allProxy.source,
      noProxy: noProxy.value,
      noProxySource: noProxy.source,
    },
    logging: {
      level: logLevel,
      printRawModelOutput,
    },
  };
}

/**
 * 解析模型字符串。
 * 支持：
 * 1. openai/gpt-5.2
 * 2. gpt-5.2（默认 provider=openai）
 */
export function parseModelRef(modelRef: string): { provider: string; modelId: string } {
  const text = modelRef.trim();
  if (!text) {
    throw new Error("model 不能为空");
  }
  if (!text.includes("/")) {
    return { provider: "openai", modelId: text };
  }

  const [provider, ...rest] = text.split("/");
  const modelId = rest.join("/").trim();
  if (!provider || !modelId) {
    throw new Error(`无效模型配置：${modelRef}`);
  }
  return { provider: provider.trim(), modelId };
}

function normalizeText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeEndpoint(value: unknown): string | undefined {
  const text = normalizeText(value);
  if (!text) {
    return undefined;
  }
  return text.replace(/\/+$/, "");
}

function normalizeEnvToken(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const base =
    typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : Math.floor(fallback);
  return Math.max(min, Math.min(max, base));
}

function normalizeThinkingLevel(value: unknown): ThinkingLevel | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "off" ||
    normalized === "minimal" ||
    normalized === "low" ||
    normalized === "medium" ||
    normalized === "high" ||
    normalized === "xhigh"
  ) {
    return normalized;
  }
  return undefined;
}

function normalizeLogLevel(value: unknown): LogLevel | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "debug" || normalized === "info" || normalized === "warn" || normalized === "error") {
    return normalized;
  }
  return undefined;
}

function normalizeBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  return undefined;
}

function resolveSecret(params: {
  inline?: string;
  envNames?: Array<string | undefined>;
}): { value?: string; source?: string } {
  const inline = normalizeText(params.inline);
  if (inline) {
    return { value: inline, source: "config.apiKey" };
  }

  for (const envName of params.envNames ?? []) {
    const name = normalizeText(envName);
    if (!name) {
      continue;
    }
    const fromEnv = normalizeText(process.env[name]);
    if (fromEnv) {
      return { value: fromEnv, source: `env:${name}` };
    }
  }

  return {};
}

/**
 * 解析普通文本配置值（非敏感），支持：
 * 1. config 内联值
 * 2. 通过 env 名称引用
 */
function resolveConfigValue(params: {
  inline?: string;
  envNames?: Array<string | undefined>;
}): { value?: string; source?: string } {
  const inline = normalizeText(params.inline);
  if (inline) {
    return { value: inline, source: "config" };
  }

  for (const envName of params.envNames ?? []) {
    const name = normalizeText(envName);
    if (!name) {
      continue;
    }
    const fromEnv = normalizeText(process.env[name]);
    if (fromEnv) {
      return { value: fromEnv, source: `env:${name}` };
    }
  }

  return {};
}
