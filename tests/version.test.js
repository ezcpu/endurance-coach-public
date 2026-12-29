const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("every version number matches package.json", () => {
  const root = path.join(__dirname, "..");
  const { version } = require("../package.json");
  for (const file of ["public/index.html", "public/manifest.json", "public/sw.js"]) {
    const found = [...fs.readFileSync(path.join(root, file), "utf8").matchAll(/(?:\?v=|shell-v|>v)(\d+\.\d+\.\d+)/g)];
    assert.ok(found.length > 0, file);
    for (const m of found) assert.equal(m[1], version, file);
  }
});

test("the service worker pre-caches every script and stylesheet the page loads", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "public", f), "utf8");
  const sw = read("sw.js");
  const assets = [...read("index.html").matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css)\?v=[^"]+)"/g)].map((m) => m[1]);
  assert.ok(assets.length >= 5);
  for (const url of assets) assert.ok(sw.includes(`"${url}"`), url);
});
