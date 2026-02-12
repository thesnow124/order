import type { JsonSchema } from "./schemas.js";

/**
 * 技能元数据定义。
 */
export type SkillMetadata = {
  name: string;
  description: string;
  inputSchema?: JsonSchema;
  entry?: string;
};
