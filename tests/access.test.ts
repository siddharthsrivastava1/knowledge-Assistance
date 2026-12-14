import test from "node:test";
import assert from "node:assert";
import { teamFor, visible } from "../src/core.js";

test("revoked and missing keys are rejected", () => {
  process.env.API_KEYS = "k:hr,old:hr"; process.env.REVOKED_KEYS = "old";
  assert.equal(teamFor("k"), "hr");
  assert.equal(teamFor("old"), null);
  assert.equal(teamFor(), null);
});
test("other teams' chunks are filtered out", () => {
  const chunks = [{ team: "hr" }, { team: "all" }] as any;
  assert.deepEqual(visible(chunks, "finance"), [{ team: "all" }]);
});
