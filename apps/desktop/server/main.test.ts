import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Starting a program can take a while on a busy computer.
vi.setConfig({ testTimeout: 60_000 });

/** Stands in for the built web app: it signs in with the password it was given and reports its settings. */
const FAKE_WEB_APP = `
const { PORT, HOSTNAME, ADMIN_PASSWORD, DATABASE_PATH, FANCY_DESKTOP, NODE_ENV } = process.env;
console.log("a line for the log");
require("node:fs").writeFileSync(DATABASE_PATH, "");
setTimeout(() => require("node:http").createServer((request, response) => {
  if (request.url === "/settings") return response.end(JSON.stringify({ HOSTNAME, DATABASE_PATH, FANCY_DESKTOP, NODE_ENV, length: ADMIN_PASSWORD.length }));
  let body = "";
  request.on("data", (part) => (body += part)).on("end", () => {
    const right = request.method === "POST" && request.url === "/api/_manage/login" && request.headers.origin === "http://" + request.headers.host
      && new URLSearchParams(body).get("password") === ADMIN_PASSWORD;
    response.writeHead(303, right ? { Location: "/admin", "Set-Cookie": "fancy_session=abc; Path=/; HttpOnly" } : { Location: "/login?error=unauthorized" }).end();
  });
}).listen(Number(PORT), HOSTNAME), 200);
`;

let root: string;
let child: ChildProcess | undefined;
let other: Server | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fancy-desktop-"));
  mkdirSync(join(root, "apps/web"), { recursive: true });
  mkdirSync(join(root, "data"));
  copyFileSync(join(__dirname, "main.cjs"), join(root, "main.cjs"));
  writeFileSync(join(root, "apps/web/server.js"), FAKE_WEB_APP);
});
afterEach(() => {
  child?.kill("SIGKILL");
  other?.close();
  rmSync(root, { recursive: true, force: true });
});

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

function start(port: number) {
  child = spawn(process.execPath, [join(root, "main.cjs")], { env: { PORT: String(port), FANCY_DATA_DIR: join(root, "data") } });
  let said = "";
  let logged = "";
  child.stderr!.on("data", (part) => (logged += part));
  const ended = new Promise<number | null>((resolve) => child!.on("exit", resolve));
  const message = new Promise<Record<string, unknown>>((resolve, reject) => {
    child!.stdout!.on("data", (part) => {
      said += part;
      if (said.includes("\n")) resolve(JSON.parse(said.split("\n")[0]!));
    });
    void ended.then(() => reject(new Error(`ended without a message: ${logged}`)));
  });
  message.catch(() => {});
  return { message, ended, logged: () => logged };
}

test("starts the web app for this computer only and hands over a signed-in session", async () => {
  const port = await freePort();
  const app = start(port);
  const url = `http://127.0.0.1:${port}`;
  expect(await app.message).toEqual({ ready: { url, cookie: "abc" } });
  expect(await (await fetch(`${url}/settings`)).json()).toEqual({
    HOSTNAME: "127.0.0.1",
    DATABASE_PATH: join(root, "data", "fancy.db"),
    FANCY_DESKTOP: "1",
    NODE_ENV: "production",
    length: 43,
  });
  expect(app.logged()).toContain("a line for the log");
});

test("files it makes are for their owner only", async () => {
  await start(await freePort()).message;
  expect(statSync(join(root, "data", "fancy.db")).mode & 0o777).toBe(0o600);
});

test("ends when the app that started it is gone", async () => {
  const app = start(await freePort());
  await app.message;
  child!.stdin!.end();
  expect(await app.ended).toBe(0);
});

test("says so when another program has the port, and leaves that program alone", async () => {
  const port = await freePort();
  other = createServer();
  await new Promise<void>((resolve) => other!.listen(port, "127.0.0.1", resolve));
  const app = start(port);
  expect(await app.message).toEqual({ busy: true });
  expect(await app.ended).toBe(0);
});
