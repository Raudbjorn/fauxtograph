import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractPlaceholders,
  fillTemplate,
  findLostBlanks,
  humanizeKey,
  isFodtDocument,
  readBlanks,
  updateBlanks,
  withSignatureRoom,
  withTitle,
} from "../src/services/documentXml.js";

const start = (key: string) => `<text:bookmark-start text:name="blank_${key}"/>`;
const end = (key: string) => `<text:bookmark-end text:name="blank_${key}"/>`;

describe("documentXml", () => {
  it("discovers placeholders in order without duplicates", () => {
    const tpl = "<text:p>{{PARTY_A}} and {{PARTY_B}} on {{DATE}} with {{PARTY_A}}</text:p>";
    assert.deepEqual(extractPlaceholders(tpl), ["PARTY_A", "PARTY_B", "DATE"]);
  });

  it("fills repeated placeholders with unique OpenDocument bookmark names and updates all occurrences", () => {
    const tpl = "<text:p>Between {{PARTY_A}} and {{PARTY_B}}. Signed by {{PARTY_A}}.</text:p>";
    const filled = fillTemplate(tpl, { PARTY_A: "Northwind LLC", PARTY_B: "Cascade Inc" });
    assert.equal(
      filled.replace(/<[^>]*>/g, ""),
      "Between Northwind LLC and Cascade Inc. Signed by Northwind LLC."
    );
    assert.ok(filled.includes('text:name="blank_PARTY_A"'));
    assert.ok(filled.includes('text:name="blank_PARTY_A__2"'));

    const updated = updateBlanks(filled, { PARTY_A: "Summit Corp" });
    assert.equal(
      updated.replace(/<[^>]*>/g, ""),
      "Between Summit Corp and Cascade Inc. Signed by Summit Corp."
    );
    assert.deepEqual(readBlanks(updated), { PARTY_A: "Summit Corp", PARTY_B: "Cascade Inc" });
  });

  it("escapes XML special characters and strips invalid XML 1.0 control characters", () => {
    const value = "<b>&{{OTHER}}$&";
    const filled = fillTemplate("<text:p>{{NAME}}</text:p>", { NAME: `${value}\u0007` });
    assert.equal(
      filled,
      `<text:p>${start("NAME")}&lt;b&gt;&amp;{{OTHER}}$&amp;${end("NAME")}</text:p>`
    );
    assert.equal(readBlanks(filled).NAME, value);
    assert.equal(readBlanks(updateBlanks(filled, { NAME: value })).NAME, value);
  });

  it("updates a blank while preserving formatting spans and surrounding edits", () => {
    const edited =
      '<text:p><text:span text:style-name="T4">Client (edited):</text:span>' +
      `${start("CLIENT")}<text:span text:style-name="T5">Acme</text:span>` +
      `<text:span text:style-name="T9"><text:s/>Corp</text:span>${end("CLIENT")} trailing text</text:p>`;
    const updated = updateBlanks(edited, { CLIENT: "Helios Labs" });
    assert.equal(updated.replace(/<[^>]*>/g, ""), "Client (edited):Helios Labs trailing text");
    assert.ok(updated.includes('<text:span text:style-name="T5">Helios Labs</text:span>'));
  });

  it("fills collapsed self-closing empty bookmarks using preceding span style and empties them again", () => {
    const empty =
      '<text:p text:style-name="P3"><text:span text:style-name="T4">Address:</text:span>' +
      '<text:span text:style-name="T5"> </text:span><text:bookmark text:name="blank_ADDRESS"/></text:p>';
    assert.deepEqual(readBlanks(empty), { ADDRESS: "" });
    const filled = updateBlanks(empty, { ADDRESS: "100 Harbor Way" });
    assert.ok(
      filled.includes(
        `${start("ADDRESS")}<text:span text:style-name="T5">100 Harbor Way</text:span>${end("ADDRESS")}`
      )
    );
    assert.deepEqual(readBlanks(updateBlanks(filled, { ADDRESS: "" })), { ADDRESS: "" });
  });

  it("tracks deleted bookmarks via findLostBlanks without mutating text", () => {
    const edited = "<text:p>No blanks here</text:p>";
    assert.equal(updateBlanks(edited, { CLIENT: "Acme" }), edited);
    assert.deepEqual(findLostBlanks(edited, ["CLIENT", "DATE"]), ["CLIENT", "DATE"]);
  });

  it("injects title and signature room safely and validates FODT header", () => {
    const doc =
      '<?xml version="1.0"?><office:document office:mimetype="application/vnd.oasis.opendocument.text">' +
      "<office:meta><dc:title>Old</dc:title></office:meta>" +
      "<office:automatic-styles></office:automatic-styles>" +
      "<office:body><office:text><text:p>Hello</text:p></office:text></office:body></office:document>";

    assert.equal(isFodtDocument(Buffer.from(doc)), true);
    assert.equal(isFodtDocument(Buffer.from("%PDF-1.7")), false);

    const titled = withTitle(doc, "My NDA & Terms");
    assert.ok(titled.includes("<dc:title>My NDA &amp; Terms</dc:title>"));
    assert.ok(!titled.includes("<dc:title>Old</dc:title>"));

    const withRoom = withSignatureRoom(titled);
    assert.ok(withRoom.includes('style:name="FauxtographSignatureRoom"'));
    assert.ok(withRoom.includes('<text:p text:style-name="FauxtographSignatureRoom"/></office:text>'));
    assert.equal(humanizeKey("PARTY_A_NAME"), "Party A Name");
  });
});
