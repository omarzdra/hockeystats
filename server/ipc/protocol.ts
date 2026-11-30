export const MAX_FRAME_BYTES = 256 * 1024;

/** Socket must use setEncoding('utf8') to preserve split multibyte characters. */
export function frames(onFrame: (line: string) => void) {
  let buffer = '';
  return (chunk: string) => {
    buffer += chunk;
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (Buffer.byteLength(line) > MAX_FRAME_BYTES) throw new Error('FRAME_TOO_LARGE');
      if (line.trim()) onFrame(line);
    }
    if (Buffer.byteLength(buffer) > MAX_FRAME_BYTES) throw new Error('FRAME_TOO_LARGE');
  };
}
