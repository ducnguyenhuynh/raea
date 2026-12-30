// What the plugins' tests stand on: something that answers as raea does, and a portal in front of it.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

export const wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  /** what's done once a file's tests are over */
  undo = [];
after(() => undo.forEach((f) => f()));
export async function until(what, is, ms = 15_000) {
  for (const from = Date.now(); Date.now() - from < ms; await wait(30)) {
    const r = await is();
    if (r) return r;
  }
  throw new Error(`never: ${what}`);
}

/** Something that answers as raea does, and says what it was asked. `asks` is what its agents wait to be told. */
export async function raea(home, root) {
  const asked = [],
    asks = [],
    pages = new Set(),
    s = createServer(async (req, res) => {
      const parts = [];
      for await (const d of req) parts.push(d);
      const body = parts.length ? JSON.parse(Buffer.concat(parts)) : undefined,
        json = (o) =>
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
      asked.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        pages.add(res);
        return void res.write('data: {"changed":"demo"}\n\n');
      }
      if (req.url === "/")
        return res
          .writeHead(200, {
            "content-type": "text/html",
            "content-security-policy": "frame-src 'self'",
          })
          .end("<!doctype html><head><title>raea</title></head><body></body>");
      if (req.url === "/api")
        return json({
          spaces: [
            { name: "vat-ly", projects: [{ name: "tap-1", title: "Tập 1", archived: false }] },
          ],
        });
      if (req.url === "/api/vat-ly/stage") return json({ asks });
      if (req.url === "/api/vat-ly/answer") {
        asks.find((a) => `${a.id}` === body.args[0]).answer = { text: body.args[1] };
        return json({ edits: [] });
      }
      json([]);
    });
  await new Promise((on) => s.listen(0, "127.0.0.1", on));
  undo.push(() => {
    s.close();
    s.closeAllConnections();
  });
  mkdirSync(home, { recursive: true });
  const url = `http://127.0.0.1:${s.address().port}/`;
  writeFileSync(join(home, "open.json"), JSON.stringify({ url, root }));
  const ask = (why, text = "Nhân vật quac cần thêm cử động") => {
    const a = { id: asks.length + 1, text, why };
    asks.push(a);
    for (const p of pages) p.write('data: {"changed":"vat-ly"}\n\n');
    return a;
  };
  return { asked, url, ask };
}
/** A portal in a process of its own, with everything it keeps in `dir`. */
export async function open(dir, env) {
  const port = 20_000 + Math.floor(Math.random() * 30_000),
    p = spawn(
      process.execPath,
      [fileURLToPath(new URL("../serve.ts", import.meta.url)), "--port", `${port}`],
      {
        env: {
          ...process.env,
          HOME: dir,
          RAEA_HOME: join(dir, "raea-home"),
          XDG_CONFIG_HOME: join(dir, "config"),
          XDG_DATA_HOME: join(dir, "data"),
          MESHY_ENV: join(dir, ".env"), // never the one that's really there
          ...env,
        },
        stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
      },
    ),
    base = `http://127.0.0.1:${port}`;
  undo.push(() => p.kill("SIGKILL"));
  await until("the portal is up", () =>
    fetch(`${base}/~plugins/list`).then(
      (r) => r.ok,
      () => false,
    ),
  );
  return { base, p };
}
