/** Largest file (in bytes) whose content the observation copy keeps. A file of exactly this size is captured. */
export const FILE_COPY_LIMIT_BYTES = 20000;

/** What the host knows about one file it looked at after a tool ran. Never sent to the Service. */
export interface FileRecord {
  name: string;
  bytes: number;
  state: "captured" | "omitted";
  /** Omitted only: why the content is not in the copy. */
  reason?: string;
  /** Omitted only: what record was kept instead. */
  kept?: string;
}

const bytesLabel = (n: number) => `${n.toLocaleString("en-US")}바이트`;

export function capturedRecord(name: string, bytes: number): FileRecord {
  return { name, bytes, state: "captured" };
}

export function omittedRecord(name: string, bytes: number): FileRecord {
  return {
    name,
    bytes,
    state: "omitted",
    reason: `${bytesLabel(bytes)} > ${bytesLabel(FILE_COPY_LIMIT_BYTES)} 한도`,
    kept: `파일 이름과 크기(${bytesLabel(bytes)})만 남기고 내용은 기록하지 않았습니다`,
  };
}

/** The text of the record kept for an omitted file. It carries no content of the file. */
export function omissionText(rec: FileRecord): string {
  return `${rec.name}: 사본에서 제외 (${rec.reason}). ${rec.kept}.`;
}

/**
 * Text of a captured file's event. The file name leads when it fits; a file of exactly the limit has no room
 * for it, and its content wins (the name is in the tool request next to it).
 */
export function artifactText(name: string, content: string, limit: number): string {
  const withName = name + "\n" + content;
  return withName.length <= limit ? withName : content;
}

export function fileRecordOf(event: unknown): FileRecord | undefined {
  const r = (event as { file_record?: unknown } | null | undefined)?.file_record as Partial<FileRecord> | undefined;
  if (!r || typeof r.name !== "string" || typeof r.bytes !== "number") return undefined;
  if (r.state !== "captured" && r.state !== "omitted") return undefined;
  return r as FileRecord;
}

/** Captured and omitted files, kept apart. A batch saved before this record existed has neither. */
export function summarizeFiles(events: readonly unknown[]): { captured: FileRecord[]; omitted: FileRecord[] } {
  const all = events.map(fileRecordOf).filter((r): r is FileRecord => !!r);
  return { captured: all.filter((r) => r.state === "captured"), omitted: all.filter((r) => r.state === "omitted") };
}

export const isOmissionEvent = (event: unknown) => fileRecordOf(event)?.state === "omitted";
