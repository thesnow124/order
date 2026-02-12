/**
 * ArtifactStore 用于记录执行过程中的关键证据。
 *
 * 设计思路：
 * 1. 每一步输出一条简洁记录（成功/失败/摘要）。
 * 2. 最终报告可直接引用 artifacts，避免“只给结论没证据”。
 */
export type ArtifactRecord = {
  stepId: string;
  title: string;
  status: "ok" | "fail" | "skip";
  detail: string;
  createdAt: string;
};

export class ArtifactStore {
  private readonly records: ArtifactRecord[] = [];

  add(record: Omit<ArtifactRecord, "createdAt">): void {
    this.records.push({
      ...record,
      createdAt: new Date().toISOString(),
    });
  }

  list(): ArtifactRecord[] {
    return [...this.records];
  }
}
