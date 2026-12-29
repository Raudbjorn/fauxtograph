import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import type { Request, Response } from "express";

/**
 * Same-origin HTTP + WebSocket reverse proxy for Collabora Online (`/browser/*` and `/cool/*`).
 * Blocks `/cool/convert-to*` from browsers (conversion is backend-only) so Collabora runs
 * cleanly under Fauxtograph's own port without requiring nginx or extra TLS certificates.
 */
export function createOfficeHttpProxy(officeUrl: string) {
  const upstream = new URL(officeUrl);
  const port = Number(upstream.port || (upstream.protocol === "https:" ? 443 : 80));

  return (req: Request, res: Response) => {
    if (req.originalUrl.startsWith("/cool/convert-to")) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    const proxyReq = http.request(
      {
        hostname: upstream.hostname,
        port,
        path: req.originalUrl,
        method: req.method,
        headers: {
          ...req.headers,
          host: req.headers.host ?? upstream.host,
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on("error", (err) => {
      if (!res.headersSent) {
        res.status(502).json({
          error: "OFFICE_UNAVAILABLE",
          message: `Collabora Online is not reachable at ${officeUrl}: ${err.message}`,
        });
      } else {
        res.end();
      }
    });

    req.pipe(proxyReq);
  };
}

/** Handles WebSocket upgrade requests for `/cool/*` and tunnels them directly to Collabora Online. */
export function attachOfficeWsProxy(server: http.Server, officeUrl: string): void {
  const upstream = new URL(officeUrl);
  const port = Number(upstream.port || (upstream.protocol === "https:" ? 443 : 80));

  server.on("upgrade", (req: http.IncomingMessage, clientSocket: Duplex, head: Buffer) => {
    const url = req.url ?? "";
    if (!url.startsWith("/cool/") && !url.startsWith("/browser/")) {
      clientSocket.destroy();
      return;
    }

    const upstreamSocket = net.connect(port, upstream.hostname, () => {
      const headerLines: string[] = [`${req.method ?? "GET"} ${url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        headerLines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      upstreamSocket.write(`${headerLines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) upstreamSocket.write(head);
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });

    const tearDown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    };
    upstreamSocket.on("error", tearDown);
    clientSocket.on("error", tearDown);
  });
}
