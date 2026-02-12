import type { AssistantMessage, AssistantMessageEvent } from "@mariozechner/pi-ai";

type AssistantOutputRendererOptions = {
  printRawModelOutput?: boolean;
};

/**
 * 统一处理 Assistant 输出流。
 *
 * 兼容场景：
 * 1. 正常流式：text_delta
 * 2. 非增量输出：仅 text_end
 * 3. 仅 done 给出最终消息
 * 4. message_end 兜底
 */
export class AssistantOutputRenderer {
  private readonly printRawModelOutput: boolean;
  private sawOutput = false;
  private deltaSeenByIndex = new Set<number>();
  private endedWithNewline = false;

  constructor(options?: AssistantOutputRendererOptions) {
    this.printRawModelOutput = options?.printRawModelOutput === true;
  }

  beginAssistantMessage(): void {
    this.sawOutput = false;
    this.deltaSeenByIndex = new Set<number>();
    this.endedWithNewline = false;
  }

  handleStreamEvent(event: AssistantMessageEvent): void {
    if (event.type === "text_delta") {
      this.deltaSeenByIndex.add(event.contentIndex);
      this.write(event.delta);
      return;
    }

    if (event.type === "text_end") {
      // 某些 provider 只给 text_end，不给 text_delta。
      if (!this.deltaSeenByIndex.has(event.contentIndex)) {
        this.write(event.content);
      }
      return;
    }

    if (event.type === "done") {
      // 最后一层兜底：如果前面没有任何可见输出，则从最终消息里抽文本。
      if (!this.sawOutput) {
        const doneError = extractAssistantError(event.message);
        if (doneError) {
          this.write(`[模型错误] ${doneError}`);
          return;
        }

        const text = extractAssistantText(event.message);
        if (text) {
          this.write(text);
        }
      }
      return;
    }

    if (event.type === "error") {
      const errorText = extractAssistantError(event.error) || "请求失败（未知错误）";
      this.write(`[模型错误] ${errorText}`);
      return;
    }
  }

  finishAssistantMessage(message: unknown): void {
    if (!this.sawOutput) {
      // 再兜底一次，避免 provider 完全不发 text_* 事件。
      const errorText = extractAssistantError(message);
      if (errorText) {
        this.write(`[模型错误] ${errorText}`);
      } else {
        const text = extractAssistantText(message);
        if (text) {
          this.write(text);
        } else {
          this.write("[模型无可见输出]");
        }
      }
    }

    // 让模型输出与后续结构化日志保持分行，避免粘连。
    this.ensureTrailingNewline();
    this.printRawMessage(message);
  }

  hasOutput(): boolean {
    return this.sawOutput;
  }

  private write(text: string): void {
    if (!text) {
      return;
    }
    this.sawOutput = true;
    process.stdout.write(text);
    this.endedWithNewline = text.endsWith("\n");
  }

  private ensureTrailingNewline(): void {
    if (!this.sawOutput || this.endedWithNewline) {
      return;
    }
    process.stdout.write("\n");
    this.endedWithNewline = true;
  }

  private printRawMessage(message: unknown): void {
    if (!this.printRawModelOutput) {
      return;
    }

    const raw = safeJsonStringify(message);
    process.stdout.write("[模型原始输出]\n");
    process.stdout.write(`${raw}\n`);
    this.sawOutput = true;
    this.endedWithNewline = true;
  }
}

function extractAssistantText(message: unknown): string {
  if (!isAssistantMessage(message)) {
    return "";
  }

  const chunks: string[] = [];
  for (const item of message.content) {
    if (item.type === "text" && typeof item.text === "string" && item.text) {
      chunks.push(item.text);
    }
  }

  return chunks.join("");
}

function extractAssistantError(message: unknown): string {
  if (!isAssistantMessage(message)) {
    return "";
  }

  if (message.stopReason !== "error") {
    return "";
  }

  if (typeof message.errorMessage === "string" && message.errorMessage.trim()) {
    return message.errorMessage.trim();
  }

  return "请求失败（未提供错误详情）";
}

function isAssistantMessage(value: unknown): value is AssistantMessage {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const obj = value as Record<string, unknown>;
  return obj.role === "assistant" && Array.isArray(obj.content);
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch (error) {
    return JSON.stringify(
      {
        error: "ERR_RAW_MODEL_OUTPUT_STRINGIFY",
        message: error instanceof Error ? error.message : String(error),
      },
      null,
      2,
    );
  }
}
