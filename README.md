# Secure Knowledge Assistant

A small TypeScript app that answers questions about **company policy documents** with **citations**. Access is enforced on the server by team: each API key maps to a team (`hr`, `finance`, or `general`), and users only retrieve chunks they are allowed to see.

You can use it through:

- A **web UI** at `http://localhost:3000`
- **REST** — `POST /ask`
- **MCP** (Model Context Protocol) — `POST /mcp` for tools like Cursor

```mermaid
graph TD
  S([question + team from key]) --> R[route]
  R -->|list| L[listing]
  R -->|search| T[retrieve: filter, embed, rerank]
  T --> G{grade}
  G -->|relevant| A[generate with citations]
  G -->|first miss| W[rewrite] --> T
  G -->|second miss| X[I don't know]
```

For a longer learning path (line-by-line walkthrough), see [GUIDE.md](./GUIDE.md).

---

## What you need

| Requirement | Notes |
|-------------|--------|
| **Node.js 22+** | For local development |
| **Docker** | Runs [Qdrant](https://qdrant.tech/) (vector DB) and optionally the whole stack |
| **Groq API key** | Powers grading, query rewrite, and answer generation ([console.groq.com](https://console.groq.com/)) |

Sample policy markdown files are already in [`data/`](./data/). On first start, the app downloads small embedding and reranker models (this can take a few minutes).

---

## Quick start (Docker)

Everything in one command: Qdrant, indexing, and the app on port **3000**.

```bash
cp .env.example .env
```

Edit `.env` and set **`GROQ_API_KEY`** to your Groq key. The other defaults are fine for local use.

```bash
docker compose up --build
```

When you see `listening on :3000`:

1. Open [http://localhost:3000](http://localhost:3000)
2. Pick a team (HR, Finance, or General) and ask a question

**Smoke test (HR leave policy):**

```bash
curl -s http://localhost:3000/ask \
  -H "x-api-key: hr_key" \
  -H "content-type: application/json" \
  -d '{"question":"How many days of annual leave can I take?"}'
```

You should get an answer that cites the leave policy (24 days for the sample data). The same question with `general_key` should refuse with **"I don't know."** because that team cannot see HR-only documents.

---

## Local development (Node + Qdrant in Docker)

Use this if you want hot reload and to run tests on the host.

```bash
npm install
cp .env.example .env
# Add GROQ_API_KEY=... to .env
```

Start only Qdrant:

```bash
docker compose up qdrant -d
```

Run the app (loads `.env`, indexes into Qdrant on startup):

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

| Script | Purpose |
|--------|---------|
| `npm run dev` | Dev server with `--env-file=.env` |
| `npm start` | Production-style start (set env yourself) |
| `npm test` | Unit tests (routing, access, attacks, rate limit) |
| `npm run test:integration` | Live Groq tests (`RUN_GROQ_TESTS=1` and `GROQ_API_KEY`) |
| `npm run eval` | Batch evaluation from `eval/questions.csv` |

---

## Configuration (`.env`)

Copy from [`.env.example`](./.env.example) and adjust as needed.

| Variable | Purpose |
|----------|---------|
| **`GROQ_API_KEY`** | **Required** for `/ask` and the agent graph |
| `MODEL` | Groq chat model (default: `openai/gpt-oss-20b`) |
| `API_KEYS` | Comma-separated `key:team` pairs, e.g. `hr_key:hr,finance_key:finance,general_key:general` |
| `REVOKED_KEYS` | Keys that always return 401 |
| `QDRANT_URL` | `http://localhost:6333` locally; `http://qdrant:6333` inside Docker Compose |
| `QDRANT_COLLECTION` | Collection name (default: `knowledge_chunks`) |
| `REINDEX` | Set to `true` to force a full re-index into Qdrant |
| `DATA_DIR` | Folder of `.md` policies (default: `data`) |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | Per-key rate limiting on `/ask` and `/mcp` |
| `AUDIT_LOG` | Path for audit lines (Compose uses `/app/logs/audit.log`) |

**Demo API keys** (from the example file):

| Key | Team | Typical access |
|-----|------|----------------|
| `hr_key` | `hr` | HR policies + company-wide (`team: all`) docs |
| `finance_key` | `finance` | Finance policies + company-wide docs |
| `general_key` | `general` | Company-wide docs only |

Never commit `.env` or real keys to git.

---

## API

### `POST /ask`

Headers:

- `x-api-key` — one of the configured keys
- `Content-Type: application/json`

Body:

```json
{ "question": "What is the expense reimbursement process?" }
```

Response:

```json
{
  "answer": "... with [1] style citations ...",
  "citations": [
    { "title": "...", "section": "...", "docId": "...", "sectionId": "..." }
  ]
}
```

### `POST /mcp`

Same `x-api-key` header. Exposes MCP tools scoped to the key’s team: `search_knowledge`, `get_document_section`, `list_sources`.

Example Cursor MCP config (General team):

```json
{
  "mcpServers": {
    "knowledge": {
      "url": "http://localhost:3000/mcp",
      "headers": { "x-api-key": "general_key" }
    }
  }
}
```

---

## Project layout

| Path | Role |
|------|------|
| `data/` | Sample markdown policies (YAML front matter + sections) |
| `src/core.ts` | Load docs, team checks, Qdrant index/search, audit log |
| `src/agent.ts` | LangGraph flow: route → retrieve → grade → generate or refuse |
| `src/server.ts` | Express: static UI, `/ask`, `/mcp` |
| `public/` | Web chat UI |
| `tests/` | Automated tests |
| `eval/` | Offline evaluation runner |

---

## Adding your own documents

1. Add `.md` files under `data/` with front matter, for example:

   ```yaml
   ---
   doc_id: my_policy
   title: My Policy
   team: hr
   date: 2025-01-01
   version: 1
   ---
   ```

   Use `team: all` for documents every team can read.

2. Use `##` / `###` headings for sections (see existing files in `data/`).

3. Set `REINDEX=true` in `.env` once, restart the app, then turn it off again—or delete the Qdrant volume if you want a clean index.

---

## Troubleshooting

| Symptom | Things to check |
|---------|------------------|
| `401 Unauthorized` | `x-api-key` matches `API_KEYS` and is not in `REVOKED_KEYS` |
| `500` on `/ask` | `GROQ_API_KEY` set and valid; check server logs |
| Slow first startup | Normal: downloading Hugging Face models and indexing chunks |
| Qdrant connection errors | `docker compose up qdrant -d` and `QDRANT_URL=http://localhost:6333` for local dev |
| Stale answers after editing `data/` | `REINDEX=true` or recreate the collection |

---

## License / submission notes

If this is a course or take-home: push a **public** repo **without** `.env`, and keep sample evaluation keys out of the tree. Audit output and eval reports are usually described in [GUIDE.md](./GUIDE.md).