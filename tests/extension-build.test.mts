import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { FILES, FIREFOX_ID, firefoxManifest, zip } from "../scripts/build-extension.mjs";

/** Reads our own ZIP back: names and contents. */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString("utf8");
    const data = buf.subarray(i + 30 + nameLen, i + 30 + nameLen + size);
    out.set(name, inflateRawSync(data));
    i += 30 + nameLen + size;
  }
  return out;
}

test("the store ZIP has every file the manifest needs, with '/' paths, and reads back byte for byte", () => {
  const entries = FILES.map((f) => [f, readFileSync(`extension/${f}`)] as [string, Buffer]);
  const files = unzip(zip(entries));
  assert.deepEqual([...files.keys()], FILES);
  for (const [n, d] of entries) assert.ok(files.get(n)!.equals(d), n);
  assert.ok([...files.keys()].every((n) => !n.includes("\\")));
  const m = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
  for (const icon of Object.values(m.icons as Record<string, string>)) assert.ok(FILES.includes(icon), icon);
  for (const f of FILES) assert.ok(existsSync(`extension/${f}`), f);
});

test("Firefox manifest: background scripts instead of a service worker, an add-on id, declared data; same permissions", () => {
  const chrome = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
  const ff = firefoxManifest(chrome);
  assert.deepEqual(ff.background, { scripts: ["background.js"], type: "module" });
  assert.equal(ff.browser_specific_settings.gecko.id, FIREFOX_ID);
  assert.deepEqual(ff.browser_specific_settings.gecko.data_collection_permissions.required, ["websiteContent", "authenticationInfo"]);
  assert.deepEqual(ff.permissions, chrome.permissions);
  assert.deepEqual(ff.host_permissions, chrome.host_permissions);
  assert.equal(chrome.background.service_worker, "background.js", "the Chrome manifest itself is not changed");
});

test("the extension opens the live site, never localhost", () => {
  assert.match(readFileSync("extension/config.js", "utf8"), /APP_URL = "https:\/\/action-brain-sigma\.vercel\.app"/);
});
