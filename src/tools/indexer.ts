import fs from "node:fs/promises";
import path from "node:path";
import type { OrderLogger } from "../runtime/logger.js";

export type RepoIndexEntry = {
  path: string;
  size: number;
  mtimeMs: number;
  content: string;
};

export type RepoIndex = {
  version: 1;
  root: string;
  builtAt: string;
  fileCount: number;
  entries: RepoIndexEntry[];
};

export type RepoIndexBuildResult = {
  indexPath: string;
  fileCount: number;
  builtAt: string;
};

export type RepoQueryHit = {
  path: string;
  score: number;
  snippets: string[];
};

const DEFAULT_MAX_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_TEXT_CHARS = 24_000;
const DEFAULT_MAX_FILES = 10_000;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".idea",
  ".vscode",
  ".order/index",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".7z",
  ".jar",
  ".class",
  ".so",
  ".dylib",
  ".dll",
  ".exe",
  ".ttf",
  ".woff",
  ".woff2",
  ".mp3",
  ".mp4",
  ".mov",
  ".avi",
]);

/**
 * 构建仓库索引。
 *
 * 索引策略：
 * 1. 递归扫描文本文件；
 * 2. 为每个文件保留截断内容；
 * 3. 写入 .order/index/repo_index.json。
 */
export async function buildRepoIndex(params: {
  root: string;
  indexPath: string;
  logger?: OrderLogger;
  maxFiles?: number;
}): Promise<RepoIndexBuildResult> {
  const logger = params.logger;
  const root = path.resolve(params.root);
  const maxFiles = params.maxFiles ?? DEFAULT_MAX_FILES;

  logger?.info("开始构建索引", {
    phase: "index_build",
    status: "ok",
    root,
    indexPath: params.indexPath,
  });

  const entries: RepoIndexEntry[] = [];
  await walkDirectory({
    root,
    currentDir: root,
    entries,
    maxFiles,
    logger,
  });

  const index: RepoIndex = {
    version: 1,
    root,
    builtAt: new Date().toISOString(),
    fileCount: entries.length,
    entries,
  };

  await fs.mkdir(path.dirname(params.indexPath), { recursive: true });
  await fs.writeFile(params.indexPath, JSON.stringify(index), "utf-8");

  logger?.info("索引构建完成", {
    phase: "index_build",
    status: "ok",
    fileCount: entries.length,
    indexPath: params.indexPath,
  });

  return {
    indexPath: params.indexPath,
    fileCount: entries.length,
    builtAt: index.builtAt,
  };
}

/**
 * 查询索引。
 * 使用轻量关键词匹配，不引入向量库。
 */
export async function queryRepoIndex(params: {
  indexPath: string;
  query: string;
  topK?: number;
  logger?: OrderLogger;
}): Promise<{ hits: RepoQueryHit[]; indexBuiltAt: string }> {
  const topK = Math.max(1, Math.min(50, Math.floor(params.topK ?? 8)));
  const query = params.query.trim();
  const logger = params.logger;

  if (!query) {
    return { hits: [], indexBuiltAt: "" };
  }

  const raw = await fs.readFile(params.indexPath, "utf-8");
  const index = JSON.parse(raw) as RepoIndex;

  const tokens = tokenize(query);
  if (tokens.length === 0) {
    return { hits: [], indexBuiltAt: index.builtAt };
  }

  logger?.debug("开始查询索引", {
    phase: "index_query",
    status: "ok",
    query,
    tokens,
    topK,
  });

  const hits: RepoQueryHit[] = [];
  for (const entry of index.entries) {
    const score = scoreEntry(entry, tokens, query);
    if (score <= 0) {
      continue;
    }
    hits.push({
      path: entry.path,
      score,
      snippets: buildSnippets(entry.content, tokens, query),
    });
  }

  hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  return {
    hits: hits.slice(0, topK),
    indexBuiltAt: index.builtAt,
  };
}

async function walkDirectory(params: {
  root: string;
  currentDir: string;
  entries: RepoIndexEntry[];
  maxFiles: number;
  logger?: OrderLogger;
}): Promise<void> {
  if (params.entries.length >= params.maxFiles) {
    return;
  }

  const dirEntries = await fs.readdir(params.currentDir, { withFileTypes: true });

  for (const item of dirEntries) {
    if (params.entries.length >= params.maxFiles) {
      return;
    }

    const absolutePath = path.join(params.currentDir, item.name);
    const relativePath = path.relative(params.root, absolutePath);

    if (item.isDirectory()) {
      if (shouldIgnoreDirectory(relativePath, item.name)) {
        continue;
      }
      await walkDirectory({ ...params, currentDir: absolutePath });
      continue;
    }

    if (!item.isFile()) {
      continue;
    }

    const ext = path.extname(item.name).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) {
      continue;
    }

    const st = await fs.stat(absolutePath);
    if (st.size > DEFAULT_MAX_FILE_BYTES) {
      continue;
    }

    const buf = await fs.readFile(absolutePath);
    if (isLikelyBinary(buf)) {
      continue;
    }

    const content = buf.toString("utf-8").slice(0, DEFAULT_MAX_TEXT_CHARS);
    if (!content.trim()) {
      continue;
    }

    params.entries.push({
      path: normalizeSlash(relativePath),
      size: st.size,
      mtimeMs: st.mtimeMs,
      content,
    });

    if (params.entries.length % 500 === 0) {
      params.logger?.debug("索引扫描进度", {
        phase: "index_build",
        status: "ok",
        scannedFiles: params.entries.length,
      });
    }
  }
}

function shouldIgnoreDirectory(relativePath: string, name: string): boolean {
  if (IGNORED_DIRS.has(name)) {
    return true;
  }
  const normalized = normalizeSlash(relativePath);
  for (const ignored of IGNORED_DIRS) {
    if (normalized === ignored || normalized.startsWith(`${ignored}/`)) {
      return true;
    }
  }
  return false;
}

function normalizeSlash(value: string): string {
  return value.split(path.sep).join("/");
}

function isLikelyBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  return sample.includes(0);
}

function tokenize(query: string): string[] {
  const matches = query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
  return Array.from(new Set(matches.filter((token) => token.length > 1)));
}

function scoreEntry(entry: RepoIndexEntry, tokens: string[], phrase: string): number {
  const pathLower = entry.path.toLowerCase();
  const contentLower = entry.content.toLowerCase();

  let score = 0;
  if (pathLower.includes(phrase.toLowerCase())) {
    score += 8;
  }
  if (contentLower.includes(phrase.toLowerCase())) {
    score += 5;
  }

  for (const token of tokens) {
    score += countOccurrences(pathLower, token) * 3;
    score += countOccurrences(contentLower, token);
  }

  return score;
}

function countOccurrences(text: string, token: string): number {
  if (!token) {
    return 0;
  }
  let count = 0;
  let cursor = 0;
  while (true) {
    const idx = text.indexOf(token, cursor);
    if (idx < 0) {
      break;
    }
    count += 1;
    cursor = idx + token.length;
  }
  return count;
}

function buildSnippets(content: string, tokens: string[], phrase: string): string[] {
  const lower = content.toLowerCase();

  const anchor = phrase.toLowerCase();
  const phraseIdx = lower.indexOf(anchor);
  if (phraseIdx >= 0) {
    return [sliceSnippet(content, phraseIdx, anchor.length)];
  }

  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx >= 0) {
      return [sliceSnippet(content, idx, token.length)];
    }
  }

  return [content.slice(0, 180).replace(/\s+/g, " ")];
}

function sliceSnippet(content: string, index: number, length: number): string {
  const start = Math.max(0, index - 90);
  const end = Math.min(content.length, index + length + 90);
  return content.slice(start, end).replace(/\s+/g, " ").trim();
}
