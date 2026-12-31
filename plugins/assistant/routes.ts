// What the assistant's panel asks for. All of it is under /~assistant/, and only this computer's own page gets here
// (serve.ts), but for the gate, where Claude asks what it may do.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { answering, asked, Refused } from "../http.ts";
import { titles, workspaceWith } from "../raea.ts";
import { type Plugin, sendFile } from "../serve.ts";
import * as talks from "./talks.ts";
import * as turns from "./turns.ts";

const PAGE = fileURLToPath(new URL("./page/", import.meta.url)),
  text = (a: unknown, most: number) => (typeof a === "string" ? a.trim().slice(0, most) : ""),
  /** What a page says is on its screen, with only what a folder and a file can be called. */
  seen = (a: any): talks.Seen | undefined => {
    const name = (x: unknown) =>
        typeof x === "string" && x.length < 256 && !/[/\\\p{Cc}[\]]|^\.|^~|^$/u.test(x)
          ? x
          : undefined,
      space = name(a?.space),
      project = space && name(a.project),
      file = project && name(a.file);
    if (!space) return;
    return {
      space,
      ...(project && { project }),
      ...(text(a.title, 200) && { title: text(a.title, 200).replace(/[\p{Cc}[\]"]/gu, " ") }),
      ...(file && { file }),
      ...(project && Number.isFinite(a.time) && a.time >= 0 && { time: a.time }),
    };
  };

async function api(req: IncomingMessage, url: URL, [id, does]: string[]): Promise<unknown> {
  const q = (k: string) => url.searchParams.get(k) || undefined;
  if (req.method === "GET") {
    if (id === "talks")
      return talks.list(workspaceWith(q("space"))).map((t) => ({
        id: t.id,
        title: t.title,
        when: t.when,
        going: turns.isGoing(t.id),
        waits: turns.isWaiting(t.id),
      }));
    if (id === "titles") return titles(q("space") ?? "", q("project")).catch(() => ({}));
    return { title: talks.load(id).title };
  }
  if (req.method !== "POST") throw new Refused("không có gì ở địa chỉ này");
  const given = await asked(req, 30_000_000);
  if (id === "say") {
    const said = text(given.text, 50_000),
      at = seen(given.seen),
      sent: unknown[] = Array.isArray(given.pictures) ? given.pictures.slice(0, 8) : [];
    if (!said && !sent.length) throw new Refused("hãy viết gì đó trước đã");
    const root = workspaceWith(at?.space);
    if (!root) throw new Refused("raea chưa mở workspace nào");
    const t = given.talk ? talks.load(`${given.talk}`) : talks.begin(root, said),
      pictures = sent.map((p) => {
        const [, type, data] = /^data:([\w/]+);base64,([\w+/=]+)$/.exec(`${p}`) ?? [];
        if (!data) throw new Refused("hình này không đọc được");
        return talks.picture(t, data, type);
      });
    turns.say(
      t,
      { kind: "me", text: said, ...(at && { seen: at }), ...(pictures.length && { pictures }) },
      req.socket.localPort!,
    );
    return { id: t.id };
  }
  const t = talks.load(id);
  if (does === "stop") turns.stop(t);
  else if (does === "answer") turns.answer(t, `${given.ask}`, text(given.is, 2000));
  else if (does === "remove") {
    if (turns.isGoing(id)) throw new Refused("dừng việc đang làm trước đã");
    talks.remove(id);
  } else throw new Refused("không có gì ở địa chỉ này");
  return {};
}
/** The whole of a conversation, and then each thing as it comes. */
function follow(req: IncomingMessage, res: ServerResponse, t: talks.Talk) {
  const tell = (is: object) => res.write(`data: ${JSON.stringify(is)}\n\n`);
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  tell({ title: t.title, items: t.items, going: turns.isGoing(t.id) });
  const done = talks.watch(t.id, tell),
    still = setInterval(() => res.write(": still here\n\n"), 25_000);
  res.on("close", () => {
    clearInterval(still);
    done();
  });
}

export const assistant: Plugin = {
  at: "assistant",
  menu: {
    name: "Trợ lý",
    icon: "M21 12a8 8 0 0 1-8 8H4l2-3.2A8 8 0 1 1 21 12M9 12h.01M13 12h.01M17 12h.01",
  },
  beside: true,
  waits: turns.waits,
  async answer(req: IncomingMessage, res: ServerResponse, url: URL) {
    const [, , part, ...rest] = url.pathname.split("/").map(decodeURIComponent),
      none = () => void res.writeHead(404).end();
    if (part === "gate") return turns.gate(req, res, rest[0]);
    if (part === "api" && req.method === "GET" && rest[1] === "events")
      try {
        return follow(req, res, talks.load(rest[0]));
      } catch {
        return none(); // it's been removed
      }
    if (part === "api") return answering(res, () => api(req, url, rest));
    if (req.method !== "GET") return none();
    if (part === "") {
      const once = randomBytes(16).toString("base64");
      res.writeHead(200, {
        "content-type": "text/html;charset=utf-8",
        "cache-control": "no-cache",
        "content-security-policy": `default-src 'self'; script-src 'self' 'nonce-${once}'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; frame-ancestors 'self'`,
      });
      return void res.end(readFileSync(join(PAGE, "index.html"), "utf8").replaceAll("NONCE", once));
    }
    if (["page.js", "words.js", "page.css"].includes(part)) return sendFile(res, join(PAGE, part));
    if (
      part === "pictures" &&
      rest.length === 2 &&
      /^[a-z0-9-]+$/.test(rest[0]) &&
      /^\d+\.(png|jpg|webp)$/.test(rest[1])
    ) {
      const file = join(talks.HOME, "pictures", ...rest);
      return existsSync(file) ? sendFile(res, file) : none();
    }
    none();
  },
};
