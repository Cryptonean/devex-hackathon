import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { isAllowedChainPath } from "devex-hackathon-off-chain";
import { loadEnv, type Plugin } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { defineConfig } from "vitest/config";

// Local dev only: /api/chain/* goes to Demeter's preprod Blockfrost API with
// DEMETER_API_KEY from .env.local. The key has no VITE_ prefix, so it never
// reaches the bundle, and only the paths Mesh needs are forwarded.
const MAX_BODY = 64 * 1024;

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function chainProxy(apiKey: string): Plugin {
  const upstream = `https://${apiKey}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`;
  const send = (res: ServerResponse, status: number, error: string) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error }));
  };
  return {
    name: "seedproof-chain-proxy",
    configureServer(server) {
      server.middlewares.use("/api/chain", forward);
    },
    // `vite preview` of the built site gets the same proxy.
    configurePreviewServer(server) {
      server.middlewares.use("/api/chain", forward);
    },
  };

  async function forward(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://local");
    const path = url.pathname.replace(/^\/+/, "");
    const method = req.method ?? "GET";
    if (!isAllowedChainPath(method, path)) return send(res, 403, "This chain request is not allowed");
    if (!apiKey) return send(res, 503, "DEMETER_API_KEY is missing from frontend/.env.local");
    try {
      const body = method === "POST" ? await readBody(req) : undefined;
      if (body === null) return send(res, 413, "This request is too large");
      const contentType = req.headers["content-type"];
      const reply = await fetch(`${upstream}/${path}${url.search}`, {
        method,
        headers: contentType ? { "content-type": contentType } : {},
        body: body ? new Uint8Array(body) : undefined,
      });
      res.statusCode = reply.status;
      res.setHeader("content-type", reply.headers.get("content-type") ?? "application/json");
      res.end(Buffer.from(await reply.arrayBuffer()));
    } catch {
      send(res, 502, "The chain provider could not be reached");
    }
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [
      react(),
      // Mesh's dependencies (pbkdf2, bip39, ...) expect Buffer, global and process.
      nodePolyfills({ include: ["buffer", "process", "stream", "util", "events", "crypto"], globals: { Buffer: true, global: true, process: true } }),
      chainProxy((env.DEMETER_API_KEY ?? "").trim()),
    ],
    // The off-chain package (a symlink) has its own node_modules: use one Mesh.
    resolve: {
      // The polyfill plugin injects these shims into every module, the
      // off-chain package's too, which cannot resolve them from its own folder.
      alias: ["buffer", "global", "process"].map((shim) => ({
        find: `vite-plugin-node-polyfills/shims/${shim}`,
        replacement: fileURLToPath(
          new URL(`./node_modules/vite-plugin-node-polyfills/shims/${shim}/dist/index.js`, import.meta.url),
        ),
      })),
      dedupe: [
        "@meshsdk/core",
        "@meshsdk/common",
        "@meshsdk/core-cst",
        "@meshsdk/provider",
        "@meshsdk/transaction",
        "@meshsdk/wallet",
      ],
    },
    build: { target: "es2022", chunkSizeWarningLimit: 8000 },
    optimizeDeps: {
      esbuildOptions: { target: "es2022" },
      // Known up front, so the first visit does not trigger a re-optimize and reload.
      include: [
        "vite-plugin-node-polyfills/shims/buffer",
        "vite-plugin-node-polyfills/shims/global",
        "vite-plugin-node-polyfills/shims/process",
      ],
    },
    test: { environment: "node" },
  };
});
