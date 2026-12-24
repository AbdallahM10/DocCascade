import type { Response } from 'express';

/** Sends Server-Sent Events: a normal HTTP response that stays open and delivers messages. */
export class EventStream {
  constructor(private readonly res: Response) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no', // tells nginx to pass every event on at once
    });
  }

  send(event: string, data: unknown): void {
    // JSON has no raw line breaks, so each event is exactly two lines and an empty one.
    this.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  end(): void {
    this.res.end();
  }
}

/** Reads the `data:` lines of an event stream sent by another server. */
export async function* readSseData(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const bytes of body) {
    // A network packet can end in the middle of a line, or even of a character.
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim();
  }
  if (buffer.startsWith('data:')) yield buffer.slice(5).trim();
}
