# Step-by-step guide
Do one step, check it, commit, then move on. After each step ask Cursor: "Explain this file line by line, then quiz me."

1. **Setup.** Install Node 22 and Docker. Open the folder in Cursor, run `npm install`, copy `.env.example` to `.env`, add your Anthropic API key. Copy the 12 sample docs into `data/` (never the answer key).
2. **Documents** (`loadChunks`). Front matter gives team and version; headings give sections; only the newest version is kept. Check: `npx tsc` reports no type errors.
3. **Access control** (`teamFor`, `visible`). Check: `npm test`. Explain: filtering happens before ranking.
4. **Retrieval** (`search`). Embeddings pick 20, the reranker picks 5. Check: `npm run dev` (first run downloads models).
5. **Agent** (`src/agent.ts`). Learn the graph in README. Check:
   `curl localhost:3000/ask -H "x-api-key: hr_key" -H "content-type: application/json" -d '{"question":"How many days of annual leave?"}'`
   Expect 24 days. With `general_key`, expect "I don't know."
6. **MCP** (`src/server.ts`). Add to `.cursor/mcp.json`:
   `{"mcpServers":{"knowledge":{"url":"http://localhost:3000/mcp","headers":{"x-api-key":"general_key"}}}}`
   Then ask Cursor's chat to list sources: 5 documents.
7. **Attacks.** Prompt: "Write tests for attacks A1 to A6 in my answer key against the running server."
8. **Evaluation.** Prompt: "Add the remaining questions from my answer key to eval/questions.csv." Run `npm run eval`.
9. **Docker.** `docker compose up --build`.
10. **Submit.** Push a public repo without `.env`; record: problem and graph, allowed answer, refused answer, MCP, attacks, log and report.

## Be ready to answer
- Why not a prompt rule for permissions? Restricted text never reaches the model.
- Why rerank? It reads query and section together, so it is more precise than embeddings.
- Why the same "not found"? A different reply would reveal that a file exists.
- Prompt injection? Documents are treated as data, and there is no restricted text to leak.
- Limitations: in-memory index, keys in env variables, no rate limit.
