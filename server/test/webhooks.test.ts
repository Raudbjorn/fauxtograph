import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isValidWebhook, signWebhook } from "../src/services/webhookService.js";

describe("Standard Webhooks HMAC-SHA256 signing & verification", () => {
  it("accepts the documented Taktikal / Standard Webhooks example", () => {
    const key = "my-webhook-signature-key";
    const body = Buffer.from('{"Id":"e7a1624b-d49c-4f30-80b5-0676ac858b77","EventType":2}');
    const now = 1793014494 * 1000;
    const headers = {
      "webhook-id": "e7a1624b-d49c-4f30-80b5-0676ac858b77",
      "webhook-timestamp": "1793014494",
      "webhook-signature": "v1,Y7dqAJ9/bXEjQVzAdgfGBjd1tBIURRz6EkkMT1DP/lY=",
    };

    assert.equal(isValidWebhook(headers, body, key, now), true);
    assert.equal(
      signWebhook(headers["webhook-id"], headers["webhook-timestamp"], body, key),
      headers["webhook-signature"]
    );
  });

  it("rejects wrong secret, altered payload, stale timestamp, and missing signature", () => {
    const key = "secret-key";
    const id = "msg_123";
    const ts = "1750000000";
    const now = Number(ts) * 1000;
    const body = Buffer.from('{"EventType":2}');
    const sig = signWebhook(id, ts, body, key);
    const headers = { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": sig };

    assert.equal(isValidWebhook(headers, body, key, now), true);
    assert.equal(isValidWebhook(headers, body, "other-key", now), false);
    assert.equal(isValidWebhook(headers, Buffer.from('{"EventType":5}'), key, now), false);
    assert.equal(isValidWebhook(headers, body, key, now + 6 * 60 * 1000), false);
    assert.equal(isValidWebhook({ ...headers, "webhook-signature": "" }, body, key, now), false);
  });
});
