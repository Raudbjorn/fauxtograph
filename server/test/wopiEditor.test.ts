import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEditorToken, readEditorToken } from "../src/services/wopiEditor.js";

describe("WOPI editor tokens", () => {
  const secret = "test-editor-secret";

  it("creates and validates a signed token and rejects forged or expired tokens", () => {
    const now = 1_750_000_000_000;
    const session = {
      docId: "doc_abcdef12",
      editorId: "user-1",
      editorName: "Tester",
      origin: "http://localhost:4200",
      expiresAt: now + 60_000,
    };

    const token = createEditorToken(session, secret);
    assert.deepEqual(readEditorToken(token, secret, now + 1000), session);

    // Expired
    assert.equal(readEditorToken(token, secret, now + 120_000), null);

    // Wrong secret
    assert.equal(readEditorToken(token, "wrong-secret", now + 1000), null);

    // Tampered signature
    const tampered = `${token.slice(0, -3)}xyz`;
    assert.equal(readEditorToken(tampered, secret, now + 1000), null);

    // Empty / malformed
    assert.equal(readEditorToken("", secret, now), null);
    assert.equal(readEditorToken("not-a-token", secret, now), null);
  });
});
