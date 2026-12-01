// JSON の UTF-8 バイト数を数え、収まる本文・ラベルを優先して大きい項目を落とす。
const MAX_BYTES = 512 * 1024;
const utf8 = new TextEncoder();

export type SourcePayload = {
  json: string;
  bytes: number;
  isTruncated: 0 | 1;
  generation: number;
};

export function serializeSourcePayload(
  payload: Readonly<Record<string, unknown>> | undefined,
  generation: number | undefined,
): SourcePayload | undefined {
  if (payload === undefined || generation === undefined) return undefined;
  const fields = Object.entries(payload).flatMap(([key, value]) => {
    const json = JSON.stringify(value);
    if (json === undefined) return [];
    const field = `${JSON.stringify(key)}:${json}`;
    const bytes = field.length > MAX_BYTES ? field.length + 1 : utf8.encode(field).length + 1;
    const priority = Number(key === 'body' || key === 'labels');
    return [{ key, field, bytes, priority }];
  });
  const omitted = new Set(fields.filter((field) => field.bytes >= MAX_BYTES).map((field) => field.key));
  const candidates = fields.filter((field) => !omitted.has(field.key));
  let bytes = 1 + candidates.reduce((total, field) => total + field.bytes, 0);
  if (bytes > MAX_BYTES) {
    const byDropOrder = [...candidates].sort((a, b) => a.priority - b.priority || b.bytes - a.bytes);
    for (const field of byDropOrder) {
      if (bytes <= MAX_BYTES) break;
      omitted.add(field.key);
      bytes -= field.bytes;
    }
  }
  const kept = candidates.filter((field) => !omitted.has(field.key));
  return {
    json: `{${kept.map(({ field }) => field).join(',')}}`,
    bytes: Math.max(2, bytes),
    isTruncated: omitted.size > 0 ? 1 : 0,
    generation,
  };
}
