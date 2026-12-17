import { appendFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import pkg from "../package.json" with { type: "json" };
const { name, version } = pkg;
const bytes = readFileSync(`./${name}-${version}.tgz`);
const integrity =
  "sha512-" + createHash("sha512").update(bytes).digest("base64");
const checkOnly = process.argv[2] === "--check";
for (let attempt = 0; attempt < 36; attempt++) {
  const res = await fetch(
    `https://registry.npmjs.org/${name}/${version}?check=${Date.now()}`,
  );
  if (res.ok) {
    if ((await res.json()).dist.integrity !== integrity)
      throw Error("Published tarball differs from release");
    if (checkOnly)
      appendFileSync(process.env.GITHUB_OUTPUT, "published=true\n");
    process.exit(0);
  }
  if (checkOnly && res.status === 404) process.exit(0);
  if (checkOnly) throw Error(`Registry returned ${res.status}`);
  await wait(5000);
}
throw Error("Version is not yet visible on npm");
