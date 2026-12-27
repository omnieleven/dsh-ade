import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import {
  mkdirSync,
  copyFileSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import semver from "semver";

const version = execFileSync("dsh", ["--version"], { encoding: "utf8" }).trim();

const home = mkdtempSync(join(tmpdir(), "ade-test-"));
const codexHome = join(home, "local-codex");
mkdirSync(join(codexHome, "sessions"), { recursive: true });
const transcript = join(codexHome, "sessions", "title-check.jsonl");
function saveReply(text) {
  writeFileSync(
    transcript,
    [
      {
        type: "session_meta",
        payload: { id: "title-check", cwd: process.cwd() },
      },
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "A previous discussion" }],
        },
      },
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          phase: "final_answer",
          content: [{ type: "output_text", text }],
        },
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );
}
saveReply("规划里的霜梅7815版本");
const fake = resolve("test/fake.mjs");
const catalog = join(home, "models.json");
const claude = join(home, "claude.mjs");
copyFileSync(fake, claude);
const grok = join(home, "grok.mjs");
copyFileSync(fake, grok);
const grokStore = join(home, "local-grok");
const grokSession = join(grokStore, "linked-chat");
mkdirSync(grokSession, { recursive: true });
{
  // A checkpointed local agent store with no writer or WAL sidecars.
  const db = new DatabaseSync(join(grokSession, "session.sqlite"));
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE ItemTable(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE cursorDiskKV(key TEXT PRIMARY KEY,value BLOB)",
  );
  const root = Buffer.alloc(32, 1),
    answer = Buffer.alloc(32, 2);
  db.prepare("INSERT INTO ItemTable VALUES('agentHost:sessionManifest',?)").run(
    JSON.stringify({
      sessionId: "linked-chat",
      latestRootBlobIdHex: root.toString("hex"),
    }),
  );
  const put = db.prepare(
    "INSERT INTO cursorDiskKV VALUES('agentKv:blob:'||?,?)",
  );
  put.run(root.toString("hex"), Buffer.concat([Buffer.from([10, 32]), answer]));
  put.run(
    answer.toString("hex"),
    Buffer.from(
      JSON.stringify({
        role: "assistant",
        content: "Release candidate Rosemary625",
      }),
    ),
  );
  db.close();
}
const config = join(home, "providers.json");
writeFileSync(
  config,
  JSON.stringify({
    "ade-claude": { name: "Claude Code", command: claude },
    "ade-grok": {
      name: "Grok Build",
      command: grok,
      sessionDirectory: grokStore,
    },
    "ade-cursor": { name: "Cursor", command: fake },
    "ade-codex": {
      name: "Codex",
      command: fake,
      env: { CODEX_HOME: codexHome, ADE_TEST_TITLES: "1", ADE_TEST_ROOTS: "1" },
    },
  }),
);
writeFileSync(
  catalog,
  JSON.stringify({
    "ade-claude": { items: [{ id: "alpha", name: "Sonnet" }] },
    "ade-codex": {
      items: [
        { id: "alpha", name: "Alpha" },
        { id: "beta", name: "Beta" },
      ],
    },
  }),
);
const env = {
  ...process.env,
  DSH_HOME: home,
  DSH_ADE_HOME: home,
  DSH_ADE_CONFIG_DIR: home,
  DSH_ADE_PROVIDERS: config,
  DSH_ADE_CATALOG: catalog,
};
execFileSync("dsh", ["web", "--dump-config"], { env });
const archive = process.env.ADE_TEST_PACKAGE;
if (archive)
  execFileSync("dsh", ["plugin", "--profile", "web", "add", resolve(archive)], {
    env,
    stdio: "pipe",
  });
const driver = join(home, "profiles/web/node_modules/ade-fixture");
mkdirSync(driver, { recursive: true });
copyFileSync("test/orchestrator.js", join(driver, "index.js"));
writeFileSync(
  join(driver, "package.json"),
  JSON.stringify({ name: "ade-fixture", type: "module", main: "index.js" }),
);
writeFileSync(
  join(home, "profiles/web/cordis.patch.yml"),
  "- insert:\n    - id: ade-fixture\n      name: ade-fixture\n" +
    (process.env.ADE_TEST_LEGACY_SEARCH === "1"
      ? "- id: session-query-sqlite\n  config:\n    path: ':memory:'\n    openAt: first-search\n"
      : ""),
);
const project = join(home, "example-project");
mkdirSync(project);
const server = spawn(
  archive ? "dsh" : "sh",
  archive ? ["web", "--no-open", "--port", "0"] : ["scripts/web.sh"],
  {
    env: {
      ...env,
      ADE_TEST_PROJECT: project,
      ADE_TEST_LINK_CWD: process.cwd(),
      ADE_EXTERNAL_FILE: join(home, "external"),
      DSH_ADE_OPEN: "0",
      DSH_ADE_CODEX: fake,
      DSH_ADE_CLAUDE: claude,
      PORT: "0",
    },
  },
);
let browser, p;
let diagnostics = "";
try {
  const url = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error("DSH startup failed")), 15000);
    for (const stream of [server.stderr, server.stdout])
      stream.on("data", (data) => {
        diagnostics += String(data);
        const match = String(data).match(
          /http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/,
        );
        if (match) {
          clearTimeout(timer);
          ok(match[0]);
        } else console.log(String(data).slice(-300));
      });
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  p = await browser.newPage();
  p.on("pageerror", (e) => console.log("PAGE", e.message.slice(0, 240)));
  p.on("console", (m) => {
    if (m.text().includes("slot entry crashed")) diagnostics += m.text();
    if (m.type() === "error" || m.text().includes("dsh-ade"))
      console.log(m.text().slice(0, 250));
  });
  p.setDefaultTimeout(3500);
  await p.goto(url);
  const exact = (t) => p.getByText(t, { exact: true }).last();
  const choose = async (t) => {
    await exact(t).click();
    await p.waitForTimeout(250);
  };
  const send = async (t) => {
    await p.locator("[contenteditable=true],textarea").first().fill(t);
    await p.keyboard.press("Enter");
  };
  function readLogs() {
    const logs = execFileSync(
      "find",
      [join(home, "sessions"), "-name", "*.zstd"],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n");
    return execFileSync("zstd", ["-dc", ...logs], {
      encoding: "utf8",
      maxBuffer: 32000000,
    });
  }
  async function checkTitles() {
    const rows = p.locator('[data-row-key^="session:"]');
    const before = rows.filter({ hasText: "Original design notes" });
    const after = rows.filter({ hasText: "Updated design notes" });
    await before.waitFor({ timeout: 12000 });
    const key = await before.getAttribute("data-row-key");
    // A metadata-only rename outside sessions/ must wake discovery. Only
    // the title returned by ACP is authoritative.
    writeFileSync(
      join(codexHome, "session_index.jsonl"),
      "notification only\n",
    );
    await after.waitFor({ timeout: 18000 });
    assert.equal(await before.count(), 0);
    assert.equal(await after.getAttribute("data-row-key"), key);
    assert.equal(await after.count(), 1);
    await p.reload();
    await after.waitFor();
    assert.equal(await after.getAttribute("data-row-key"), key);
    console.log(
      "PASS external title changes update the original DSH row without opening it",
    );
    await p.getByRole("button", { name: "Search sessions" }).first().click();
    await search.fill("霜梅7815");
    const hit = results
      .getByRole("treeitem")
      .filter({ hasText: "Updated design notes" });
    await hit.filter({ hasText: "霜梅7815" }).waitFor({ timeout: 12000 });
    assert.equal(await hit.count(), 1);
    saveReply("Updated local body Fjord671 for ＡＰＩ clients");
    await search.fill("fjord671");
    await hit.filter({ hasText: "Fjord671" }).waitFor({ timeout: 8000 });
    await search.fill('api "body Fjord671"');
    await hit.filter({ hasText: "ＡＰＩ" }).waitFor({ timeout: 8000 });
    await search.fill("霜梅7815");
    await p.waitForTimeout(900);
    assert.equal(await hit.count(), 0);
    assert.doesNotMatch(readLogs(), /霜梅7815|Fjord671/);
    await search.press("Escape");
    console.log(
      "PASS linked full-text search, source refresh and no transcript copies",
    );
  }
  async function checkLinked() {
    await choose("Plugins");
    await choose("DSH ADE");
    await p
      .getByRole("switch", { name: "Discover existing sessions", exact: true })
      .click();
    await p.waitForTimeout(600);
    await p.getByText("New Session", { exact: true }).last().click();
    await p.getByRole("button", { name: "View options" }).first().click();
    await choose("In one list");
    const linked = p
      .locator('[data-row-key^="session:"]')
      .filter({ hasText: "Linked release notes" })
      .first();
    await linked.waitFor({ timeout: 12000 });
    await p.getByRole("button", { name: "Search sessions" }).first().click();
    await search.fill("rosemary625");
    await results
      .getByRole("treeitem")
      .filter({ hasText: "Linked release notes" })
      .filter({ hasText: "Rosemary625" })
      .waitFor({ timeout: 8000 });
    await search.press("Escape");
    assert.deepEqual(readdirSync(grokSession), ["session.sqlite"]);
    assert.doesNotMatch(readLogs(), /Rosemary625/);
    console.log(
      "PASS sidebar finds a closed Grok Build database on first read without sidecars",
    );
    await linked.click();
    await p.mouse.move(920, 124);
    const loading = p.locator('[data-chat-flow-kind="ade-history-status"]');
    await loading
      .filter({ hasText: "Loading history from the agent" })
      .waitFor();
    assert.equal(await p.locator("[data-turn-process]").count(), 0);
    await see("Run the tests");
    assert.equal(await loading.count(), 0);
    assert.equal(await p.locator("[data-turn-process]").count(), 0);
    if (process.env.ADE_REPLAY_PREVIEW)
      await p.screenshot({ path: process.env.ADE_REPLAY_PREVIEW });
    const prompts = p.locator('[data-chat-flow-kind="user"]');
    const replies = p.locator('[data-chat-flow-kind="assistant-step"]');
    await prompts.filter({ hasText: "Show the command." }).waitFor();
    await replies.locator("h2").filter({ hasText: "Release report" }).waitFor();
    assert.equal(await replies.locator("table td").count(), 2);
    assert.equal(
      await replies.locator("strong").first().textContent(),
      "Stable",
    );
    await replies
      .locator("pre")
      .filter({ hasText: "npm test" })
      .first()
      .waitFor();
    assert.equal(await prompts.count(), 40);
    assert.equal(
      await p
        .locator('[data-chat-flow-kind="ade-copy"] button[aria-label="Copy"]')
        .count(),
      40,
    );
    assert.equal(await p.locator("[data-ade-tool]").count(), 0);
    await choose("Think");
    await p
      .locator('[data-ade-tool="completed"]')
      .filter({ hasText: "Inspect scripts" })
      .waitFor();
    await see("Check the package scripts.");
    assert.equal(await p.locator("[data-ade-tool]").count(), 1);
    assert.doesNotMatch(await p.locator("body").innerText(), /private output/);
    await choose("Think");
    await p.getByText("New Session", { exact: true }).last().click();
    await p.getByText("Standard mode", { exact: true }).last().waitFor();
    await linked.click();
    await p.mouse.move(920, 124);
    await see("Run the tests");
    assert.equal(await prompts.count(), 40);
    assert.equal(await loading.count(), 0);
    await send("linked-followup");
    await see("linked-chat alpha linked-followup");
    await p.reload();
    await see("Release report");
    await see("linked-chat alpha linked-followup");
    assert.equal(await prompts.count(), 41);
    assert.equal(await p.locator("[data-turn-process]").count(), 1);
    await p
      .locator('[data-chat-flow-kind="ade-earlier"]')
      .getByRole("button", { name: "Load earlier" })
      .click();
    await prompts.filter({ hasText: "Earlier question 0" }).waitFor();
    assert.equal(await prompts.count(), 45);
    assert.equal(
      await prompts.nth(42).textContent(),
      "Which release is ready?",
    );
    assert.equal(await prompts.nth(43).textContent(), "Show the command.");
    assert.match(await prompts.nth(44).textContent(), /^linked-followup/);
    assert.equal(await replies.locator("h2").count(), 1);
    assert.doesNotMatch(
      readLogs(),
      /Earlier question|Release report|Inspect scripts|Check the package scripts|private output/,
    );
    assert.doesNotMatch(diagnostics, /slot entry crashed/);
    console.log("PASS discovered history rendered by native Chat nodes");
  }
  const see = async (t) => {
    await p.getByText(t).last().waitFor();
    await p.waitForTimeout(350);
  };
  await choose("Continue");
  const picker = async () => {
    await p.getByRole("button", { name: /^Select model/ }).click();
    await p.waitForTimeout(250);
  };
  const contextRows = async () =>
    p
      .locator(
        '[data-chat-flow-kind="context"],[data-chat-flow-kind="system-prompt"]',
      )
      .evaluateAll((rows) => rows.map((n) => n.textContent.slice(0, 100)));
  const agent = async (name) => {
    await choose("Standard mode");
    await p.locator('[data-ade-agent="ade-codex"] svg').first().waitFor();
    assert.equal(await p.locator('[data-ade-agent="ade-cursor"]').count(), 0);
    assert.equal(await p.locator('[data-ade-agent="ade-grok"]').count(), 1);
    if (process.env.ADE_PICKER_PREVIEW)
      await p.screenshot({
        path: process.env.ADE_PICKER_PREVIEW,
        clip: { x: 585, y: 0, width: 344, height: 655 },
      });
    await choose(name);
    await p.waitForTimeout(500);
  };
  await picker();
  await p.getByRole("searchbox").last().fill("Cursor");
  await exact("Cursor").waitFor();
  await exact("SDK fixture").waitFor();
  await p.getByRole("searchbox").last().fill("Grok Build");
  await exact("SDK fixture").waitFor({ state: "hidden" });
  console.log("PASS native models retain the provider's own name");
  await p.getByRole("searchbox").last().fill("driver");
  await choose("Local test driver");
  await see("Workspace Write");
  assert.equal(await p.getByRole("button", { name: /^Team ·/ }).count(), 0);
  await send("orchestration");
  await choose("Allow once");
  await see("TOOL RESULT");
  assert.match(diagnostics, /AUXILIARY_BLOCKED/);
  console.log("PASS auxiliary calls cannot execute a live user step");
  assert((await p.locator("body").innerText()).includes("accepted"));
  assert.match(
    (await contextRows()).join(" "),
    /Context injectionruntime-context/,
  );
  console.log("PASS native delegation tool");
  await p
    .locator('button[title="New session"],button[aria-label="New session"]')
    .first()
    .click();
  await p.waitForTimeout(500);
  await choose("Workspace Write");
  await choose("Full access");
  await p.getByRole("checkbox").last().click();
  await choose("Enable Full access");
  await see("Full access");
  await agent("Codex");
  await choose("Codex");
  await choose("Standard mode");
  await see("Local test driver");
  await see("Full access");
  await agent("Codex");
  await picker();
  assert.equal(await exact("Sonnet").count(), 0);
  await choose("Alpha");
  await p.waitForTimeout(650);
  await p.getByRole("button", { name: /^Effort/ }).click();
  await see("Medium");
  assert.equal(await exact("High").count(), 0);
  await choose("Medium");
  await p.waitForTimeout(300);
  await picker();
  await choose("Beta");
  await p.waitForTimeout(650);
  await p.getByRole("button", { name: /^Effort/ }).click();
  assert.equal(await exact("Medium").count(), 0);
  await choose("High");
  await p.getByRole("button", { name: /^Agent mode/ }).click();
  await choose("read-only");
  await see("read-only");
  await send("modelcheck");
  await see("beta modelcheck high read-only");
  if (semver.gte(version, "0.4.0-alpha.1")) {
    assert.match(diagnostics, /MULTI_DIRECTORY_OK/);
    console.log(
      "PASS delegated session inherits workspace and ACP directories",
    );
  }
  const id = (await p.locator("body").innerText()).match(/fixture-\d+/)[0];
  await p.reload();
  await see("beta modelcheck high read-only");
  const meter = p.getByRole("button", { name: /25% of context used/i });
  await meter.waitFor();
  await meter.click();
  await see("1,234 / 5,000 tokens");
  if (process.env.ADE_CONTEXT_PREVIEW)
    await p.screenshot({
      path: process.env.ADE_CONTEXT_PREVIEW,
      clip: { x: 360, y: 409, width: 810, height: 311 },
    });
  await p.keyboard.press("Escape");
  console.log("PASS external context meter after reload");
  const processButton = p.getByRole("button", { name: /^Completed in/ }).last();
  assert.equal(await processButton.getAttribute("aria-expanded"), "false");
  assert(!(await p.locator("body").innerText()).includes("Read fixture"));
  await processButton.click();
  assert.equal(await processButton.getAttribute("aria-expanded"), "true");
  await choose("Analysis completed");
  await choose("Think");
  await p
    .locator('[data-ade-tool="completed"]')
    .filter({ hasText: "Read fixture" })
    .first()
    .waitFor();
  assert.equal(await p.locator("[data-ade-tool]").count(), 1);
  console.log("PASS tool calls merge in the native process area after reload");
  assert.equal((await contextRows()).join(""), "");
  assert.doesNotMatch(
    await p.locator("body").innerText(),
    /Context injection|System prompt|runtime-context|ptc-mode/i,
  );
  await processButton.click();
  const rows = p.locator('[data-row-key^="session:"]');
  const checkBadges = async () => {
    assert.equal(await rows.locator("[data-ade-agent]").count(), 0);
  };
  await checkBadges();
  const views = async (label) => {
    await p.getByRole("button", { name: "View options" }).first().click();
    await choose(label);
    await checkBadges();
  };
  await views("Workspace Tree");
  await views("In one list");
  await rows.filter({ hasText: "orchestration" }).first().hover();
  await exact("Standard mode").waitFor();
  await p.mouse.move(480, 120);
  const filter = async (label) => {
    await p.getByRole("button", { name: "View options" }).first().click();
    const menu = p.getByRole("menu").filter({ hasText: "Group by" });
    await menu.getByText("Agent / mode", { exact: true }).waitFor();
    await menu.getByText("All modes", { exact: true }).waitFor();
    assert.equal(
      await menu.getByText("Claude Code", { exact: true }).count(),
      0,
    );
    const item = menu.getByText(label, { exact: true });
    await item.waitFor();
    if (process.env.ADE_FILTER_PREVIEW && label === "All modes") {
      await p.waitForTimeout(350);
      await menu.screenshot({ path: process.env.ADE_FILTER_PREVIEW });
    }
    await item.click();
    await p.waitForTimeout(450);
  };
  await filter("Codex");
  assert.match((await rows.allTextContents()).join(), /modelcheck/);
  assert.doesNotMatch((await rows.allTextContents()).join(), /orchestration/);
  for (const view of ["Workspace Tree", "WorkSpace", "In one list"]) {
    await views(view);
    await p.waitForTimeout(300);
    assert.doesNotMatch((await rows.allTextContents()).join(), /orchestration/);
    await rows.filter({ hasText: "modelcheck" }).first().waitFor();
  }
  await p.getByRole("button", { name: "Search sessions" }).first().click();
  const search = p.locator("input[type=text]:visible").first();
  const results = p.getByRole("tree").first();
  await search.fill("Codex");
  await results
    .getByText(/modelcheck/)
    .first()
    .waitFor();
  if (semver.gte(version, "0.4.0-alpha.2")) {
    // Both the mock DSH model and Codex replied with this token. No title
    // or user message contains it. Only the Codex result should be visible.
    await search.fill("Quartz482");
    const hit = results.getByRole("treeitem").filter({ hasText: "Quartz482" });
    await hit.filter({ hasText: "modelcheck" }).waitFor({ timeout: 10000 });
    assert.equal(await hit.count(), 1);
    assert.doesNotMatch(await results.innerText(), /orchestration/);
    console.log("PASS native full-text response hits respect the agent filter");
  }
  await search.fill("orchestration");
  await p.waitForTimeout(750);
  assert.doesNotMatch(await results.innerText(), /orchestration/);
  await search.press("Escape");
  console.log("PASS search by agent respects the mode filter");
  await filter("All modes");
  await rows.filter({ hasText: "orchestration" }).first().waitFor();
  await filter("Standard mode");
  assert.doesNotMatch((await rows.allTextContents()).join(), /modelcheck/);
  await p.getByRole("button", { name: "Clear filter" }).click();
  await rows.filter({ hasText: "modelcheck" }).first().waitFor();
  console.log("PASS agent filter and native hover");
  console.log("PASS sidebar in workspace, tree and flat views");
  console.log("PASS persisted answer and native process disclosure");
  assert.equal(
    await p.getByRole("button", { name: /^Select agent/ }).count(),
    0,
  );
  console.log("PASS fixed agent mode");
  await send("ask");
  await see("Allow once");
  assert.equal(
    await p
      .locator(
        '[aria-selected=true][data-row-key^="session:"] [data-ade-agent]',
      )
      .count(),
    0,
  );
  await choose("Allow once");
  await see("decision yes");
  assert.match(diagnostics, /APPROVAL_CHAIN Codex .*never,ask/);
  console.log(
    "PASS external Full access session forwards one-time requests after reload",
  );
  await send("deny");
  await choose("Reject");
  await p.waitForTimeout(750);
  assert(!(await p.locator("body").innerText()).includes("This turn failed"));
  console.log(
    "PASS scoped reasoning menu, missing approval title, rejected tool cancellation",
  );
  await p
    .locator('input[type="file"][multiple]')
    .last()
    .setInputFiles([
      {
        name: "fixture.png",
        mimeType: "image/png",
        buffer: await p.screenshot({
          clip: { x: 0, y: 0, width: 64, height: 64 },
        }),
      },
      {
        name: "fixture.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("safe fixture"),
      },
    ]);
  await p.waitForTimeout(600);
  await send("mixed input");
  await see("IMAGE AND FILE RECEIVED");
  console.log("PASS mixed image, local file and text");
  await send("followup");
  await see(id + " beta followup");
  await send("wait");
  await p
    .locator(
      'button[title="Stop generating"],button[aria-label="Stop generating"]',
    )
    .first()
    .click();
  await p.waitForTimeout(600);
  await send("restored");
  await see(id + " beta restored");
  await see(id + " beta remote-continue");
  await see("remote-new");
  const remoteRow = p
    .locator('[data-row-key^="session:"]')
    .filter({ hasText: "remote-new" })
    .first();
  await remoteRow.hover();
  await p.getByText("Grok Build", { exact: true }).last().waitFor();
  await p
    .getByText(/example-project$/)
    .first()
    .waitFor({ timeout: 3000 });
  if (process.env.ADE_HOVER_PREVIEW)
    await p.screenshot({
      path: process.env.ADE_HOVER_PREVIEW,
      clip: { x: 0, y: 226, width: 640, height: 360 },
    });
  console.log("PASS project directory on flat row hover");
  await remoteRow.click();
  await see("alpha remote-new low default");
  await see("decision no");
  assert.match(diagnostics, /BRIDGE_APPROVAL_REJECTED/);
  assert.match(
    diagnostics,
    /BRIDGE_REPLY fixture-\d+ alpha remote-new low default/,
  );
  assert.match(diagnostics, /BRIDGE_REPLY decision no/);
  await see("alpha im-fixture low default");
  assert.match(
    diagnostics,
    /IM_FINAL fixture-\d+ alpha im-fixture low default/,
  );
  if (semver.gte(version, "0.4.0-alpha.1"))
    assert.match(diagnostics, /IM_OUTPUT_AUTHORIZED/);
  console.log("PASS DSH IM relay and opt-in output");
  await checkBadges();
  await p.mouse.move(490, 120);
  console.log(
    "PASS remote continuation, preset creation, final text and approval refusal",
  );
  console.log(
    "PASS native picker, prompt, approval, followup, cancel and reload",
  );
  await p
    .locator('button[title="New session"],button[aria-label="New session"]')
    .first()
    .click();
  await p.waitForTimeout(500);
  await picker();
  assert.equal(await exact("Beta").count(), 0);
  await p.keyboard.press("Escape");
  await agent("Claude Code");
  await picker();
  await see("Sonnet");
  assert.equal(await exact("Beta").count(), 0);
  await choose("Sonnet");
  await p.getByRole("button", { name: "Resume session · Resume" }).click();
  await choose("Replay");
  await see("Hi there");
  await p.waitForTimeout(900);
  writeFileSync(join(home, "external"), "yes");
  await p.reload();
  await see("External answer");
  writeFileSync(join(home, "external.more"), "yes");
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await see("Focused answer");
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await p.waitForTimeout(850);
  assert.equal(
    await p.getByText("External answer", { exact: true }).count(),
    1,
  );
  assert.equal(await p.getByText("Focused answer", { exact: true }).count(), 1);
  assert.doesNotMatch(
    await p.locator("body").innerText(),
    /ade-refresh|Already up to date/,
  );
  const saved = readLogs();
  assert(saved.includes("plugin:dsh-ade/position"));
  assert.doesNotMatch(saved, /External answer|Focused answer|Hi there/);
  const sourceId = saved
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find((e) => e.type === "plugin:dsh-ade/bound" && e.data.id === "live")
    .data.owner;
  console.log("PASS reference-only history on reopen and focus");
  await send("continue");
  await see("live alpha continue");
  assert((await p.locator("body").innerText()).includes("modelcheck"));
  console.log("PASS history, load, incremental sync, mixed native sessions");
  await p
    .getByRole("button", { name: "Branch into a new conversation" })
    .last()
    .click({ force: true });
  await p.waitForTimeout(900);
  await send("branchcheck");
  await see("branchcheck");
  await p.waitForTimeout(900);
  const body = await p.locator("body").innerText();
  assert(
    body.includes("Prior conversation from a DSH fork") &&
      body.includes("live alpha continue") &&
      body.includes("Focused answer") &&
      body.includes("Current user request"),
  );
  console.log("PASS DSH same-agent fork handoff");
  await choose("Plugins");
  await choose("DSH ADE");
  assert.equal(await exact("History limit (characters)").count(), 0);
  const toggle = p.getByRole("switch", { name: "Codex", exact: true });
  await see("4 of 4 enabled");
  const searchLinked = p.getByRole("switch", {
    name: "Search linked conversations",
    exact: true,
  });
  assert.equal(await searchLinked.getAttribute("aria-checked"), "false");
  const settings = p
    .locator("[data-plugin-config]")
    .filter({ hasText: "Available agents" })
    .last();
  if (process.env.ADE_SETTINGS_PREVIEW) {
    const viewport = p.viewportSize();
    await p.setViewportSize({ width: 1540, height: 1160 });
    await settings.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    await settings.screenshot({ path: process.env.ADE_SETTINGS_PREVIEW });
    await p.setViewportSize(viewport);
  }
  await searchLinked.click();
  await searchLinked
    .and(p.locator('[aria-checked="true"]'))
    .waitFor({ timeout: 8000 });
  await p
    .getByRole("button", { name: "History access · Explicit mentions" })
    .click();
  await choose("All sessions");
  await p
    .getByRole("button", { name: "History access · All sessions" })
    .waitFor();
  await toggle.click();
  await p.waitForTimeout(550);
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await see("3 of 4 enabled");
  console.log("PASS provider count and settings");
  await p.getByText("New Session", { exact: true }).last().click();
  await p.waitForTimeout(650);
  await choose("Standard mode");
  await see("Run this session with Claude Code.");
  assert.equal(await exact("Run this session with Codex.").count(), 0);
  console.log("PASS live provider switch");
  await choose("Grok Build");
  const mode = p.getByRole("button", {
    name: "Agent mode · Agent",
    exact: true,
  });
  await mode.waitFor();
  assert.equal(
    await p.getByRole("button", { name: /^Permissions/ }).count(),
    0,
  );
  await mode.click();
  await see("Ask");
  await choose("Plan");
  await send("workflow");
  await see("alpha workflow low plan");
  assert.equal((await contextRows()).join(""), "");
  await send("ask");
  await choose("Allow once");
  await see("decision yes");
  await send("deny");
  await choose("Reject");
  await p.waitForTimeout(750);
  assert(!(await p.locator("body").innerText()).includes("This turn failed"));
  if (process.env.ADE_SIDEBAR_PREVIEW)
    await p.screenshot({
      path: process.env.ADE_SIDEBAR_PREVIEW,
      clip: { x: 0, y: 228, width: 280, height: 337 },
    });
  assert.doesNotMatch(diagnostics, /slot entry crashed/);
  console.log("PASS workflow modes independent of permission requests");
  const uri =
    "dsh-session:" +
    Buffer.from(JSON.stringify(sourceId)).toString("base64url");
  await send("Inspect @[Replay](" + uri + ")");
  await see("EXPLICIT REFERENCE RECEIVED");
  console.log("PASS explicit session reference from another ACP agent");
  const editor = p.locator("[contenteditable=true],textarea").first();
  await editor.pressSequentially("Inspect @@Replay");
  await p.getByText("Replay", { exact: true }).last().waitFor();
  await p.keyboard.press("Escape");
  await editor.fill("");
  console.log("PASS local session mention picker");
  // Codex was disabled above. Its historical sessions must remain accessible.
  await p.getByRole("button", { name: "View options" }).first().click();
  const menu = p.getByRole("menu").filter({ hasText: "Group by" });
  await menu.getByText("Grok Build", { exact: true }).waitFor();
  assert.doesNotMatch(await menu.innerText(), /codex|cursor/i);
  await menu.getByText("Grok Build", { exact: true }).click();
  await rows.filter({ hasText: "remote-new" }).first().waitFor();
  const legacy = rows.filter({ hasText: "cursor-history" }).first();
  await p.getByRole("button", { name: "Search sessions" }).first().click();
  for (const term of ["Cursor", "Grok Build"]) {
    await search.fill(term);
    await results
      .getByText(/cursor-history/)
      .first()
      .waitFor();
  }
  await search.press("Escape");
  await legacy.hover();
  await exact("Cursor").waitFor();
  await legacy.click();
  await see("alpha cursor-history low workspace-write");
  await send("still-cursor");
  await see("alpha still-cursor low workspace-write");
  console.log("PASS Grok Build filter groups Cursor history without rebinding");
  await p.getByRole("button", { name: "View options" }).first().click();
  await menu.getByText("All modes", { exact: true }).click();
  await rows.filter({ hasText: "modelcheck" }).first().waitFor();
  console.log(
    "PASS disabled presets stay out of filters without hiding history",
  );
  await checkLinked();
  await choose("Plugins");
  await choose("DSH ADE");
  await p.getByRole("switch", { name: "Grok Build", exact: true }).click();
  await see("2 of 4 enabled");
  await p.getByText("New Session", { exact: true }).last().click();
  await choose("Standard mode");
  await exact("Cursor").waitFor();
  assert.equal(await p.locator('[data-ade-agent="ade-grok"]').count(), 0);
  console.log("PASS disabling Grok Build restores standalone Cursor");
  await p.keyboard.press("Escape");
  await choose("Plugins");
  await choose("DSH ADE");
  await p.getByRole("switch", { name: "Codex", exact: true }).click();
  await see("3 of 4 enabled");
  await p.getByText("New Session", { exact: true }).last().click();
  await checkTitles();
  await choose("Standard mode");
  await choose("Codex");
  await send("recallkeyword");
  await see("LINKED SEARCH READY");
  if (semver.gte(version, "0.4.0-alpha.2"))
    assert.match(diagnostics, /NATIVE_SEARCH_LINK_OK/);
  console.log(
    "PASS linked search via the agent bridge and available native workspace service",
  );
  await choose("Plugins");
  await choose("DSH ADE");
  await searchLinked.click();
  await searchLinked
    .and(p.locator('[aria-checked="false"]'))
    .waitFor({ timeout: 8000 });
  await p.getByText("New Session", { exact: true }).last().click();
  await p.getByRole("button", { name: "Search sessions" }).first().click();
  await search.fill("fjord671");
  await p.waitForTimeout(1000);
  assert.equal(await results.getByText(/Updated design notes/).count(), 0);
  await search.fill("Updated design");
  await results
    .getByRole("treeitem")
    .filter({ hasText: "Updated design notes" })
    .first()
    .waitFor();
  console.log("PASS disabling text search leaves title search available");
} catch (e) {
  if (p) console.log((await p.locator("body").innerText()).slice(-600));
  throw e;
} finally {
  await browser?.close();
  server.kill();
  await Promise.race([
    new Promise((ok) => server.once("exit", ok)),
    new Promise((ok) => setTimeout(ok, 1500)),
  ]);
  rmSync(home, { recursive: true, force: true });
}
