// A scene is code, and raea runs it with all that whoever started raea may do: only on Linux has it a wall of its own. Here
// it's the assistant that writes the scenes, so what it has raea do is held in by macOS itself: it writes in the workspace
// and nowhere else, sees nothing of anybody's own files, starts no other program, and has no network. Not this computer's
// own either: the page where a person says yes is there, and so is raea, which would do for it what's held in here.
import { existsSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { HOME, programs } from "../raea.ts";

const WALL = "/usr/bin/sandbox-exec";
/** A command, held in a workspace. */
export function fenced(root: string, line: string[]): string[] {
  if (process.platform !== "darwin" || !existsSync(WALL)) return line;
  const is = (f: string) => JSON.stringify(existsSync(f) ? realpathSync(f) : f),
    all = (how: string, l: string[]) => l.map((f) => `(${how} ${is(f)})`).join(" "),
    home = homedir(),
    own = programs(),
    under = (d: string, rest: string) =>
      JSON.stringify(
        `^${(existsSync(d) ? realpathSync(d) : d).replace(/[.\\+*?()[\]{}^$|]/g, "\\$&")}/${rest}`,
      ),
    // where the last line that fits is what holds
    profile = `(version 1)
(allow default)
(deny lsopen) (deny appleevent-send) (deny job-creation)
(deny process-exec*)
(allow process-exec* ${all("subpath", own)}
  ${all("literal", ["/bin/sh", "/bin/bash", "/usr/bin/env", "/usr/bin/readlink", "/bin/ps"])})
(deny network*)
(deny file-write*)
(allow file-write* ${all("subpath", [root, "/dev", tmpdir(), join(dirname(tmpdir()), "C")])}
  ; renders wait for each other there
  (regex ${under(HOME, "turn-[0-9]+\\.db")}))
; what raea is to do next is there, in jobs.db, and it does that with no fence
(deny file-write* (regex ${under(root, "[^/]+$")}))
(deny file-read-data ${all("subpath", [home])})
(allow file-read-data ${all("subpath", [
      root,
      ...own,
      join(home, ".cache/raea"),
      join(home, "Library/Fonts"),
    ])})
(deny file-read-data ${all(
      "literal",
      own.map((d) => join(d, ".env")),
    )})`;
  return [WALL, "-p", profile, ...line];
}
