// raea with plugins, as Jenkins has them: raea's own page and everything it asks for is passed through untouched, but for
// one line that puts the plugins in its menu, and each plugin answers at an address of its own beside it.
//
//   node plugins/serve.ts [WORKSPACE] [--port 4300]     with a WORKSPACE, raea is started on it if it isn't open
import { spawn } from "node:child_process";
import { createReadStream, statSync } from "node:fs";
import { createServer, type IncomingMessage, request, type ServerResponse } from "node:http";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { assistant } from "./assistant/routes.ts";
import { meshy } from "./meshy/routes.ts";
import { opened } from "./raea.ts";

export type Plugin = {
  /** its address: /~at/ */
  at: string;
  /** its line in raea's menu, and an icon drawn as one path in a 24 by 24 square */
  menu: { name: string; icon: string };
  /** its page stands beside raea's, whichever that is, rather than in its place, and a round button over it opens it */
  beside?: boolean;
  answer: (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;
  /** goes on with what it was doing when it last stopped */
  start?: () => void;
  /** how many things wait for a person there, shown on what opens it */
  waits?: () => number;
};
const PLUGINS: Plugin[] = [assistant, meshy],
  TYPES: Record<string, string> = {
    ".html": "text/html;charset=utf-8",
    ".js": "text/javascript;charset=utf-8",
    ".css": "text/css;charset=utf-8",
    ".glb": "model/gltf-binary",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
  };
export function sendFile(res: ServerResponse, file: string, headers: Record<string, string> = {}) {
  const { size } = statSync(file);
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "content-length": size,
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  createReadStream(file).pipe(res);
}

const CLOSED = `<!doctype html><html lang="vi"><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>raea</title>
<body style="font:16px/1.6 system-ui;max-width:34em;margin:18vh auto;padding:0 24px"><h1 style="font-size:20px">raea chưa mở</h1>
<p>Đang đợi raea. Mở bằng lệnh <code>raea serve THƯ-MỤC-WORKSPACE</code>, trang này sẽ tự hiện ra.</p>`;
/** Passes a request on to raea as if its own page had asked, and what it answers back as it comes. */
function pass(req: IncomingMessage, res: ServerResponse, url: URL) {
  const to = opened()?.url,
    home = req.method === "GET" && url.pathname === "/",
    shut = () => {
      if (res.writableEnded) return; // it has been answered
      if (res.headersSent) return void res.destroy();
      res.writeHead(502, { "content-type": home ? TYPES[".html"] : "application/json" });
      res.end(home ? CLOSED : '{"error":"raea isn\'t open"}');
    };
  if (!to) return shut();
  const raea = new URL(to),
    headers: Record<string, any> = { ...req.headers, host: raea.host };
  if (headers.origin) headers.origin = raea.origin;
  if (home) delete headers["accept-encoding"];
  const ask = request(
    { host: raea.hostname, port: raea.port, method: req.method, path: req.url, headers },
    (back) => {
      if (!home || !/text\/html/.test(back.headers["content-type"] ?? "")) {
        res.writeHead(back.statusCode ?? 502, back.headers);
        res.flushHeaders(); // its events have nothing to say at first
        return void back.pipe(res);
      }
      const parts: Buffer[] = [];
      back.on("data", (d) => parts.push(d));
      back.on("end", () => {
        const { "content-length": _, ...rest } = back.headers;
        res.writeHead(back.statusCode ?? 502, rest);
        res.end(
          Buffer.concat(parts)
            .toString()
            .replace("</head>", '<script type="module" src="/~plugins/menu.js"></script></head>'),
        );
      });
    },
  );
  ask.on("error", shut);
  // whoever asked has gone before the end
  res.on("close", () => res.writableFinished || ask.destroy());
  req.pipe(ask);
}

export function serve(port: number) {
  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? "",
        { origin } = req.headers;
      // as raea does itself: another site open in the same browser can't reach in, and here it could spend credits
      if (
        !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
        (origin && origin !== `http://${host}`)
      )
        return void res
          .writeHead(403, { "content-type": "application/json" })
          .end('{"error":"this only answers its own page"}');
      const url = new URL(req.url ?? "/", `http://${host}`),
        plugin = PLUGINS.find((p) => url.pathname.startsWith(`/~${p.at}/`));
      if (plugin) return await plugin.answer(req, res, url);
      if (url.pathname === "/~plugins/menu.js")
        return sendFile(res, fileURLToPath(new URL("menu.js", import.meta.url)));
      if (url.pathname === "/~plugins/list")
        return void res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify(
            PLUGINS.map(({ at, menu, beside, waits }) => ({
              at,
              ...menu,
              beside,
              waits: waits?.() ?? 0,
            })),
          ),
        );
      pass(req, res, url);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end('{"error":"có lỗi trong plugin, xem cửa sổ dòng lệnh"}');
    }
  });
  return new Promise<typeof server>((on, off) =>
    server.once("error", off).listen(port, "127.0.0.1", () => on(server)),
  );
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { port: { type: "string", default: "4300" } },
    }),
    root = positionals[0] && resolve(positionals[0]),
    is = opened(),
    open =
      is &&
      (await fetch(new URL("api", is.url)).then(
        (r) => r.ok,
        () => false,
      ));
  if (root && open && is.root !== root)
    throw new Error(`raea is open on ${is.root}: close it first, or leave the folder out`);
  await serve(Number(values.port));
  let raea: ReturnType<typeof spawn> | undefined;
  if (root && !open) {
    // a key to somebody's credits is none of raea's agents' business
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^MESHY_/.test(k)));
    raea = spawn("raea", ["serve", root], { stdio: "inherit", env });
    raea.on("error", (e) => console.error(`raea didn't start: ${e.message}`));
  }
  // an exit of its own, so that what the plugins started goes with it
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(s, () => {
      raea?.kill(s);
      process.exit(0);
    });
  for (const p of PLUGINS) p.start?.();
  console.log(`raea with its plugins: http://localhost:${values.port}/`);
}
