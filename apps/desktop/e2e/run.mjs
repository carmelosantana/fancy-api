/**
 * Drives the real desktop app, window included, with a home folder of its own:
 *   node e2e/run.mjs [folder for pictures]
 * It needs the build that `scripts/bundle.mjs --e2e` makes. Without a screen, on Linux:
 *   xvfb-run -a dbus-run-session --config-file=e2e/bus.conf node e2e/run.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const mac = process.platform === "darwin";
const debug = resolve(dirname(fileURLToPath(import.meta.url)), "../src-tauri/target/debug");
const program = join(debug, mac ? "bundle/macos/Fancy.app/Contents/MacOS/fancy" : "fancy");
const work = mkdtempSync(join(tmpdir(), "fancy-e2e-"));
const home = join(work, "a home folder with a long name, because a socket's path must stay below 104 characters");
const data = join(home, mac ? "Library/Application Support/com.carmelosantana.fancy" : ".local/share/com.carmelosantana.fancy");
const pictures = process.argv[2];
if (pictures) mkdirSync(pictures, { recursive: true });
mkdirSync(join(home, "Downloads"), { recursive: true });

const env = { ...process.env, HOME: home, DATABASE_URL: "libsql://must-not-be-used.example" };
for (const name of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[name];

/** Starts the app and waits for its window. */
async function open() {
  const child = spawn(program, { env, stdio: ["pipe", "pipe", "pipe"] });
  const app = { child, log: "", ended: new Promise((done) => child.on("exit", (code) => done(code))) };
  child.stderr.on("data", (part) => (app.log += part));
  const waiting = new Map();
  let count = 0;
  const answerTo = (id) => new Promise((done) => waiting.set(id, done));
  const ready = answerTo("ready");
  createInterface(child.stdout).on("line", (line) => {
    const { id, answer } = JSON.parse(line);
    waiting.get(id)?.(answer);
    waiting.delete(id);
  });
  const PATIENCE_MS = 5_000;
  app.ask = (command) => {
    const id = String(++count);
    child.stdin.write(`${id} ${command}\n`);
    return Promise.race([answerTo(id), sleep(PATIENCE_MS).then(() => undefined)]);
  };
  app.eval = (script) => app.ask(`eval ${script.replaceAll(/\s*\n\s*/g, " ")}`);
  /** Repeats a question to the page until the answer is good. */
  app.until = async (what, script, good = Boolean) => {
    let answer;
    for (const end = Date.now() + 45_000; Date.now() < end; await sleep(100)) {
      answer = await app.eval(script);
      if (good(answer)) return answer;
    }
    assert.fail(`${what}: ${JSON.stringify(answer)} at ${await app.ask("url")}\n${app.log}`);
  };
  app.shows = (text) => app.until(`shows "${text}"`, `document.readyState === "complete" && document.body.innerText.includes(${JSON.stringify(text)})`);
  app.click = async (selector, text = "") => {
    const found = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((it) => it.innerText.trim().startsWith(${JSON.stringify(text)}) && !it.disabled && it.checkVisibility())`;
    await app.until(`has ${selector} ${text}`, `!!${found}`);
    await app.eval(`${found}.click()`);
  };
  /** Types into a field the way React notices. */
  app.fill = (selector, text) =>
    app.eval(`(() => {
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, ${JSON.stringify(text)});
      field.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
  app.picture = async (name) => {
    if (!pictures) return;
    await sleep(400);
    const file = join(resolve(pictures), `${mac ? "mac" : "linux"}-${name}.png`);
    if (mac) assert.equal(await app.ask(`shot ${file}`), true);
    else execFileSync("import", ["-window", "root", file]);
  };
  app.quit = async () => {
    child.stdin.write("0 quit\n");
    assert.equal(await app.ended, 0);
  };
  assert.equal(await ready, "fancy-e2e-commands");
  return app;
}

const answers = (url) => fetch(url).then(() => true, () => false);
const until = async (what, check) => {
  for (const end = Date.now() + 20_000; Date.now() < end; await sleep(50)) if (await check()) return;
  assert.fail(what);
};

let failed = false;
let last;
async function step(name, run) {
  if (failed) return;
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed = true;
    console.log(`FAIL  ${name}\n${error.stack}`);
  }
}

let origin;
let token;
const mcp = async (name, args) => {
  const response = await fetch(`${origin}/api/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const { result } = JSON.parse(text.startsWith("{") ? text : /^data: (.*)$/m.exec(text)[1]);
  assert.ok(!result.isError, JSON.stringify(result));
  return JSON.parse(result.content[0].text);
};

await step("opens signed in, without a password", async () => {
  last = await open();
  await last.shows("New API");
  const url = new URL(await last.ask("url"));
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/admin");
  origin = url.origin;
  assert.equal(await last.eval(`document.body.innerText.includes("Sign out")`), false);
  await last.picture("empty");
});

await step("keeps its data to this user", async () => {
  assert.equal(statSync(data).mode & 0o777, 0o700);
  for (const file of ["fancy.db", "fancy.log"]) assert.equal(statSync(join(data, file)).mode & 0o777, 0o600, file);
});

await step("answers this computer only, and only the window is signed in", async () => {
  const { port } = new URL(origin);
  const outside = Object.values(networkInterfaces()).flat().filter((it) => !it.internal && it.family === "IPv4");
  for (const { address } of outside) assert.equal(await answers(`http://${address}:${port}/`), false, address);
  const page = await fetch(`${origin}/admin`, { redirect: "manual" });
  assert.equal(new URL(page.headers.get("location"), origin).pathname, "/login");
  assert.equal((await fetch(`${origin}/api/_manage/tokens`)).status, 401);
});

await step("makes an API from a pasted table", async () => {
  await last.click("a", "New API");
  await last.until("has the form", `!!document.querySelector('[data-testid="api-name-input"]')`);
  await sleep(500);
  await last.fill('[data-testid="api-name-input"]', "Books");
  await last.fill('[data-testid="table-paste-textarea"]', "title\tyear\nDune\t1965\nEmma\t1815");
  await last.click('[data-testid="create-api-submit"]');
  await last.until("goes to the new API", `location.pathname === "/admin/apis/books"`);
  await last.shows("Dune");
  await last.picture("api");
});

await step("saves an export in the downloads folder", async () => {
  await last.click("a[href$='format=yaml']");
  const file = join(home, "Downloads/books.yaml");
  await until("the file arrives", () => existsSync(file) && last.log.includes(`[open] ${join(home, "Downloads")}`));
  assert.match(readFileSync(file, "utf8"), /Dune/);
  assert.equal(new URL(await last.ask("url")).pathname, "/admin/apis/books");
});

await step("gives an agent access over MCP", async () => {
  await last.click("nav a", "Access");
  await last.until("has the form", `!!document.querySelector('input[placeholder="T3 Code"]')`);
  await sleep(500);
  await last.fill('input[placeholder="T3 Code"]', "An agent");
  await last.click("label", "All APIs");
  await last.click("button", "Create token");
  token = await last.until("shows the token", `document.querySelector('[data-testid="new-token"]')?.innerText.match(/fancy_[\\w-]+/)?.[0]`);
  assert.ok(await last.eval(`document.querySelector('[data-testid="new-token"]').innerText.includes("${origin}/api/mcp")`));
  await last.click('[data-testid="new-token"] button', "⧉");
  await last.shows("Copied!");
  const { data: books } = await mcp("query_records", { api: "books", collection: "items", sort: [{ field: "year" }] });
  assert.deepEqual(books.map((book) => book.title), ["Emma", "Dune"]);
});

await step("the page cannot reach the app, or leave for another site", async () => {
  await last.eval(`(window.answer = null, window.__TAURI_INTERNALS__?.invoke("plugin:app|version").then((it) => (window.answer = "allowed " + it), (it) => (window.answer = "refused")), true)`);
  assert.equal(await last.until("answers", "window.answer"), "refused");
  for (const to of ["http://example.com/", "file:///etc/hosts", "https://example.com/"]) {
    await last.eval(`(location.href = "${to}", true)`);
    await sleep(500);
    assert.equal(new URL(await last.ask("url")).origin, origin, to);
  }
  assert.deepEqual(last.log.match(/\[open\] http.*/g), ["[open] https://example.com/"]);
});

await step("goes on without its window, and opening it again brings that back", async () => {
  await last.ask("close");
  await until("the window is gone", async () => (await last.ask("visible")) === false);
  assert.equal((await mcp("list_apis", {})).length, 1);
  const second = spawn(program, { env, stdio: "ignore" });
  assert.equal(await new Promise((done) => second.on("exit", done)), 0);
  await until("the window is back", async () => (await last.ask("visible")) === true);
});

await step("says so when the server stops, and starts it again", async () => {
  await last.ask("crash");
  await last.shows("Fancy stopped");
  await last.picture("stopped");
  await last.click("a", "Start again");
  await last.shows("Books");
  assert.equal(new URL(await last.ask("url")).origin, origin);
});

await step("quitting ends everything, and nothing is lost", async () => {
  await last.quit();
  await until("the server is gone", async () => !(await answers(origin)));
  last = await open();
  await last.shows("Books");
  assert.equal(new URL(await last.ask("url")).origin, origin);
  assert.equal((await mcp("list_apis", {})).length, 1);
});

await step("the server ends even if the app is killed", async () => {
  last.child.kill("SIGKILL");
  await last.ended;
  await until("the server is gone", async () => !(await answers(origin)));
});

await step("asks before moving when another program has its address", async () => {
  const other = createServer((socket) => socket.end());
  await new Promise((done) => other.listen(Number(new URL(origin).port), "127.0.0.1", done));
  last = await open();
  await last.shows("Another program has Fancy's address");
  await last.picture("busy");
  await last.click("a", "Use a new address");
  await last.shows("Books");
  const moved = new URL(await last.ask("url")).origin;
  assert.notEqual(moved, origin);
  await last.quit();
  other.close();
  last = await open();
  await last.shows("Books");
  assert.equal(new URL(await last.ask("url")).origin, moved, "it stays there");
  await last.quit();
});

if (failed) {
  last?.child.kill("SIGKILL");
  console.log("app log:", last?.log.slice(-1500), "downloads:", readdirSync(join(home, "Downloads")));
  if (existsSync(join(data, "fancy.log"))) console.log(readFileSync(join(data, "fancy.log"), "utf8").slice(-2000), readdirSync(data));
}
await sleep(300);
rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
