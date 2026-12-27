import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyPublication } from "../scripts/verify-publication.mjs";

const digest = "sha512-fixture";
const found = () => Response.json({ dist: { integrity: digest } });
const missing = () => new Response(null, { status: 404 });

test("publication preflight permits only a confirmed missing version", async () => {
  const check = (request) =>
    verifyPublication(digest, { checkOnly: true, request, delay: assert.fail });
  assert.equal(await check(missing), false);
  assert.equal(await check(found), true);
  await assert.rejects(
    check(() => new Response(null, { status: 503 })),
    /503/,
  );
  await assert.rejects(
    check(() => Promise.reject(new TypeError("offline"))),
    /offline/,
  );
});

test("npm can take several minutes to expose an accepted version", async (t) => {
  let elapsed = 0;
  t.mock.method(Date, "now", () => elapsed);
  const options = {
    request() {
      if (!elapsed) throw new TypeError("offline");
      if (elapsed < 30_000) return new Response(null, { status: 429 });
      return elapsed >= 250_000 ? found() : missing();
    },
    delay(ms) {
      elapsed += ms;
    },
  };
  assert.equal(await verifyPublication(digest, options), true);
  const start = elapsed;
  await assert.rejects(
    verifyPublication(digest, { ...options, request: missing }),
    /Check npm before retrying/,
  );
  assert.equal(elapsed - start, 8 * 60_000);
});

test("an unexpected archive or denied registry access fails immediately", async () => {
  for (const checkOnly of [true, false]) {
    const options = { checkOnly, delay: assert.fail };
    await assert.rejects(
      verifyPublication("sha512-other", { ...options, request: found }),
      /differs/,
    );
    await assert.rejects(
      verifyPublication(digest, {
        ...options,
        request: () => new Response(null, { status: 403 }),
      }),
      /403/,
    );
  }
});
