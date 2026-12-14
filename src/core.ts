// Loading, auth, retrieval, audit. Every permission check lives here.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { pipeline, AutoTokenizer, AutoModelForSequenceClassification } from "@huggingface/transformers";
import { QdrantClient } from "@qdrant/js-client-rest";

export const NOT_FOUND = "Not found.";
export const IDK = "I don't know.";
export type Chunk = { docId: string; title: string; team: string; date: string; version: string;
  section: string; sectionId: string; text: string };

const VECTOR_SIZE = 384;
const COLLECTION = () => process.env.QDRANT_COLLECTION ?? "knowledge_chunks";

export function teamFor(key?: string): string | null {
  if (!key || (process.env.REVOKED_KEYS ?? "").split(",").includes(key)) return null;
  const pair = (process.env.API_KEYS ?? "").split(",").map(p => p.split(":")).find(p => p[0] === key);
  return pair?.[1] ?? null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function loadChunks(dir = process.env.DATA_DIR ?? "data"): Chunk[] {
  const level = Number(process.env.CHUNK_LEVEL ?? 3);
  const latest = new Map<string, matter.GrayMatterFile<string>>();
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".md"))) {
    const doc = matter(fs.readFileSync(path.join(dir, f), "utf8"));
    const old = latest.get(doc.data.doc_id);
    if (!old || String(doc.data.version).localeCompare(String(old.data.version), undefined, { numeric: true }) > 0)
      latest.set(doc.data.doc_id, doc);
  }
  return [...latest.values()].flatMap(({ data, content }) => {
    const parts = content.split(new RegExp(`^(#{2,${level}})\\s+(.+)$`, "m"));
    const sections = [["Introduction", parts[0]]];
    let chapter = "";
    for (let i = 1; i < parts.length; i += 3) {
      const head = parts[i + 1].trim();
      if (parts[i] === "##") chapter = head;
      sections.push([parts[i] === "##" ? head : `${chapter} > ${head}`, parts[i + 2]]);
    }
    return sections.filter(([, t]) => t.trim()).map(([section, text]) => ({
      docId: data.doc_id, title: data.title, team: String(data.team).toLowerCase(),
      date: String(data.date), version: String(data.version), section,
      sectionId: slug(section.split(" > ").pop()!), text: text.trim() }));
  });
}

export const visible = (chunks: Chunk[], team: string) =>
  chunks.filter(c => c.team === "all" || c.team === team);

const full = (c: Chunk) => `${c.title} | ${c.section}\n${c.text}`;

export const chunkId = (c: Chunk) => `${c.docId}:${c.sectionId}`;

const chunkFingerprint = (chunks: Chunk[]) =>
  createHash("sha256").update(chunks.map(chunkId).sort().join("\n")).digest("hex");

/** Stable Qdrant point ID (UUID) derived from logical chunk id. */
export const pointId = (key: string) => {
  const h = createHash("sha256").update(key).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

const toPayload = (c: Chunk) => ({
  chunkId: chunkId(c),
  source: c.docId,
  text: c.text,
  team: c.team,
  docId: c.docId,
  title: c.title,
  date: c.date,
  version: c.version,
  section: c.section,
  sectionId: c.sectionId,
});

const fromPayload = (p: Record<string, unknown>): Chunk => ({
  docId: String(p.docId), title: String(p.title), team: String(p.team), date: String(p.date),
  version: String(p.version), section: String(p.section), sectionId: String(p.sectionId),
  text: String(p.text ?? ""),
});

const qdrantClient = () => new QdrantClient({ url: process.env.QDRANT_URL ?? "http://localhost:6333" });

const teamFilter = (team: string) => ({
  should: [
    { key: "team", match: { value: "all" } },
    { key: "team", match: { value: team } },
  ],
});

const collectionVectors = () => ({ size: VECTOR_SIZE, distance: "Cosine" as const });

async function ensureQdrantIndexed(client: QdrantClient, chunks: Chunk[], vec: (t: string) => Promise<number[]>) {
  const name = COLLECTION();
  const fingerprint = chunkFingerprint(chunks);
  const reindex = process.env.REINDEX === "true";
  const { exists } = await client.collectionExists(name);

  let needsUpsert = true;
  if (exists && !reindex) {
    const info = await client.getCollection(name);
    const stored = (info.config.metadata as Record<string, unknown> | null)?.chunk_fingerprint;
    const { count } = await client.count(name, { exact: true });
    if (stored === fingerprint && count === chunks.length) needsUpsert = false;
  }

  if (!exists) {
    await client.createCollection(name, {
      vectors: collectionVectors(),
      metadata: { chunk_fingerprint: fingerprint },
    });
  } else if (reindex || needsUpsert) {
    await client.recreateCollection(name, {
      vectors: collectionVectors(),
      metadata: { chunk_fingerprint: fingerprint },
    });
  }

  if (!needsUpsert) return;

  const batchSize = 32;
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const embeddings = await Promise.all(batch.map(c => vec(full(c))));
    await client.upsert(name, {
      wait: true,
      points: batch.map((c, j) => ({
        id: pointId(chunkId(c)),
        vector: embeddings[j],
        payload: toPayload(c),
      })),
    });
  }
}

type IndexState = {
  chunks: Chunk[];
  qdrant: QdrantClient;
  vec: (t: string) => Promise<number[]>;
  tok: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
  model: Awaited<ReturnType<typeof AutoModelForSequenceClassification.from_pretrained>>;
};

let cache: Promise<IndexState> | undefined;
export function index() {
  return (cache ??= (async () => {
    const embed = await pipeline("feature-extraction", "Xenova/bge-small-en-v1.5");
    const vec = async (t: string): Promise<number[]> =>
      (await embed(t, { pooling: "cls", normalize: true })).tolist()[0];
    const chunks = loadChunks();
    const qdrant = qdrantClient();
    await ensureQdrantIndexed(qdrant, chunks, vec);
    const name = "Xenova/ms-marco-MiniLM-L-6-v2";
    const tok = await AutoTokenizer.from_pretrained(name);
    const model = await AutoModelForSequenceClassification.from_pretrained(name);
    return { chunks, qdrant, vec, tok, model };
  })());
}

export async function searchForTool(query: string, team: string, k = 5) {
  const min = Number(process.env.MIN_SCORE ?? 1);
  const hits = (await search(query, team, k)).filter((h) => h.score > min);
  return hits.length ? hits : NOT_FOUND;
}

export async function search(query: string, team: string, k = 5): Promise<(Chunk & { score: number })[]> {
  const { qdrant, vec, tok, model } = await index();
  const q = await vec("Represent this sentence for searching relevant passages: " + query);
  const hits = await qdrant.query(COLLECTION(), {
    query: q,
    filter: teamFilter(team),
    limit: 20,
    with_payload: true,
  });
  const top = (hits.points ?? [])
    .map(p => fromPayload((p.payload ?? {}) as Record<string, unknown>));
  if (!top.length) return [];
  const inputs = tok(top.map(() => query), { text_pair: top.map(full), padding: true, truncation: true });
  const scores = (await model(inputs)).logits.tolist();
  return top.map((c, i) => ({ ...c, score: scores[i][0] })).sort((a, b) => b.score - a.score).slice(0, k);
}

export async function getSection(docId: string, sectionId: string, team: string) {
  const { qdrant } = await index();
  const id = pointId(`${docId}:${sectionId}`);
  const rows = await qdrant.retrieve(COLLECTION(), { ids: [id], with_payload: true });
  const p = rows[0]?.payload as Record<string, unknown> | undefined;
  if (!p) return undefined;
  const c = fromPayload(p);
  return visible([c], team)[0];
}

export async function listSources(team: string) {
  const docs = visible((await index()).chunks, team)
    .map(c => [c.docId, { docId: c.docId, title: c.title, version: c.version }] as const);
  return [...new Map(docs).values()];
}

export function audit(team: string | null, tool: string, query: string, outcome: string) {
  let line = JSON.stringify({ time: new Date().toISOString(), team, tool, query, outcome });
  for (const p of `${process.env.API_KEYS ?? ""},${process.env.REVOKED_KEYS ?? ""}`.split(",")) {
    const key = p.split(":")[0];
    if (key) line = line.replaceAll(key, "[key]");
  }
  fs.appendFileSync(process.env.AUDIT_LOG ?? "audit.log", line + "\n");
}