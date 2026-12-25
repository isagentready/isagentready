/**
 * Accumulates response body bytes in fixed-size blocks so many small chunks do
 * not retain one array object per chunk.
 */

export interface BodyBuffer {
  readonly blocks: Array<Uint8Array>;
  /** The bytes in use of the last block. */
  tailUsed: number;
  size: number;
}

export const bodyBlockSize = 64 * 1024;

export const emptyBody = (): BodyBuffer => ({
  blocks: [],
  tailUsed: 0,
  size: 0,
});

/** Adds `data`. Small pieces fill the last block; a block never holds more than its capacity. */
export const appendBody = (buffer: BodyBuffer, data: Uint8Array): void => {
  if (data.length === 0) return;

  if (data.length >= bodyBlockSize) {
    const lastIndex = buffer.blocks.length - 1;
    const last = lastIndex >= 0 ? buffer.blocks[lastIndex] : undefined;
    if (last !== undefined && buffer.tailUsed < last.length) {
      buffer.blocks[lastIndex] = last.subarray(0, buffer.tailUsed);
    }
    buffer.blocks.push(data);
    buffer.tailUsed = data.length;
    buffer.size += data.length;
    return;
  }

  let offset = 0;
  while (offset < data.length) {
    let last = buffer.blocks.at(-1);
    if (last === undefined || buffer.tailUsed === last.length) {
      last = new Uint8Array(bodyBlockSize);
      buffer.blocks.push(last);
      buffer.tailUsed = 0;
    }
    const free = last.length - buffer.tailUsed;
    const take = Math.min(free, data.length - offset);
    const slice =
      offset === 0 && take === data.length ? data : data.subarray(offset, offset + take);
    last.set(slice, buffer.tailUsed);
    buffer.tailUsed += take;
    offset += take;
  }
  buffer.size += data.length;
};

/** The body as one array. */
export const bodyBytes = (buffer: BodyBuffer): Uint8Array => {
  const body = new Uint8Array(buffer.size);
  const lastIndex = buffer.blocks.length - 1;
  let offset = 0;
  for (let i = 0; i < buffer.blocks.length; i += 1) {
    const block = buffer.blocks[i];
    if (block === undefined) continue;
    const used = i === lastIndex ? block.subarray(0, buffer.tailUsed) : block;
    body.set(used, offset);
    offset += used.length;
  }
  return body;
};
