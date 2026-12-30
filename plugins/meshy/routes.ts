// What the characters page asks for. All of it is under /~meshy/, and only this computer's own page gets here: serve.ts.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { workspaces } from "../raea.ts";
import { type Plugin, sendFile } from "../serve.ts";
import { key, login, logout, Refused, signed } from "./auth.ts";
import * as characters from "./characters.ts";
import * as wants from "./wants.ts";
import { link } from "./links.ts";

const PAGE = fileURLToPath(new URL("./page/", import.meta.url)),
  THREE = fileURLToPath(new URL("../../node_modules/three/", import.meta.url)),
  /** what the page has of three.js */
  PARTS =
    /^(build\/three\.(module|core)\.js|examples\/jsm\/(controls|loaders|utils|environments)\/\w+\.js)$/;

async function body(req: IncomingMessage, most: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const d of req) {
    size += d.length;
    if (size > most) throw new Refused("gửi lên quá lớn");
    parts.push(d);
  }
  return Buffer.concat(parts);
}
const shown = (c: characters.Character) => ({
  ...c,
  // what was sent to Meshy is nobody's to look at here
  job: c.job && {
    does: c.job.does,
    says: c.job.says,
    progress: c.job.progress,
    error: c.job.error,
    over: c.job.over,
  },
  busy: characters.busy(c),
});
/** Somebody is at Meshy's sign-in page now, or how it went wrong last. */
let signing = false,
  wrong: string | undefined;
const what = () => ({
  signed: signed(),
  /** by a key in .env, so there's nothing to sign out of here */
  key: !!key(),
  signing,
  wrong,
  characters: characters.all().map(shown),
  workspaces: workspaces(),
  wants: wants.wanted(),
  purse: wants.purse(),
});

async function api(req: IncomingMessage, url: URL, [id, does]: string[]): Promise<unknown> {
  if (req.method === "GET") {
    if (!id) return what();
    if (id === "account") return characters.account();
    if (id === "moves")
      return characters.library(
        url.searchParams.get("search") ?? "",
        url.searchParams.get("kind") as characters.Kind,
      );
    throw new Refused("không có gì ở địa chỉ này");
  }
  if (id && does === "picture" && req.method === "PUT") {
    const b = await body(req, 20_000_001),
      c = characters.load(id);
    characters.addPicture(c, b);
    characters.save(c);
    return what();
  }
  if (req.method !== "POST") throw new Refused("không có gì ở địa chỉ này");
  let given: any;
  try {
    given = JSON.parse((await body(req, 100_000)).toString() || "{}");
  } catch (e) {
    throw e instanceof Refused ? e : new Refused("yêu cầu không đọc được");
  }
  if (id === "login") {
    if (!signing) {
      signing = true;
      wrong = undefined;
      login()
        .then(
          () => characters.off(),
          (e) => {
            wrong = e.message;
          },
        )
        .finally(() => {
          signing = false;
        });
    }
  } else if (id === "logout") {
    await logout();
    characters.off();
  } else if (id === "new") {
    const c = characters.create(given.name, given.kind);
    return { ...what(), id: c.id };
  } else if (id === "want") {
    if (given.yes === true) wants.yes(given.key);
    else await wants.no(given.key);
  } else if (id === "purse") {
    wants.allow(given.most);
    void wants.check();
  } else if (does === "draw") characters.draw(id, given);
  else if (does === "model") characters.model(id, given);
  else if (does === "rig") characters.rig(id, given);
  else if (does === "move") characters.move(id, given);
  else if (does === "retry") characters.retry(id);
  else if (does === "link") link(id, given);
  else if (does === "remove") characters.remove(id);
  else throw new Refused("không có gì ở địa chỉ này");
  return what();
}

export const meshy: Plugin = {
  at: "meshy",
  menu: {
    name: "Nhân vật",
    icon: "M12 2a5 5 0 1 0 0 10a5 5 0 1 0 0-10M20 22a8 8 0 0 0-16 0M10 7h.01M14 7h.01",
  },
  start() {
    characters.resume();
    wants.start();
  },
  /** films that wait for a person to say yes */
  waits: () => wants.wanted().filter((w) => !w.yes).length,
  async answer(req: IncomingMessage, res: ServerResponse, url: URL) {
    const [, , part, ...rest] = url.pathname.split("/").map(decodeURIComponent),
      none = () => void res.writeHead(404).end(),
      json = (is: unknown, status = 200) =>
        void res
          .writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
          .end(JSON.stringify(is));
    if (part === "api")
      try {
        return json(await api(req, url, rest));
      } catch (e: any) {
        if (!(e instanceof Refused)) console.error(e);
        return json({ error: e.message }, 400);
      }
    if (req.method !== "GET") return none();
    if (part === "") {
      const once = randomBytes(16).toString("base64");
      res.writeHead(200, {
        "content-type": "text/html;charset=utf-8",
        "cache-control": "no-cache",
        "content-security-policy": `default-src 'self'; script-src 'self' 'nonce-${once}'; style-src 'self' 'unsafe-inline'; img-src 'self' https: blob: data:; connect-src 'self' blob: data:; frame-ancestors 'self'`,
      });
      return void res.end(readFileSync(join(PAGE, "index.html"), "utf8").replaceAll("NONCE", once));
    }
    if (["page.js", "page.css", "viewer.js"].includes(part)) return sendFile(res, join(PAGE, part));
    if (part === "three" && PARTS.test(rest.join("/"))) {
      const file = join(THREE, ...rest);
      return existsSync(file) ? sendFile(res, file) : none();
    }
    if (
      part === "files" &&
      rest.length === 2 &&
      /^(\d+\.(png|jpg|webp)|model\.glb)$/.test(rest[1])
    ) {
      const file = /^[a-z0-9-]+$/.test(rest[0]) && join(characters.HOME, ...rest);
      if (!file || !existsSync(file)) return none();
      const name = rest[1] === "model.glb" ? `${rest[0]}.glb` : `${rest[0]}-${rest[1]}`;
      return sendFile(
        res,
        file,
        url.searchParams.has("save")
          ? { "content-disposition": `attachment; filename="${name}"` }
          : {},
      );
    }
    none();
  },
};
