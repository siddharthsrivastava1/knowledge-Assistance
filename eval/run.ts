import fs from "node:fs";
import * as core from "../src/core.js";
import { ask } from "../src/agent.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u202f\u00a0]/g, " ")
    .replace(/\s+%/g, "%")
    .replace(/\s+/g, " ")
    .trim();

let hit = 0, cite = 0, ans = 0, answerable = 0, ref = 0, refusals = 0;
const rows: string[] = [];
const lines = fs.readFileSync("eval/questions.csv", "utf8").trim().split("\n").slice(1);
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const [id, team, question, expect, title, section] = line.trim().split("|");
  if (i > 0) await sleep(Number(process.env.EVAL_DELAY_MS ?? 1500));
  const out = await ask(question, team);
  let ok: boolean;
  if (expect === "IDK") { refusals++; ok = out.answer === core.IDK; ref += +ok; }
  else {
    answerable++;
    const match = (c: any) => c.title.includes(title) && c.section.includes(section);
    hit += +(await core.search(question, team)).some(match);
    const c = out.citations.some(match); cite += +c;
    ok = norm(out.answer).includes(norm(expect));
    ans += +ok;
    ok &&= c;
  }
  rows.push(`| ${id} | ${ok ? "pass" : "FAIL"} |`);
}
fs.writeFileSync("eval/report.md", ["# Evaluation", "", `- Retrieval hit@5: ${hit}/${answerable}`,
  `- Citation accuracy: ${cite}/${answerable}`, `- Answer accuracy: ${ans}/${answerable}`,
  `- Refusal accuracy: ${ref}/${refusals}`, "", "| Q | Result |", "|---|---|", ...rows].join("\n"));
