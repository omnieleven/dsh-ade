import assert from "node:assert/strict";
import test from "node:test";
import semver from "semver";
import manifest from "../package.json" with { type: "json" };

test("DSH accepts 0.3 and 0.4 builds and stops before 0.5 previews", () => {
  const accepts = (version) =>
    semver.satisfies(version, manifest.engines.dsh, {
      includePrerelease: true,
    });
  for (const version of [
    "0.3.0-rc.1",
    "0.3.0-rc.2",
    "0.3.0-rc.3",
    "0.3.0-rc.4",
    "0.3.0-rc.5",
    "0.3.0",
    "0.3.1-rc.1",
    "0.3.1",
    "0.3.99",
    "0.4.0-alpha.1",
    "0.4.0-rc.1",
    "0.4.0",
    "0.4.1-rc.1",
    "0.4.99",
  ])
    assert.equal(accepts(version), true, version);
  for (const version of [
    "0.2.99",
    "0.3.0-rc.0",
    "0.5.0-alpha.1",
    "0.5.0",
    "1.0.0",
  ])
    assert.equal(accepts(version), false, version);
});
