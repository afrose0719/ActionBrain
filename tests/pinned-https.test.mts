import { test } from "node:test";
import assert from "node:assert/strict";
import { readCa } from "../src/lib/pinned-https.ts";

const PEM = "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIU\n-----END CERTIFICATE-----";

test("the server certificate can be given as PEM, PEM with \\n escapes, or base64 on one line", () => {
  assert.equal(readCa(PEM), PEM);
  assert.equal(readCa(PEM.replace(/\n/g, "\\n")), PEM);
  assert.equal(readCa(Buffer.from(PEM).toString("base64")), PEM);
});

test("anything that is not a certificate is refused (the request then fails instead of trusting everyone)", () => {
  assert.equal(readCa(undefined), null);
  assert.equal(readCa("   "), null);
  assert.equal(readCa("not a certificate"), null);
  assert.equal(readCa(Buffer.from("hello").toString("base64")), null);
});
