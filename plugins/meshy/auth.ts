// Signing in to Meshy's hosted MCP server, as its own guide asks of a program on somebody's computer: OAuth 2.1 with a
// code, PKCE, and a page on 127.0.0.1 that the browser comes back to. An API key takes its place: MESHY_API_KEY, there or in the .env beside package.json.
// github.com/meshy-dev/meshy-mcp-server/blob/main/docs/hosted-server.md
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";

export const SERVER = process.env.MESHY_MCP_URL ?? "https://mcp.meshy.ai/mcp";
/** Not in ~/.raea: raea's agents may read what's there, and this can spend somebody's credits. */
const KEPT = join(
    process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
    "raea-meshy",
    "session.json",
  ),
  LONGEST = 10 * 60_000;

/** What went wrong, in words for whoever's at the page: in their language, and with nothing of how it's built. */
export class Refused extends Error {}
export const SIGN_IN = "chưa kết nối Meshy: bấm Kết nối Meshy ở góc trên";

type Session = {
  server: string;
  token_endpoint: string;
  revocation_endpoint?: string;
  client_id: string;
  access_token: string;
  refresh_token?: string;
  expires: number;
};
const kept = (): Session | undefined => {
  try {
    const s = JSON.parse(readFileSync(KEPT, "utf8"));
    return s.server === SERVER ? s : undefined;
  } catch {
    return undefined;
  }
};
function keep(s: Session) {
  mkdirSync(dirname(KEPT), { recursive: true, mode: 0o700 });
  const half = `${KEPT}.${process.pid}`;
  writeFileSync(half, JSON.stringify(s, null, 2), { mode: 0o600 });
  renameSync(half, KEPT);
}

/** A secret goes over https, or to this computer. */
export function safe(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "127.0.0.1"))
    throw new Refused(`${u.origin} không phải https, nên không gửi gì tới đó`);
  return url;
}
const form = (url: string, of: Record<string, string>) =>
  fetch(safe(url), {
    method: "POST",
    body: new URLSearchParams(of),
    signal: AbortSignal.timeout(30_000),
  });
async function read(url: string): Promise<any> {
  const r = await fetch(safe(url), { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Refused(`Meshy trả lời ${r.status} khi hỏi chỗ đăng nhập`);
  return r.json();
}
/** What was given for a code or a refresh token, kept before it's used: a refresh token works once. */
function given(is: Omit<Session, "access_token" | "expires">, t: any): Session {
  const s = {
    ...is,
    access_token: t.access_token,
    refresh_token: t.refresh_token ?? is.refresh_token,
    expires: Date.now() + (t.expires_in ?? 900) * 1000,
  };
  keep(s);
  return s;
}

/** Where to sign in, as the server itself says. */
async function found() {
  const at = new URL(SERVER),
    about = await read(`${at.origin}/.well-known/oauth-protected-resource${at.pathname}`),
    issuer = about.authorization_servers?.[0];
  if (about.resource !== SERVER || !issuer) throw new Refused("Meshy không cho biết chỗ đăng nhập");
  const by = await read(`${issuer.replace(/\/$/, "")}/.well-known/oauth-authorization-server`);
  if (by.issuer !== issuer || !by.code_challenge_methods_supported?.includes("S256"))
    throw new Refused("Meshy đã đổi cách đăng nhập, plugin cần cập nhật");
  return by;
}
const browse = (url: string) => {
  const { BROWSER } = process.env,
    [program, ...args] = BROWSER
      ? [BROWSER, url]
      : process.platform === "darwin"
        ? ["open", url]
        : process.platform === "win32"
          ? ["rundll32", "url.dll,FileProtocolHandler", url]
          : ["xdg-open", url];
  spawn(program, args, { stdio: "ignore", detached: true })
    .on("error", (e) => console.error(`no browser opened (${e.message}). Open this: ${url}`))
    .unref();
};

/** Whether there's anything to ask Meshy with. */
const ENV = process.env.MESHY_ENV ?? join(import.meta.dirname, "../../.env");
/** Read when it's needed and put nowhere else: what's in this process's environment, raea and its agents would get too. */
export function key(): string | undefined {
  if (process.env.MESHY_API_KEY !== undefined) return process.env.MESHY_API_KEY || undefined;
  try {
    const is = parseEnv(readFileSync(ENV, "utf8"));
    return is.MESHY_API_KEY || is.MESHY_API || undefined;
  } catch {
    return undefined;
  }
}
export const signed = () => !!key() || !!kept();
/** Opens Meshy in a browser, waits for a yes there, and keeps what comes of it. */
export async function login() {
  const by = await found(),
    state = randomBytes(24).toString("base64url"),
    verifier = randomBytes(32).toString("base64url"),
    back = Promise.withResolvers<URLSearchParams>(),
    page = createServer((req, res) => {
      const { pathname, searchParams } = new URL(req.url ?? "/", "http://127.0.0.1");
      // anything else on this computer can knock too: only Meshy's answer knows the state
      if (pathname !== "/callback" || searchParams.get("state") !== state)
        return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/plain;charset=utf-8" });
      res.end(
        searchParams.has("code")
          ? "Đã kết nối Meshy. Bạn có thể đóng tab này."
          : "Chưa kết nối Meshy. Bạn có thể đóng tab này.",
      );
      back.resolve(searchParams);
    });
  await new Promise<void>((on) => page.listen(0, "127.0.0.1", on));
  const late = setTimeout(
    () => back.reject(new Refused("quá 10 phút chưa đăng nhập: bấm Kết nối Meshy lại")),
    LONGEST,
  );
  try {
    const redirect = `http://127.0.0.1:${(page.address() as AddressInfo).port}/callback`,
      made = await fetch(safe(by.registration_endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "raea plugin",
          redirect_uris: ["http://127.0.0.1/callback"],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
        signal: AbortSignal.timeout(30_000),
      });
    if (!made.ok) throw new Refused(`Meshy không nhận chương trình này (${made.status})`);
    const { client_id } = (await made.json()) as { client_id: string },
      ask = new URL(safe(by.authorization_endpoint));
    ask.search = `${new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: redirect,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: SERVER,
      state,
    })}`;
    browse(`${ask}`);
    const said = await back.promise;
    if (said.get("iss") !== by.issuer)
      throw new Refused("câu trả lời đăng nhập không phải từ Meshy");
    const code = said.get("code");
    if (!code) throw new Refused(`Meshy chưa được cho phép (${said.get("error")})`);
    const r = await form(by.token_endpoint, {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        client_id,
        code_verifier: verifier,
        resource: SERVER,
      }),
      t: any = await r.json().catch(() => ({}));
    if (!r.ok || !t.access_token)
      throw new Refused(`đăng nhập Meshy không thành (${t.error ?? r.status})`);
    const { token_endpoint, revocation_endpoint } = by;
    given({ server: SERVER, token_endpoint, revocation_endpoint, client_id }, t);
  } finally {
    clearTimeout(late);
    page.close();
    page.closeAllConnections();
  }
}

let renewing: Promise<string> | undefined;
/** What goes with every request. `refused` is one the server has just turned down. */
export async function bearer(refused?: string): Promise<string> {
  const own = key();
  if (own) {
    if (refused === own)
      throw new Refused("Meshy không nhận API key trong .env: key bị thiếu ký tự hoặc đã xóa?");
    return own;
  }
  const s = kept();
  if (!s) throw new Refused(SIGN_IN);
  if (s.access_token !== refused && s.expires - 60_000 > Date.now()) return s.access_token;
  // two at once with one refresh token, and Meshy signs the second out
  renewing ??= renew(s).finally(() => {
    renewing = undefined;
  });
  return renewing;
}
async function renew(s: Session): Promise<string> {
  if (!s.refresh_token) throw new Refused(SIGN_IN);
  const r = await form(s.token_endpoint, {
      grant_type: "refresh_token",
      refresh_token: s.refresh_token,
      client_id: s.client_id,
    }),
    t: any = await r.json().catch(() => ({}));
  if (r.ok && t.access_token) return given(s, t).access_token;
  if (r.status === 429 || r.status >= 500)
    throw new Refused("Meshy đang bận, chưa gia hạn đăng nhập được: thử lại sau một phút");
  // another run of this may have renewed it first
  const now = kept();
  if (now && now.refresh_token !== s.refresh_token) return now.access_token;
  rmSync(KEPT, { force: true });
  throw new Refused(SIGN_IN);
}

/** Has Meshy forget this program, and this computer forget Meshy. */
export async function logout() {
  const s = kept();
  if (s?.revocation_endpoint)
    await form(s.revocation_endpoint, {
      token: s.refresh_token ?? s.access_token,
      client_id: s.client_id,
    }).catch(() => {}); // it's forgotten here all the same
  rmSync(KEPT, { force: true });
}
