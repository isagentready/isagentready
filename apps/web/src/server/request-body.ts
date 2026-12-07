/** The body bytes up to `limit`, or `null` for a larger body. The read stops at the limit. */
export const readLimited = async (request: Request, limit: number): Promise<Uint8Array | null> => {
  if (!(Number(request.headers.get("content-length") ?? "0") <= limit)) {
    return null;
  }
  const reader = request.body?.getReader();
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for (
    let chunk = await reader?.read();
    chunk !== undefined && !chunk.done;
    chunk = await reader?.read()
  ) {
    size += chunk.value.length;
    if (size > limit) {
      await reader?.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
  const body = new Uint8Array(size);
  chunks.reduce((offset, part) => {
    body.set(part, offset);
    return offset + part.length;
  }, 0);
  return body;
};
