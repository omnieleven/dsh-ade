// Exercise a real profile upgrade using an old host and ADE archive. The
// current DSH is resolved from PATH. Use a matching package manager for both.
import { execFileSync, spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const [oldDsh, oldPkg, newPkg] = process.argv.slice(2);
assert(
  oldDsh && oldPkg && newPkg,
  "Expected an older DSH executable, its ADE archive and the new ADE archive.",
);
const home = mkdtempSync(join(tmpdir(), "ade-upgrade-"));
const catalog = join(home, "catalog.json"),
  config = join(home, "providers.json");
const env = {
  ...process.env,
  DSH_HOME: home,
  DSH_ADE_CONFIG_DIR: home,
  DSH_ADE_PROVIDERS: config,
  DSH_ADE_CATALOG: catalog,
  ADE_TEST_LINK_CWD: process.cwd(),
  CODEX_HOME: join(home, "fake-codex"),
};
mkdirSync(join(env.CODEX_HOME, "sessions"), { recursive: true });
writeFileSync(
  config,
  JSON.stringify({
    "ade-codex": {
      name: "Codex",
      command: resolve("test/fake.mjs"),
      env: { ADE_TEST_TITLES: "1" },
    },
  }),
);
writeFileSync(
  catalog,
  JSON.stringify({
    "ade-codex": {
      items: [
        { id: "alpha", name: "Alpha" },
        { id: "beta", name: "Beta" },
      ],
    },
  }),
);
const dsh = (bin, ...args) =>
  execFileSync(bin, args, { env, encoding: "utf8", stdio: "pipe" });
let browser, context;
async function web(bin, run) {
  const server = spawn(bin, ["web", "--no-open", "--port", "0"], { env });
  let page,
    log = "";
  const exited = once(server, "exit");
  try {
    const url = await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error("DSH startup timeout")), 25000);
      exited.then(() => {
        clearTimeout(timer);
        fail(Error("Web exited before ready"));
      });
      for (const stream of [server.stdout, server.stderr])
        stream.on("data", (b) => {
          log += b;
          const m = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/);
          if (m) {
            clearTimeout(timer);
            ok(m[0]);
          }
        });
    });
    page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(url);
    const pick = async (t) => {
      await page.getByText(t, { exact: true }).last().click();
      await page.waitForTimeout(240);
    };
    const send = async (t) => {
      await page.locator("[contenteditable=true],textarea").first().fill(t);
      await page.keyboard.press("Enter");
    };
    const row = (t) =>
      page.locator('[data-row-key^="session:"]').filter({ hasText: t });
    const flat = async () => {
      await page.getByRole("button", { name: "View options" }).first().click();
      await pick("In one list");
    };
    const onboard = page.getByText("Continue", { exact: true }).last();
    await page
      .locator("body")
      .getByText(/^(Continue|New Session)$/)
      .first()
      .waitFor();
    if (bin === oldDsh || (await onboard.isVisible())) {
      await pick("Continue");
      await onboard.waitFor({ state: "hidden" });
    }
    await run({ page, pick, send, row, flat });
    assert(
      !log.includes("slot entry crashed"),
      "A UI slot crashed during the upgrade",
    );
  } finally {
    await page?.close();
    server.kill();
    await exited;
  }
}
try {
  const oldVer = dsh(oldDsh, "--version").trim(),
    newVer = dsh("dsh", "--version").trim();
  console.log(oldVer, "to", newVer);
  dsh(oldDsh, "web", "--dump-config");
  const add = (bin, file) =>
    dsh(
      bin,
      "plugin",
      "--profile",
      "web",
      "add",
      file === "dsh-ade@latest" ? file : resolve(file),
    );
  add(oldDsh, oldPkg);
  browser = await chromium.launch({ channel: "chrome", headless: true });
  context = await browser.newContext();
  let nativeId, rowKey, linkKey;
  await web(oldDsh, async ({ page, pick, send, row, flat }) => {
    // A fresh profile can replace its draft as onboarding finishes.
    await page.locator("[contenteditable=true],textarea").first().waitFor();
    await pick("Standard mode");
    if (!(await page.locator('[data-ade-agent="ade-codex"]').count())) {
      await page.keyboard.press("Escape");
      await pick("Standard mode");
    }
    await pick("Codex");
    await page.getByRole("button", { name: /^Select model/ }).click();
    await pick("Beta");
    await page.getByRole("button", { name: /^Agent mode/ }).click();
    await pick("read-only");
    await send("beforeupgrade");
    const answer = page
      .getByText(/fixture-\d+ beta beforeupgrade low read-only/)
      .last();
    await answer.waitFor();
    nativeId = (await answer.innerText()).match(/fixture-\d+/)[0];
    await flat();
    rowKey = await row("beforeupgrade").getAttribute("data-row-key");
    assert(nativeId && rowKey);
    await pick("Plugins");
    await pick("DSH ADE");
    const discovery = page.getByRole("switch", {
      name: "Discover existing sessions",
      exact: true,
    });
    if (!(await discovery.count())) {
      const oldVersion = JSON.parse(
        readFileSync(
          join(home, "profiles/web/node_modules/dsh-ade/package.json"),
        ),
      ).version;
      assert.match(oldVersion, /^0\.17\./);
      console.log("PASS profile from before automatic discovery", oldVersion);
      return;
    }
    await discovery.click();
    await page.waitForTimeout(600);
    await pick("New Session");
    linkKey = await row("Original design notes").getAttribute("data-row-key", {
      timeout: 14000,
    });
    assert(nativeId && rowKey && linkKey && linkKey !== rowKey);
    console.log(
      "PASS old profile created with a bound task and an external link",
    );
  });
  const install = process.env.ADE_TEST_INSTALL_FIRST === "1" ? oldDsh : "dsh";
  add(install, newPkg);
  const version = JSON.parse(
    readFileSync(join(home, "profiles/web/node_modules/dsh-ade/package.json")),
  ).version;
  assert.equal(version, JSON.parse(readFileSync("package.json")).version);
  console.log(
    "PASS package replacement on",
    dsh(install, "--version").trim(),
    version,
  );
  await web("dsh", async ({ page, pick, send, row, flat }) => {
    if (!(await row("beforeupgrade").isVisible())) await flat();
    assert.equal(
      await row("beforeupgrade").getAttribute("data-row-key"),
      rowKey,
    );
    if (linkKey)
      assert.equal(
        await row("Original design notes").getAttribute("data-row-key"),
        linkKey,
      );
    await row("beforeupgrade").click();
    await page
      .getByText(nativeId + " beta beforeupgrade low read-only")
      .last()
      .waitFor();
    await send("afterupgrade");
    await page
      .getByText(nativeId + " beta afterupgrade low read-only")
      .last()
      .waitFor();
    console.log(
      "PASS original DSH id, ACP id, transcript, model and permission mode",
    );
    if (!linkKey) {
      await pick("Plugins");
      await pick("DSH ADE");
      for (const name of [
        "Discover existing sessions",
        "Search linked conversations",
      ])
        assert.equal(
          await page
            .getByRole("switch", { name, exact: true })
            .getAttribute("aria-checked"),
          "false",
        );
      console.log(
        "PASS upgrades keep discovery and local search off by default",
      );
      return;
    }
    writeFileSync(join(env.CODEX_HOME, "session_index.jsonl"), "hint\n");
    assert.equal(
      await row("Updated design notes").getAttribute("data-row-key", {
        timeout: 18000,
      }),
      linkKey,
    );
    assert.equal(await row("Original design notes").count(), 0);
    console.log(
      "PASS discovery setting, link identity and title refresh survived migration",
    );
  });
} finally {
  await browser?.close();
  rmSync(home, { recursive: true, force: true });
}
