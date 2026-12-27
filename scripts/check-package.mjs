// Validate the actual tarball, including files referenced by the DSH detail pages.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import pkg from "../package.json" with { type: "json" };
import { dirname, join } from "node:path/posix";
const tag = process.argv[2];
assert.equal(pkg.name, "dsh-ade");
assert.equal(
  pkg.repository.url,
  "git+https://github.com/omnieleven/dsh-ade.git",
);
if (tag !== undefined) {
  assert.match(tag, /^v\d+\.\d+\.\d+$/);
  assert.equal(tag, "v" + pkg.version, "Release tag must match package.json");
}
const [packed] = JSON.parse(
  execFileSync("npm", ["pack", "--json", "--ignore-scripts"]),
);
const files = new Set(packed.files.map((f) => f.path));
// Keep the release surface explicit. npm also includes the root metadata.
assert.deepEqual(
  files,
  new Set([...pkg.files, "LICENSE", "README.md", "package.json"]),
  "Unexpected or missing package files",
);
const read = (path) =>
  execFileSync("tar", ["-xOf", packed.filename, "package/" + path], {
    encoding: "utf8",
  });
for (const entry of [
  "LICENSE",
  "LICENSE-icons",
  "LICENSE-registry",
  "registry.json",
  "history-stdio.mjs",
  "search.js",
  "search-sources.js",
  "search-worker.js",
  pkg.main,
  pkg.icon,
  pkg.dsh.bundle.patch,
  ...Object.values(pkg.bin),
  pkg.exports["./client"],
])
  assert(files.has(join(".", entry)), "Missing " + entry);
for (const language of ["en", "zh"]) {
  const { meta } = JSON.parse(read("locale/" + language + ".json"));
  assert(meta.title && meta.description && files.has(meta.detail));
}
for (const file of files) {
  assert(
    !/(^|\/)(?:\.env.*|\.npmrc|providers\.json|history\.json|catalog\.json|.*\.(?:pem|key|log)|test|node_modules)(?:\/|$)/.test(
      file,
    ),
    file,
  );
  if (/\.(?:js|mjs|md|json|yml|svg)$/.test(file)) {
    assert(
      !/(?:\/(?:Users|home)\/[^/\s]+\/|[A-Z]:[\\/]+Users[\\/]+|\/private\/var\/folders\/[^/\s]+\/|file:\/\/\/)/i.test(
        read(file),
      ),
      "Machine-specific path in " + file,
    );
  }
  if (file.endsWith(".md")) {
    for (const [, link] of read(file).matchAll(/\]\(([^\s)]+)\)/g)) {
      if (!/^(?:https?:|#)/.test(link))
        assert(files.has(join(dirname(file), link.split("#")[0])), link);
    }
  }
}
console.log(packed.filename, files.size, "files", packed.integrity);
