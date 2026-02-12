import fs from "node:fs";
import path from "node:path";
import {
  AuthStorage,
  createAgentSession,
  createCodingTools,
  DefaultResourceLoader,
  ModelRegistry,
  SessionManager,
  type AgentSession,
} from "@mariozechner/pi-coding-agent";
import { createOrderRuntimeExtensionFactory, ORDER_STATIC_TOOL_NAMES } from "../extensions/order-runtime.js";
import { listGeneratedToolSummaries } from "../tools/registry.js";
import { loadOrderConfig, type ResolvedOrderConfig } from "./config.js";
import { type LogLevel, OrderLogger } from "./logger.js";

export type RuntimeToolCatalogItem = {
  name: string;
  description: string;
  source: "builtin" | "static" | "generated";
  runtime?: "python" | "ts";
};

export type RuntimeResources = {
  config: ResolvedOrderConfig;
  tools: RuntimeToolCatalogItem[];
  skills: string[];
};

export type OrderAgentRuntime = {
  config: ResolvedOrderConfig;
  logger: OrderLogger;
  session: AgentSession;
  dispose: () => void;
};

/**
 * 创建 order Agent 运行时。
 *
 * 关键约束：
 * 1. 模型完全由 .order/config.json 驱动；
 * 2. OPENAI_API_KEY 通过 AuthStorage runtime override 注入；
 * 3. extension 负责注册自定义工具与 generated tools。
 */
export async function createOrderAgentRuntime(options?: {
  cwd?: string;
  requireModel?: boolean;
  logLevel?: LogLevel;
}): Promise<OrderAgentRuntime> {
  const orderRoot = options?.cwd ? findOrderRootFrom(options.cwd) : undefined;
  const config = loadOrderConfig({
    orderRoot,
    requireModel: options?.requireModel ?? true,
  });
  const logger = new OrderLogger("order", options?.logLevel ?? config.logging.level);

  logger.info("加载运行时配置", {
    phase: "runtime_init",
    status: "ok",
    orderRoot: config.orderRoot,
    projectRoot: config.projectRoot,
    model: config.ai.modelRef,
    aiBaseUrl: config.ai.baseUrl,
    aiBaseUrlSource: config.ai.baseUrlSource,
    aiKeySource: config.ai.apiKeySource,
    webSearchKeySource: config.webSearch.apiKeySource,
    httpProxySource: config.network.httpProxySource,
    httpsProxySource: config.network.httpsProxySource,
    allProxySource: config.network.allProxySource,
  });

  applyRuntimeNetworkConfig(config, logger);

  if (!config.ai.modelRef) {
    throw new Error(
      `配置缺少 ai.model（或旧字段 model），无法创建会话。请检查：${config.configPath}`,
    );
  }

  const authPath = path.join(config.orderRoot, ".order", "auth.json");
  const modelsPath = path.join(config.orderRoot, ".order", "models.json");
  const authStorage = new AuthStorage(authPath);
  injectRuntimeApiKeys(authStorage, config);

  const modelRegistry = new ModelRegistry(authStorage, modelsPath);
  applyRuntimeProviderOverrides(modelRegistry, config, logger);
  const model = resolveModelFromConfig(config, modelRegistry);

  if (!model) {
    throw new Error(
      `无法解析配置模型：${config.ai.modelRef}。请确认模型在 pi-ai registry 中可用。`,
    );
  }

  const resolvedApiKey = await modelRegistry.getApiKeyForProvider(model.provider);
  if (!resolvedApiKey) {
    throw new Error(
      `未找到模型提供方 ${model.provider} 的 API Key。请在 ${config.configPath} 的 ai.apiKey 或 ai.apiKeyEnv 中配置。`,
    );
  }

  const extensionFactory = createOrderRuntimeExtensionFactory({
    config,
    logger: logger.child("runtime_extension"),
  });

  const resourceLoader = new DefaultResourceLoader({
    cwd: config.projectRoot,
    agentDir: path.join(config.orderRoot, ".order", "agent"),
    additionalSkillPaths: [
      path.join(config.orderRoot, "skills"),
      path.join(config.orderRoot, "src", "skills_generated"),
    ],
    extensionFactories: [extensionFactory],
  });

  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: config.projectRoot,
    model,
    thinkingLevel: config.ai.thinkingLevel,
    tools: createCodingTools(config.projectRoot),
    authStorage,
    modelRegistry,
    resourceLoader,
    sessionManager: SessionManager.inMemory(config.projectRoot),
  });

  logger.info("Agent 会话创建成功", {
    phase: "runtime_init",
    status: "ok",
    model: `${model.provider}/${model.id}`,
    sessionId: session.sessionId,
  });

  return {
    config,
    logger,
    session,
    dispose: () => {
      session.dispose();
      logger.info("会话已释放", {
        phase: "runtime_dispose",
        status: "ok",
        sessionId: session.sessionId,
      });
    },
  };
}

/**
 * 读取运行时资源（用于 CLI 的 tool list / tool reload）。
 * 不依赖模型可用性。
 */
export function inspectRuntimeResources(options?: { cwd?: string; logLevel?: LogLevel }): RuntimeResources {
  const orderRoot = options?.cwd ? findOrderRootFrom(options.cwd) : undefined;
  const config = loadOrderConfig({ orderRoot, requireModel: false });
  const logger = new OrderLogger("order", options?.logLevel ?? config.logging.level);

  const builtins = createCodingTools(config.projectRoot).map((tool) => ({
    name: tool.name,
    description: tool.description,
    source: "builtin" as const,
  }));

  const staticTools = ORDER_STATIC_TOOL_NAMES.map((name) => ({
    name,
    description: describeStaticTool(name),
    source: "static" as const,
  }));

  const generated = listGeneratedToolSummaries({
    orderRoot: config.orderRoot,
    logger: logger.child("tool_discovery"),
  }).map((item) => ({
    name: item.name,
    description: item.description,
    source: "generated" as const,
    runtime: item.runtime,
  }));

  const tools = dedupeTools([...builtins, ...staticTools, ...generated]);
  const skills = discoverSkills(config.orderRoot);

  return {
    config,
    tools,
    skills,
  };
}

function resolveModelFromConfig(config: ResolvedOrderConfig, modelRegistry: ModelRegistry) {
  if (!config.ai.modelId || !config.ai.modelRef) {
    return undefined;
  }

  const provider = config.ai.provider;
  const modelId = config.ai.modelId;

  return (
    modelRegistry.find(provider, modelId) ??
    // 兼容某些 provider 把 modelId 写成 provider/modelId 的场景。
    modelRegistry.find(provider, `${provider}/${modelId}`)
  );
}

function injectRuntimeApiKeys(authStorage: AuthStorage, config: ResolvedOrderConfig): void {
  // 兼容其它 provider 的约定：<PROVIDER>_API_KEY
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.endsWith("_API_KEY") || !value?.trim()) {
      continue;
    }

    const provider = key.slice(0, -"_API_KEY".length).toLowerCase();
    if (!provider || provider === "openai") {
      continue;
    }

    authStorage.setRuntimeApiKey(provider, value.trim());
  }

  // JSON 中配置的 ai key 最后覆盖，确保配置中心优先级最高。
  if (config.ai.apiKey) {
    authStorage.setRuntimeApiKey(config.ai.provider, config.ai.apiKey);
  }
}

/**
 * 应用 provider 级配置覆盖（例如 baseUrl）。
 * 这样可以把 AI 网关地址也统一放进 .order/config.json。
 */
function applyRuntimeProviderOverrides(
  modelRegistry: ModelRegistry,
  config: ResolvedOrderConfig,
  logger: OrderLogger,
): void {
  const baseUrl = config.ai.baseUrl?.trim();
  if (!baseUrl) {
    return;
  }

  modelRegistry.registerProvider(config.ai.provider, {
    baseUrl,
  });

  logger.info("应用 AI Provider 覆盖配置", {
    phase: "runtime_init",
    status: "ok",
    provider: config.ai.provider,
    baseUrl,
    baseUrlSource: config.ai.baseUrlSource,
  });
}

/**
 * 将网络代理配置注入当前进程环境。
 * 这样可以避免每次手动执行 proxy_on。
 */
function applyRuntimeNetworkConfig(config: ResolvedOrderConfig, logger: OrderLogger): void {
  const httpProxy = config.network.httpProxy?.trim();
  const httpsProxy = config.network.httpsProxy?.trim();
  const allProxy = config.network.allProxy?.trim();
  const noProxy = config.network.noProxy?.trim();

  if (!httpProxy && !httpsProxy && !allProxy && !noProxy) {
    return;
  }

  if (httpProxy) {
    process.env.http_proxy = httpProxy;
    process.env.HTTP_PROXY = httpProxy;
  }

  if (httpsProxy) {
    process.env.https_proxy = httpsProxy;
    process.env.HTTPS_PROXY = httpsProxy;
  }

  if (allProxy) {
    process.env.all_proxy = allProxy;
    process.env.ALL_PROXY = allProxy;
  }

  if (noProxy) {
    process.env.no_proxy = noProxy;
    process.env.NO_PROXY = noProxy;
  }

  logger.info("应用网络代理配置", {
    phase: "runtime_init",
    status: "ok",
    httpProxy: httpProxy ? maskProxy(httpProxy) : undefined,
    httpsProxy: httpsProxy ? maskProxy(httpsProxy) : undefined,
    allProxy: allProxy ? maskProxy(allProxy) : undefined,
    noProxy,
  });
}

function maskProxy(proxy: string): string {
  // 代理 URL 通常不算敏感，但仍做最小化脱敏，减少日志泄露风险。
  if (proxy.length <= 20) {
    return proxy;
  }
  return `${proxy.slice(0, 16)}...${proxy.slice(-4)}`;
}

function describeStaticTool(name: (typeof ORDER_STATIC_TOOL_NAMES)[number]): string {
  switch (name) {
    case "web_search":
      return "联网搜索（Serper）";
    case "python_run":
      return "执行临时 Python 代码";
    case "index_build":
      return "构建项目索引";
    case "index_query":
      return "查询项目索引";
    case "generate_tool":
      return "生成新工具骨架";
    case "generate_skill":
      return "生成新技能模板";
    case "reload_runtime":
      return "返回运行时重载指引（需用户手动执行 /reload-runtime）";
    default:
      return "静态工具";
  }
}

function dedupeTools(tools: RuntimeToolCatalogItem[]): RuntimeToolCatalogItem[] {
  const map = new Map<string, RuntimeToolCatalogItem>();
  for (const item of tools) {
    if (!map.has(item.name)) {
      map.set(item.name, item);
      continue;
    }

    const existing = map.get(item.name)!;
    if (priority(item.source) > priority(existing.source)) {
      map.set(item.name, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function priority(source: RuntimeToolCatalogItem["source"]): number {
  switch (source) {
    case "generated":
      return 3;
    case "static":
      return 2;
    case "builtin":
      return 1;
    default:
      return 0;
  }
}

function discoverSkills(orderRoot: string): string[] {
  const roots = [path.join(orderRoot, "skills"), path.join(orderRoot, "src", "skills_generated")];
  const files: string[] = [];

  for (const root of roots) {
    collectSkillFiles(root, files);
  }

  return files.sort();
}

function collectSkillFiles(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) {
    return;
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSkillFiles(abs, out);
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const lower = entry.name.toLowerCase();
    if (lower === "skill.md") {
      out.push(abs);
    }
  }
}

function findOrderRootFrom(startDir: string): string {
  let cursor = path.resolve(startDir);
  const root = path.parse(cursor).root;

  while (true) {
    if (fs.existsSync(path.join(cursor, ".order"))) {
      return cursor;
    }
    if (cursor === root) {
      throw new Error(`未找到 order 根目录（起始目录：${startDir}）`);
    }
    cursor = path.dirname(cursor);
  }
}
