// A character in a space: a copy of its model in the space's own characters folder, since raea's agents see nothing outside
// their space, a list of who's there for them to read, and a skill for the workspace on how one is put in a scene.
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spaceAt } from "../raea.ts";
import { Refused } from "./auth.ts";
import {
  all,
  catalogue,
  type Character,
  folder,
  type Kind,
  load,
  put,
  save,
} from "./characters.ts";

const SKILL = "nhan-vat-3d.md",
  OWN = fileURLToPath(new URL(`./raea/skills/${SKILL}`, import.meta.url)),
  is = (root: string, space: string) => (l: Character["links"][number]) =>
    l.root === root && l.space === space;

/** What Three.js makes of a name when it reads the file: `mixamorig:Head` is `mixamorigHead` in a scene. */
const inScene = (bone: string) => bone.replace(/\s/g, "_").replace(/[[\].:/]/g, "");
/** Who's in a space, as its agents read it: written whole each time. */
function list(root: string, space: string, dir: string) {
  const here = all().filter((c) => c.model && c.links.some(is(root, space))),
    of = (c: Character) =>
      [
        `## ${c.name}`,
        `- File: \`${c.id}.glb\`, in a project's scene \`import ${c.id.replace(/-(\w)/g, (_, l) => l.toUpperCase())} from "../characters/${c.id}.glb"\``,
        c.model!.clips.length
          ? `- Plays: ${c.model!.clips.map((k) => `\`${k.name}\` (${k.seconds.toFixed(1)} s)`).join(", ")}`
          : "- Plays nothing: it's still",
        c.rig &&
          c.moves &&
          `- Made ${c.rig.height} m tall; its moves were asked for as ${c.moves.map((a) => a.name).join(", ")}`,
        c.model!.joints?.length &&
          `- Bones a scene can turn itself: ${c.model!.joints.map((b) => `\`${inScene(b)}\``).join(", ")}`,
        `- ${c.model!.triangles.toLocaleString("en-US")} triangles`,
      ]
        .filter(Boolean)
        .join("\n");
  put(
    join(dir, "characters.md"),
    `${["# Characters", "The Meshy plugin writes this list whenever a character is put in or taken out: a change made here is lost.", ...here.map(of)].join("\n\n")}\n`,
  );
}
/** Every move that could be asked for, where the space's agents can look one up. */
async function choices(dir: string, kind: Kind) {
  try {
    const groups = Map.groupBy(await catalogue(kind), (a) => a.group);
    put(
      join(dir, `moves-${kind}.md`),
      `${[`# Moves a ${kind} can be given`, "Names from Meshy's library. The Meshy plugin writes this list.", ...[...groups].map(([g, l]) => `## ${g}\n${[...new Set(l.map((a) => a.name))].join("\n")}`)].join("\n\n")}\n`,
    );
  } catch (e: any) {
    console.error(`the list of moves wasn't written: ${e.message}`);
  }
}
export function link(
  id: string,
  { root, space, on }: { root: string; space: string; on: boolean },
) {
  const c = load(id),
    at = spaceAt(`${root}`, `${space}`);
  if (!at) throw new Refused("không thấy space đó: mở workspace trong raea một lần đã");
  if (on && !c.model) throw new Refused("dựng 3D trước đã");
  const dir = join(at, "characters"),
    file = join(dir, `${id}.glb`),
    ours = c.links.some(is(root, space));
  // somebody may have put one of that name there by hand
  if (on && !ours && existsSync(file))
    throw new Refused(`space này đã có sẵn file characters/${id}.glb không phải do plugin đặt`);
  c.links = c.links.filter((l) => !is(root, space)(l));
  if (on) {
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(folder(id), "model.glb"), `${file}.part`);
    renameSync(`${file}.part`, file);
    c.links.push({ root, space, version: c.model!.version });
    const skill = join(root, "skills", SKILL);
    if (!existsSync(skill)) {
      mkdirSync(join(root, "skills"), { recursive: true });
      copyFileSync(OWN, skill);
    }
    if (c.kind !== "still") void choices(dir, c.kind);
  } else if (ours) rmSync(file, { force: true });
  save(c);
  if (existsSync(dir)) list(root, space, dir);
}
