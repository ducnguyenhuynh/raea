// What each plugin answers its own page with.
import type { IncomingMessage, ServerResponse } from "node:http";

/** What went wrong, in words for whoever's at the page: in their language, and with nothing of how it's built. */
export class Refused extends Error {}

export async function body(req: IncomingMessage, most: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const d of req) {
    size += d.length;
    if (size > most) throw new Refused("gửi lên quá lớn");
    parts.push(d);
  }
  return Buffer.concat(parts);
}
/** What a page asks with, which is always JSON. */
export async function asked(req: IncomingMessage, most = 100_000): Promise<any> {
  const text = (await body(req, most)).toString();
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new Refused("yêu cầu không đọc được");
  }
}
export const json = (res: ServerResponse, is: unknown, status = 200) =>
  void res
    .writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
    .end(JSON.stringify(is));
/** Answers with what's made, or with why it can't be. */
export async function answering(res: ServerResponse, make: () => Promise<unknown>) {
  try {
    json(res, await make());
  } catch (e: any) {
    if (!(e instanceof Refused)) console.error(e);
    json(res, { error: e.message }, 400);
  }
}
