// Small HTTP helpers shared by the server and the API routes.

import type http from 'node:http';

export const MAX_BODY = 5 * 1024 * 1024; // GitHub caps webhook payloads at 25MB; PR events are far smaller

export function header(req: http.IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Browsers send Origin on POST; it must match the Host we were reached on. */
export function sameOrigin(req: http.IncomingMessage): boolean {
  const origin = header(req, 'origin');
  if (!origin) return false;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function readBody(req: http.IncomingMessage, limit = MAX_BODY): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        // Stop reading; the caller answers 413 and closes the connection once the answer is out.
        req.off('data', onData);
        req.pause();
        reject(new Error('body too large'));
      } else chunks.push(c);
    };
    req.on('data', onData);
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
