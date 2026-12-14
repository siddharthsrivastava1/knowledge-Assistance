import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import * as core from "./core.js";
import { ask } from "./agent.js";
import { consumeRateLimit } from "./rateLimit.js";

const app = express();
app.use(express.json());

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public");
app.use(express.static(publicDir));

function rateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const id = req.header("x-api-key") || req.ip || "unknown";
  const max = Number(process.env.RATE_LIMIT_MAX ?? 30);
  const windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000);
  const result = consumeRateLimit(id, max, windowMs);
  if (!result.allowed) {
    core.audit(core.teamFor(req.header("x-api-key")) ?? null, req.path, "", "rate_limited");
    res.setHeader("Retry-After", String(result.retryAfterSec));
    return void res.status(429).json({ error: "Too many requests" });
  }
  next();
}

function requireTeam(req: express.Request, res: express.Response, next: express.NextFunction) {
  const team = core.teamFor(req.header("x-api-key"));
  if (!team) {
    core.audit(null, req.path, "", "unauthorized");
    return void res.status(401).json({ error: "Unauthorized" });
  }
  res.locals.team = team;
  next();
}

app.post("/ask", rateLimit, requireTeam, async (req, res) => {
  const q = z.string().min(1).safeParse(req.body?.question);
  if (!q.success) return void res.status(400).json({ error: "question is required" });
  try {
    const out = await ask(q.data, res.locals.team);
    core.audit(res.locals.team, "ask", q.data, out.answer === core.IDK ? "refused" : "answered");
    res.json(out);
  } catch {
    core.audit(res.locals.team, "ask", q.data, "error");
    res.status(500).json({ error: "Internal error" });
  }
});

const reply = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v) }] });

function mcpFor(team: string) { // team comes from the key, never from tool input
  const mcp = new McpServer({ name: "knowledge", version: "1.0.0" });
  mcp.registerTool("search_knowledge", { description: "Search company documents", inputSchema: { query: z.string() } },
    async ({ query }) => {
      const hits = await core.searchForTool(query, team);
      core.audit(team, "search_knowledge", query, hits === core.NOT_FOUND ? "not_found" : "found");
      return reply(hits);
    });
  mcp.registerTool("get_document_section", { description: "Get one section", inputSchema: { docId: z.string(), sectionId: z.string() } },
    async ({ docId, sectionId }) => {
      const hit = await core.getSection(docId, sectionId, team);
      core.audit(team, "get_document_section", `${docId}/${sectionId}`, hit ? "found" : "not_found");
      return reply(hit ?? core.NOT_FOUND);
    });
  mcp.registerTool("list_sources", { description: "List accessible documents" }, async () => {
    core.audit(team, "list_sources", "", "found");
    return reply(await core.listSources(team));
  });
  return mcp;
}

app.post("/mcp", rateLimit, requireTeam, async (req, res) => {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => transport.close());
  await mcpFor(res.locals.team).connect(transport);
  await transport.handleRequest(req, res, req.body);
});

await core.index();
app.listen(3000, () => console.log("listening on :3000"));
