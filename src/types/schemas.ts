/**
 * JSON Schema 最小子集定义。
 * 说明：本项目只需要覆盖工具参数常见类型，避免引入复杂 schema 解析器。
 */
export type JsonSchema = {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  description?: string;
  enum?: Array<string | number | boolean | null>;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  additionalProperties?: boolean | JsonSchema;
};
