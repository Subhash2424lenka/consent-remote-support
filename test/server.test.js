import test from "node:test";
import assert from "node:assert/strict";
import { server } from "../server.js";

test("creates and reads a temporary session", async () => {
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const created = await fetch(`${base}/api/sessions`, { method: "POST" });
  assert.equal(created.status, 201);
  const session = await created.json();
  assert.match(session.code, /^[A-F0-9]{8}$/);
  const read = await fetch(`${base}/api/sessions/${session.code}`);
  assert.equal(read.status, 200);
  assert.equal((await read.json()).code, session.code);
});

test.after(() => server.close());
