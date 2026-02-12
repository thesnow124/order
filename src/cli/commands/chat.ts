import readline from "node:readline/promises";
import {stdin as input, stdout as output} from "node:process";
import type {AssistantMessageEvent} from "@mariozechner/pi-ai";
import {createOrderAgentRuntime} from "../../runtime/agent.js";
import {AssistantOutputRenderer} from "../../runtime/assistant-output.js";

/**
 * `order chat`
 * 进入本地交互会话。
 */
export async function chatCommand(options?: { cwd?: string }): Promise<void> {
    const runtime = await createOrderAgentRuntime({cwd: options?.cwd, requireModel: true});
    const session = runtime.session;
    const renderer = new AssistantOutputRenderer({
        printRawModelOutput: runtime.config.logging.printRawModelOutput,
    });

    console.log("进入交互模式，输入 /exit 退出。你也可以输入 /reload-runtime 触发热加载。\n");

    const unsubscribe = session.subscribe((event) => {
        if (event.type === "message_start") {
            const message = event.message as { role?: string } | undefined;
            if (message?.role === "assistant") {
                renderer.beginAssistantMessage();
            }
            return;
        }

        if (event.type === "message_update") {
            const streamEvent = event.assistantMessageEvent as AssistantMessageEvent;
            renderer.handleStreamEvent(streamEvent);
            return;
        }

        if (event.type === "message_end") {
            const message = event.message as { role?: string } | undefined;
            if (message?.role === "assistant") {
                renderer.finishAssistantMessage(event.message);
            }
            return;
        }

    });

    const rl = readline.createInterface({input, output});

    try {
        while (true) {
            const line = (await rl.question("order> ")).trim();
            if (!line) {
                continue;
            }

            if (line === "/exit" || line === "exit" || line === "quit") {
                break;
            }

            try {
                await session.prompt(line);
            } catch (error) {
                console.error("[chat] 执行失败:", error instanceof Error ? error.message : String(error));
            }
        }
    } finally {
        rl.close();
        unsubscribe();
        runtime.dispose();
    }
}
