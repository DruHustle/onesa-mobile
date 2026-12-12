import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { listen } from "./listen.ts";

test("a denied loopback bind fails promptly with the original error", { timeout: 2000 }, async t => {
  const server = createServer();
  const denied = Object.assign(new Error("test bind denied"), { code: "EACCES" });
  const initial = ["error", "listening"].map(event => server.listenerCount(event));
  t.mock.method(server, "listen", () => {
    queueMicrotask(() => server.emit("error", denied));
    return server;
  });
  await assert.rejects(listen(server), (error: unknown) => error === denied);
  assert.deepEqual(["error", "listening"].map(event => server.listenerCount(event)), initial);
});
