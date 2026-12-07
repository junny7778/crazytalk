// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { gunzipSync, gzipSync } from "node:zlib";
import { gzipCompressionMiddleware } from "./compression";

function withServer(
  handler: (
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
  ) => void,
) {
  const mw = gzipCompressionMiddleware();
  const server = createServer((req, res) => mw(req, res, () => handler(req, res)));
  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

describe("gzipCompressionMiddleware", () => {
  it("compresses JSON responses >= 1KB when Accept-Encoding includes gzip", async () => {
    const payload = JSON.stringify({
      rows: Array.from({ length: 400 }, (_, i) => ({ id: i, name: "item-" + i })),
    });
    expect(Buffer.byteLength(payload)).toBeGreaterThan(2048);
    const srv = await withServer((_req, res) => {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(payload);
    });
    try {
      const wire = await new Promise<{
        encoding: string | undefined;
        vary: string | undefined;
        raw: Buffer;
      }>((resolve) => {
        import("node:http").then(({ get }) => {
          get(srv.url, { headers: { "Accept-Encoding": "gzip" } }, (r) => {
            const chunks: Buffer[] = [];
            r.on("data", (c) => chunks.push(c));
            r.on("end", () =>
              resolve({
                encoding: r.headers["content-encoding"],
                vary: Array.isArray(r.headers.vary)
                  ? r.headers.vary.join(",")
                  : r.headers.vary,
                raw: Buffer.concat(chunks),
              }),
            );
          });
        });
      });
      expect(wire.encoding).toBe("gzip");
      expect(wire.vary).toContain("Accept-Encoding");
      expect(wire.raw.length).toBeLessThan(Buffer.byteLength(payload));
      expect(gunzipSync(wire.raw).toString("utf8")).toBe(payload);
    } finally {
      await srv.close();
    }
  });

  it("skips responses that already set Content-Encoding", async () => {
    const gz = gzipSync(Buffer.from("x".repeat(2048)));
    const srv = await withServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Encoding", "gzip");
      res.end(gz);
    });
    try {
      const res = await fetch(srv.url, { headers: { "Accept-Encoding": "gzip" } });
      expect(res.headers.get("content-encoding")).toBe("gzip");
      expect(await res.text()).toBe("x".repeat(2048));
    } finally {
      await srv.close();
    }
  });

  it("skips payloads < 1KB and binary image/video streams", async () => {
    const srv = await withServer((req, res) => {
      if (req.url === "/small") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.setHeader("Content-Type", "image/webp");
      res.end(Buffer.alloc(4096, 1));
    });
    try {
      const small = await fetch(`${srv.url}/small`, {
        headers: { "Accept-Encoding": "gzip" },
      });
      expect(small.headers.get("content-encoding")).toBeNull();
      expect(await small.json()).toEqual({ ok: true });

      const binary = await fetch(`${srv.url}/img`, {
        headers: { "Accept-Encoding": "gzip" },
      });
      expect(binary.headers.get("content-encoding")).toBeNull();
      expect((await binary.arrayBuffer()).byteLength).toBe(4096);
    } finally {
      await srv.close();
    }
  });

  it("skips compression when client does not accept gzip", async () => {
    const payload = JSON.stringify({ data: "a".repeat(2000) });
    const srv = await withServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(payload);
    });
    try {
      // Use raw http to ensure Accept-Encoding is identity
      const res = await new Promise<{ encoding: string | undefined; body: string }>(
        (resolve) => {
          import("node:http").then(({ get }) => {
            get(srv.url, { headers: { "Accept-Encoding": "identity" } }, (r) => {
              const chunks: Buffer[] = [];
              r.on("data", (c) => chunks.push(c));
              r.on("end", () =>
                resolve({
                  encoding: r.headers["content-encoding"],
                  body: Buffer.concat(chunks).toString("utf8"),
                }),
              );
            });
          });
        },
      );
      expect(res.encoding).toBeUndefined();
      expect(res.body).toBe(payload);
    } finally {
      await srv.close();
    }
  });
});
