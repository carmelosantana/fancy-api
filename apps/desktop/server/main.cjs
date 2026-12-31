"use strict";

/**
 * Runs Fancy's web app for the desktop app, which starts this file with the
 * Node.js it brings along. Standard output carries one JSON message a line:
 *   {"ready":{"url","cookie"}}  Fancy answers at `url`, and `cookie` is a signed-in session
 *   {"busy":true}               another program has the port
 * Closing standard input ends it, so it never outlives the app.
 */
const { randomBytes } = require("node:crypto");
const { writeSync } = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const { join } = require("node:path");

const HOST = "127.0.0.1";
const START_LIMIT_MS = 60_000;
const port = Number(process.env.PORT);

const say = (message) => writeSync(1, `${JSON.stringify(message)}\n`);
process.stdout.write = process.stderr.write.bind(process.stderr);

process.stdin.on("end", () => process.exit(0)).on("error", () => process.exit(0)).resume();
process.umask(0o077);

const portIsFree = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(false) : reject(error)));
    probe.listen(port, HOST, () => probe.close(() => resolve(true)));
  });

/** Signs in with the password only this process knows. Null while the web app is not listening yet. */
const signIn = (password) =>
  new Promise((resolve, reject) => {
    const headers = { Origin: `http://${HOST}:${port}`, "Content-Type": "application/x-www-form-urlencoded" };
    const request = http.request({ host: HOST, port, path: "/api/_manage/login", method: "POST", headers }, (response) => {
      response.resume();
      const cookie = /^fancy_session=([^;]+)/.exec(response.headers["set-cookie"]?.[0] ?? "")?.[1];
      if (cookie) resolve(cookie);
      else reject(new Error(`Signing in was answered with ${response.statusCode} ${response.headers.location ?? ""}`));
    });
    request.on("error", (error) => (error.code === "ECONNREFUSED" ? resolve(null) : reject(error)));
    request.end(new URLSearchParams({ password }).toString());
  });

async function main() {
  if (!(await portIsFree())) {
    say({ busy: true });
    process.exit(0);
  }
  const password = randomBytes(32).toString("base64url");
  Object.assign(process.env, {
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    HOSTNAME: HOST,
    DATABASE_PATH: join(process.env.FANCY_DATA_DIR, "fancy.db"),
    FANCY_DESKTOP: "1",
    ADMIN_PASSWORD: password,
  });
  // It ends the process itself if it cannot listen.
  require("./apps/web/server.js");

  const deadline = Date.now() + START_LIMIT_MS;
  let cookie = null;
  while (cookie === null) {
    if (Date.now() > deadline) throw new Error("The web app did not start in time");
    await new Promise((resolve) => setTimeout(resolve, 50));
    cookie = await signIn(password);
  }
  say({ ready: { url: `http://${HOST}:${port}`, cookie } });
}

main().catch((error) => {
  console.error("[fancy]", error);
  process.exit(1);
});
