import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

// Run against the production build: the legacy map build step expands searches.
test("the hotel resolves without geocoding, preserving partial Google results when OSM fails", async t => {
  const prev = process.env.GOOGLE_PLACES_API_KEY;
  process.env.GOOGLE_PLACES_API_KEY = "test-only";
  t.after(() => {
    if (prev === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
    else process.env.GOOGLE_PLACES_API_KEY = prev;
  });
  const route = require("../.next/server/app/api/places/search/route.js").routeModule.userland;
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(String(url));
    if (!String(url).includes("places.googleapis.com")) return new Response("",{status:503});
    const row = (name,category,latitude) => ({displayName:{text:name},primaryTypeDisplayName:{text:category},location:{latitude,longitude:120.68518}});
    return Response.json({places:[row("測試食堂","餐廳",24.1495),row("測試公園","公園",24.1495),row("太遠的餐廳","餐廳",24.168)]});
  });
  const res = await route.POST(new Request("https://nubo.ainubo.com/api/places/search", {
    method:"POST",body:JSON.stringify({query:"美食餐廳",location:"飯店附近",limit:10,radiusMeters:1800})
  }));
  assert.equal(res.status,200);
  const body = await res.json();
  assert.deepEqual(body.results.map(x=>x.name),["測試食堂"]);
  assert.equal(body.resolvedLocation,"台中市北區一中商圈");
  assert(!urls.some(url=>url.includes("nominatim")));
  assert(urls.some(url=>url.includes("overpass")));
});
