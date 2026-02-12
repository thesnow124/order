#!/usr/bin/env node
import { Command } from "commander";
import { chatCommand } from "./commands/chat.js";
import { indexBuildCommand } from "./commands/index_build.js";
import { runTaskCommand } from "./commands/run.js";
import { toolListCommand } from "./commands/tool_list.js";
import { toolReloadCommand } from "./commands/tool_reload.js";

async function main(): Promise<void> {
  const program = new Command();

  program
    .name("order")
    .description("order - 本地 AI 助手 CLI（读写文件/写代码/跑 bash/联网搜索/自举扩展）")
    .version("0.1.0");

  program
    .command("run")
    .description("执行单轮任务")
    .argument("<task>", "任务文本")
    .option("--cwd <cwd>", "order 项目根目录（可选）")
    .action(async (task: string, options: { cwd?: string }) => {
      await runTaskCommand(task, { cwd: options.cwd });
    });

  program
    .command("chat")
    .description("进入交互会话")
    .option("--cwd <cwd>", "order 项目根目录（可选）")
    .action(async (options: { cwd?: string }) => {
      await chatCommand({ cwd: options.cwd });
    });

  const tool = program.command("tool").description("工具相关命令");

  tool
    .command("list")
    .description("列出可发现工具与技能")
    .option("--cwd <cwd>", "order 项目根目录（可选）")
    .action((options: { cwd?: string }) => {
      toolListCommand({ cwd: options.cwd });
    });

  tool
    .command("reload")
    .description("重新扫描工具与技能资源")
    .option("--cwd <cwd>", "order 项目根目录（可选）")
    .action((options: { cwd?: string }) => {
      toolReloadCommand({ cwd: options.cwd });
    });

  const index = program.command("index").description("索引相关命令");

  index
    .command("build")
    .description("构建项目索引")
    .option("--cwd <cwd>", "order 项目根目录（可选）")
    .option("--root <root>", "索引根目录（相对 projectRoot）")
    .action(async (options: { cwd?: string; root?: string }) => {
      await indexBuildCommand({ cwd: options.cwd, root: options.root });
    });

  if (process.argv.length <= 2) {
    program.outputHelp();
    return;
  }

  await program.parseAsync(process.argv);
}

main().catch((error) => {
  console.error("order CLI 启动失败:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
