// Install the shipping archive or npm package in a fresh DSH profile. No test driver or credentials.
import { execFileSync, spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { once } from "node:events";
const source =
  process.argv[2] === "dsh-ade@latest"
    ? process.argv[2]
    : resolve(process.argv[2]);
const root = mkdtempSync(join(tmpdir(), "ade-install-"));
const home = join(root, "profile");
const config = join(root, "ade");
const env = {
  ...process.env,
  DSH_HOME: home,
  DSH_ADE_CONFIG_DIR: config,
  DSH_ADE_PROVIDERS: join(config, "providers.json"),
  DSH_ADE_CATALOG: join(config, "catalog.json"),
};
const dsh = (...args) => execFileSync("dsh", args, { env, stdio: "pipe" });
const profile = join(home, "profiles/web");
const installed = join(profile, "node_modules/dsh-ade");
let browser, server;
try {
  mkdirSync(config);
  writeFileSync(env.DSH_ADE_PROVIDERS, "{}");
  dsh("web", "--dump-config");
  dsh("plugin", "--profile", "web", "add", source);
  assert(existsSync(installed));
  const manifest = JSON.parse(readFileSync(join(installed, "package.json")));
  assert.equal(
    manifest.version,
    JSON.parse(readFileSync("package.json")).version,
  );
  for (const lang of ["zh", "en"]) {
    const file = JSON.parse(
      readFileSync(join(installed, "locale", lang + ".json")),
    ).meta.detail;
    assert(existsSync(join(installed, file)));
  }
  server = spawn("dsh", ["web", "--port", "0", "--no-open"], { env });
  const url = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error("DSH startup timed out")), 20000);
    let log = "";
    for (const s of [server.stdout, server.stderr])
      s.on("data", (b) => {
        log += b;
        const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/);
        if (match) {
          clearTimeout(timer);
          ok(match[0]);
        }
      });
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(url);
  const click = (text) => page.getByText(text, { exact: true }).last().click();
  await click("Continue");
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await click("Plugins");
  await click("DSH ADE");
  await page.waitForTimeout(1100);
  // Newer plugin managers separate the detail document and configuration.
  const overview = page.getByRole("tab", { name: "Overview", exact: true });
  if (await overview.isVisible()) await overview.click();
  await page
    .getByText(/Start a new session and open the mode menu/)
    .first()
    .waitFor();
  for (const alt of [
    "Choose an agent in the new session menu",
    "Filter sessions by agent or DSH mode",
  ]) {
    const image = page.getByAltText(alt);
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((i) => i.decode());
    assert(await image.evaluate((i) => i.naturalWidth > 0));
  }
  console.log("PASS plugin detail and bundled screenshots");
  if (await overview.isVisible())
    await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await page.getByText("No agents found", { exact: true }).waitFor();
  console.log("PASS empty provider list");
  await browser.close();
  server.kill();
  await once(server, "exit");
  dsh("plugin", "--profile", "web", "remove", "dsh-ade");
  assert(!existsSync(installed));
  assert(
    !JSON.parse(readFileSync(join(profile, "package.json"))).dependencies?.[
      "dsh-ade"
    ],
  );
  assert(existsSync(env.DSH_ADE_PROVIDERS));
  dsh("web", "--dump-config");
  console.log("PASS clean installation and removal", manifest.version);
} finally {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
}
