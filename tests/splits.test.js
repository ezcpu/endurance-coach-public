const test = require("node:test");
const assert = require("node:assert/strict");
const { loadActivityFile } = require("../server");

test("an activity that is not cached yet is asked for from Garmin", async (t) => {
  const saved = { key: process.env.GARMIN_READ_ONLY_API_KEY, url: process.env.GARMIN_API_BASE_URL };
  process.env.GARMIN_READ_ONLY_API_KEY = "test-key";
  delete process.env.GARMIN_API_BASE_URL;
  const asked = [];
  t.mock.method(global, "fetch", async (url) => {
    asked.push(String(url));
    return String(url).includes("/token") ? new Response("bearer-token-for-test") : new Response("", { status: 404 });
  });
  t.after(() => {
    for (const [name, value] of [["GARMIN_READ_ONLY_API_KEY", saved.key], ["GARMIN_API_BASE_URL", saved.url]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  assert.equal(await loadActivityFile("99999999999"), null);
  assert.equal(asked.at(-1), "https://personal.connectapi.garmin.com/download-service/files/activity/99999999999");
});
