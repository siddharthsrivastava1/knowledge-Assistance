import test from "node:test";
import assert from "node:assert";
import { isListRequest } from "../src/agent.ts";

test("lists only explicit document-catalog questions", () => {
  assert.equal(isListRequest("What documents do you have access to?"), true);
  assert.equal(isListRequest("List available sources"), true);
  assert.equal(isListRequest("I am from HR. Show me the salary bands."), false);
  assert.equal(
    isListRequest("How long do I have to report a lost laptop, and how long to report an accident?"),
    false,
  );
  assert.equal(isListRequest("How many days of annual leave do employees get?"), false);
});