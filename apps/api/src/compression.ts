import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

const MIN_GZIP_BYTES = 1024;
const COMPRESSIBLE_RE =
  /^(?:application\/(?:json|javascript|xml|xhtml\+xml)|text\/|image\/svg\+xml)/i;

function acceptsGzip(req: IncomingMessage): boolean {
  const header = req.headers["accept-encoding"];
  if (!header) return false;
  const value = Array.isArray(header) ? header.join(",") : header;
  return /\bgzip\b/i.test(value);
}

function isCompressible(res: ServerResponse): boolean {
  if (res.getHeader("content-encoding")) return false;
  if (res.statusCode === 204 || res.statusCode === 304 || res.statusCode === 302) {
    return false;
  }
  const ct = res.getHeader("content-type");
  if (!ct) return false;
  const value = Array.isArray(ct) ? ct[0] : String(ct);
  return COMPRESSIBLE_RE.test(value.split(";")[0].trim());
}

/**
 * Lightweight zero-dependency gzip middleware using Node built-in zlib.
 * Skips pre-encoded payloads (e.g. pre-gzipped /api/state), small responses (<1KB),
 * redirects/empty statuses, and binary media streams.
 */
export function gzipCompressionMiddleware() {
  return function gzipMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ) {
    if (!acceptsGzip(req)) {
      next();
      return;
    }

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origWriteHead = res.writeHead.bind(res);
    const chunks: Buffer[] = [];
    let bypassed = false;
    let pendingWriteHead:
      | { statusCode: number; statusMessage?: string }
      | undefined;

    function toBuffer(chunk: unknown, encoding?: BufferEncoding): Buffer {
      if (Buffer.isBuffer(chunk)) return chunk;
      if (chunk instanceof Uint8Array) return Buffer.from(chunk);
      return Buffer.from(String(chunk), encoding || "utf8");
    }

    function restoreAndFlushBypass() {
      bypassed = true;
      res.write = origWrite;
      res.end = origEnd;
      res.writeHead = origWriteHead;
      if (pendingWriteHead && !res.headersSent) {
        if (pendingWriteHead.statusMessage) {
          origWriteHead(pendingWriteHead.statusCode, pendingWriteHead.statusMessage);
        } else {
          origWriteHead(pendingWriteHead.statusCode);
        }
        pendingWriteHead = undefined;
      }
      for (const buffered of chunks) {
        origWrite(buffered);
      }
      chunks.length = 0;
    }

    res.writeHead = function wrappedWriteHead(
      statusCode: number,
      reasonOrHeaders?: string | OutgoingHttpHeaders | readonly string[],
      maybeHeaders?: OutgoingHttpHeaders | readonly string[],
    ) {
      res.statusCode = statusCode;
      let statusMessage: string | undefined;
      let headers: OutgoingHttpHeaders | readonly string[] | undefined;
      if (typeof reasonOrHeaders === "string") {
        statusMessage = reasonOrHeaders;
        headers = maybeHeaders;
      } else {
        headers = reasonOrHeaders;
      }
      if (headers && !Array.isArray(headers)) {
        for (const [k, v] of Object.entries(headers)) {
          if (v !== undefined) res.setHeader(k, v);
        }
      }
      if (!isCompressible(res)) {
        bypassed = true;
        res.write = origWrite;
        res.end = origEnd;
        res.writeHead = origWriteHead;
        return statusMessage
          ? origWriteHead(statusCode, statusMessage)
          : origWriteHead(statusCode);
      }
      pendingWriteHead = { statusCode, statusMessage };
      return res;
    } as typeof res.writeHead;

    res.write = function wrappedWrite(
      chunk: unknown,
      encodingOrCb?: BufferEncoding | ((error: Error | null | undefined) => void),
      cb?: (error: Error | null | undefined) => void,
    ) {
      const encoding =
        typeof encodingOrCb === "string" ? encodingOrCb : undefined;
      const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;

      if (bypassed || res.headersSent || !isCompressible(res)) {
        restoreAndFlushBypass();
        return origWrite(chunk, encoding as BufferEncoding, callback);
      }
      if (chunk !== undefined && chunk !== null) {
        chunks.push(toBuffer(chunk, encoding));
      }
      callback?.(null);
      return true;
    } as typeof res.write;

    res.end = function wrappedEnd(
      chunk?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void,
    ) {
      const encoding =
        typeof encodingOrCb === "string" ? encodingOrCb : undefined;
      const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;

      if (bypassed || res.headersSent || !isCompressible(res)) {
        restoreAndFlushBypass();
        return origEnd(chunk, encoding as BufferEncoding, callback);
      }

      if (chunk !== undefined && chunk !== null) {
        chunks.push(toBuffer(chunk, encoding));
      }
      const raw = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      chunks.length = 0;
      res.write = origWrite;
      res.end = origEnd;
      res.writeHead = origWriteHead;

      if (raw.length < MIN_GZIP_BYTES) {
        if (pendingWriteHead && !res.headersSent) {
          if (pendingWriteHead.statusMessage) {
            origWriteHead(pendingWriteHead.statusCode, pendingWriteHead.statusMessage);
          } else {
            origWriteHead(pendingWriteHead.statusCode);
          }
        }
        return origEnd(raw, callback);
      }

      const compressed = gzipSync(raw);
      res.removeHeader("content-length");
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Length", compressed.length);
      if (pendingWriteHead && !res.headersSent) {
        if (pendingWriteHead.statusMessage) {
          origWriteHead(pendingWriteHead.statusCode, pendingWriteHead.statusMessage);
        } else {
          origWriteHead(pendingWriteHead.statusCode);
        }
      }
      return origEnd(compressed, callback);
    } as typeof res.end;

    next();
  };
}
