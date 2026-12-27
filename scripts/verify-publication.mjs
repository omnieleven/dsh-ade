import { appendFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import pkg from "../package.json" with { type: "json" };
const { name, version } = pkg;

// Only a definitive 404 on the preflight permits an upload. After npm
// accepts it, poll read-only metadata within the ten-minute job budget.
export async function verifyPublication(
  integrity,
  { checkOnly = false, request = fetch, delay = wait } = {},
) {
  const deadline = Date.now() + 8 * 60_000;
  do {
    let res;
    try {
      res = await request(
        `https://registry.npmjs.org/${name}/${version}?check=${Date.now()}`,
        { signal: AbortSignal.timeout(10_000) },
      );
    } catch (error) {
      if (checkOnly || !["TimeoutError", "TypeError"].includes(error.name))
        throw error;
    }
    if (res?.ok) {
      if ((await res.json()).dist?.integrity !== integrity)
        throw Error("Published tarball differs from release");
      return true;
    }
    if (res) {
      const { status } = res;
      await res.body?.cancel();
      if (checkOnly && status === 404) return false;
      if (checkOnly || (status < 500 && status !== 404 && status !== 429))
        throw Error(`Registry returned ${status}`);
    }
    await delay(10_000);
  } while (Date.now() < deadline);
  throw Error(
    `Could not verify ${name}@${version} within 8 minutes. Check npm before retrying.`,
  );
}

if (import.meta.main) {
  const bytes = readFileSync(`./${name}-${version}.tgz`);
  const integrity =
    "sha512-" + createHash("sha512").update(bytes).digest("base64");
  const checkOnly = process.argv[2] === "--check";
  if ((await verifyPublication(integrity, { checkOnly })) && checkOnly) {
    appendFileSync(process.env.GITHUB_OUTPUT, "published=true\n");
  }
}
