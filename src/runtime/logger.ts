/**
 * 统一日志模块。
 *
 * 设计目标：
 * 1. 输出中文、可检索、可读。
 * 2. 每条日志尽量带上下文字段，便于跨步骤排查问题。
 * 3. 不引入额外依赖，保持 CLI 轻量。
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogContext = {
  sessionId?: string;
  runId?: string;
  stepId?: string;
  toolName?: string;
  phase?: string;
  durationMs?: number;
  status?: "ok" | "fail" | "skip";
  [key: string]: unknown;
};

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * 运行时日志器。
 * 通过 scope 区分模块，通过 minLevel 控制输出级别。
 */
export class OrderLogger {
  constructor(
    private readonly scope: string,
    private readonly minLevel: LogLevel = "info",
  ) {}

  child(scope: string): OrderLogger {
    return new OrderLogger(`${this.scope}/${scope}`, this.minLevel);
  }

  debug(message: string, context?: LogContext): void {
    this.log("debug", message, context);
  }

  info(message: string, context?: LogContext): void {
    this.log("info", message, context);
  }

  warn(message: string, context?: LogContext): void {
    this.log("warn", message, context);
  }

  error(message: string, context?: LogContext): void {
    this.log("error", message, context);
  }

  private log(level: LogLevel, message: string, context?: LogContext): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.minLevel]) {
      return;
    }

    const timestamp = new Date().toISOString();
    const prefix = `[${timestamp}] [${level.toUpperCase()}] [${this.scope}]`;
    const detail = formatContext(context);
    const line = detail ? `${prefix} ${message} | ${detail}` : `${prefix} ${message}`;

    if (level === "error") {
      console.error(line);
      return;
    }
    if (level === "warn") {
      console.warn(line);
      return;
    }
    console.log(line);
  }
}

function formatContext(context?: LogContext): string {
  if (!context) {
    return "";
  }

  const fields = Object.entries(context)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key}=${safeStringify(value)}`);

  return fields.join(", ");
}

function safeStringify(value: unknown): string {
  if (typeof value === "string") {
    return value.length > 160 ? `${value.slice(0, 160)}...(truncated)` : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    const text = JSON.stringify(value);
    if (!text) {
      return "";
    }
    return text.length > 160 ? `${text.slice(0, 160)}...(truncated)` : text;
  } catch {
    return "[unserializable]";
  }
}
