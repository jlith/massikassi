/**
 * A small stand-in for the Functions host, for when Azure Functions Core
 * Tools isn't installed. It serves the same handlers on http://localhost:7071/api.
 * The real setup is `npm run dev` in the repository root (SWA CLI + Core Tools).
 */
import { HttpRequest, InvocationContext } from "@azure/functions";
import { createServer } from "node:http";
import { routes } from "../src/functions";

const port = Number(process.env.API_PORT ?? 7071);
// No Docker needed: keep data in memory unless told otherwise (e.g. STORAGE=cosmos).
process.env.STORAGE ??= "memory";

const compiled = routes.map((r) => {
  const names: string[] = [];
  const pattern = new RegExp("^/api/" + r.route.replace(/\{(\w+)\}/g, (_m, n) => (names.push(n), "([^/]+)")) + "$");
  return { ...r, names, pattern };
});

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const method = (req.method ?? "GET") as "GET";
  for (const r of compiled) {
    const match = url.pathname.match(r.pattern);
    if (!match || !r.methods.includes(method)) continue;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    const request = new HttpRequest({
      url: url.toString(),
      method,
      headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
      params: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(match[i + 1])])),
      body: body ? { string: body } : undefined,
    });
    const context = new InvocationContext({ functionName: r.name });
    const out = (await r.handler(request, context)) as { status?: number; jsonBody?: unknown; headers?: Record<string, string> };
    if (out.jsonBody === undefined) {
      res.writeHead(out.status ?? 200, out.headers ?? {});
      res.end();
    } else {
      res.writeHead(out.status ?? 200, { "Content-Type": "application/json", ...(out.headers ?? {}) });
      res.end(JSON.stringify(out.jsonBody));
    }
    console.log(`${method} ${url.pathname} -> ${out.status ?? 200}`);
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
}).listen(port, () => console.log(`API (lite dev server, STORAGE=${process.env.STORAGE ?? "cosmos"}) on http://localhost:${port}/api`));
