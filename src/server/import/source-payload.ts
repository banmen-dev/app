// JSON の UTF-8 バイト数を数え、大きい項目から丸ごと落とす。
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
    return [{ field, bytes: field.length > MAX_BYTES ? field.length + 1 : utf8.encode(field).length + 1 }];
  });
  let bytes = Math.max(2, 1 + fields.reduce((total, field) => total + field.bytes, 0));
  if (bytes <= MAX_BYTES)
    return { json: `{${fields.map(({ field }) => field).join(',')}}`, bytes, isTruncated: 0, generation };
  fields.sort((a, b) => a.bytes - b.bytes);
  while (bytes > MAX_BYTES) bytes -= fields.pop()!.bytes;
  return { json: `{${fields.map(({ field }) => field).join(',')}}`, bytes, isTruncated: 1, generation };
}
