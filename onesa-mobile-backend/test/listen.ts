import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";

// A rejected bind emits "error" and never calls the listen callback.
// Propagate it to the test runner and remove both listeners on settlement.
export async function listen(server: Server): Promise<string> {
  await once(server.listen(0, "127.0.0.1"), "listening", {
    signal: AbortSignal.timeout(10_000),
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return "http://127.0.0.1:" + address.port;
}
