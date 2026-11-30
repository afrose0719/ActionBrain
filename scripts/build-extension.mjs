// Builds the store packages for the browser extension (extension/):
//   dist/extension-store/ActionBrain-extension-<version>.zip          Chrome Web Store and Microsoft Edge Add-ons (same package)
//   dist/extension-store/ActionBrain-extension-<version>-firefox.zip  Firefox Add-ons (AMO)
// Usage: node scripts/build-extension.mjs
// No dependencies: a small ZIP writer below (stored paths always use "/", which the stores require).

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { deflateRawSync, crc32 } from "node:zlib";

export const FILES = [
  "manifest.json",
  "background.js",
  "popup.html",
  "popup.js",
  "popup.css",
  "api.js",
  "config.js",
  "reminders.js",
  "icons/icon16.png",
  "icons/icon48.png",
  "icons/icon128.png",
];

export const FIREFOX_ID = "actionbrain@action-brain-sigma.vercel.app";

/** Firefox differences: background "scripts" instead of a service worker, an add-on id, and the data it collects (required by AMO). */
export function firefoxManifest(chromeManifest) {
  const m = structuredClone(chromeManifest);
  m.background = { scripts: [chromeManifest.background.service_worker], type: "module" };
  m.browser_specific_settings = {
    gecko: {
      id: FIREFOX_ID,
      strict_min_version: "140.0",
      // AMO asks every new add-on to declare what it sends: the text the user selects, and their ActionBrain sign-in.
      data_collection_permissions: { required: ["websiteContent", "authenticationInfo"] },
    },
    // Desktop only: Firefox 140 is the first version that understands data_collection_permissions. No "gecko_android" key on purpose:
    // it marks the add-on as Android-compatible, and Firefox for Android has no right-click menu. (AMO then shows one harmless
    // warning about Android versions.)
  };
  return m;
}

/** A minimal ZIP file (deflate) from [name, bytes] pairs. */
export function zip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name.replace(/\\/g, "/"), "utf8");
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt32LE(0x00210000, 10); // fixed date (1 Jan 1980) so builds are reproducible
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    local.push(head, nameBuf, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(0x00210000, 12);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBuf, end]);
}

function build() {
  const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
  const files = FILES.map((f) => [f, readFileSync(`extension/${f}`)]);
  mkdirSync("dist/extension-store", { recursive: true });
  const chrome = `dist/extension-store/ActionBrain-extension-${manifest.version}.zip`;
  const firefox = `dist/extension-store/ActionBrain-extension-${manifest.version}-firefox.zip`;
  writeFileSync(chrome, zip(files));
  const ff = files.map(([n, d]) => (n === "manifest.json" ? [n, Buffer.from(JSON.stringify(firefoxManifest(manifest), null, 2))] : [n, d]));
  writeFileSync(firefox, zip(ff));
  console.log(`${chrome}\n${firefox}`);
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("build-extension.mjs")) build();
