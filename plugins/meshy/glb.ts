// What's inside a .glb, and clips of one put into another with the same bones: Meshy gives each set of moves as a whole
// model, so without this one move more would mean paying for all of them again.
type Glb = { is: any; bin: Uint8Array };
const pad = (n: number) => (4 - (n % 4)) % 4;
function open(b: Uint8Array): Glb {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 20 || v.getUint32(0, true) !== 0x46546c67 || v.getUint32(8, true) !== b.length)
    throw new Error("file model Meshy đưa bị thiếu hoặc không phải .glb");
  const n = v.getUint32(12, true),
    at = 20 + n;
  return {
    is: JSON.parse(new TextDecoder().decode(b.subarray(20, at))),
    bin: b.length > at + 8 ? b.subarray(at + 8, at + 8 + v.getUint32(at, true)) : new Uint8Array(0),
  };
}
function close({ is, bin }: Glb): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(is)),
    a = text.length + pad(text.length),
    b = bin.length + pad(bin.length),
    out = new Uint8Array(28 + a + b),
    v = new DataView(out.buffer);
  for (const [i, n] of [0x46546c67, 2, out.length, a, 0x4e4f534a].entries())
    v.setUint32(i * 4, n, true);
  out.fill(0x20, 20, 20 + a);
  out.set(text, 20);
  v.setUint32(20 + a, b, true);
  v.setUint32(24 + a, 0x004e4942, true);
  out.set(bin, 28 + a);
  return out;
}

/** Its clips by the names a scene plays them by, and how heavy it is. */
export function inside(b: Uint8Array) {
  const { is } = open(b),
    of = (n?: number) => (n === undefined ? undefined : is.accessors?.[n]);
  return {
    clips: (is.animations ?? []).map((a: any, i: number) => ({
      name: a.name ?? `animation_${i}`, // as three.js calls one with no name
      seconds: Math.max(0, ...a.samplers.map((s: any) => of(s.input)?.max?.[0] ?? 0)),
    })) as { name: string; seconds: number }[],
    /** its bones, by the names a scene turns them by */
    joints: ((is.skins?.[0]?.joints ?? []) as number[]).map((n) => `${is.nodes[n].name}`),
    triangles: (is.meshes ?? [])
      .flatMap((m: any) => m.primitives)
      .reduce(
        (n: number, p: any) =>
          n + Math.floor((of(p.indices ?? p.attributes.POSITION)?.count ?? 0) / 3),
        0,
      ) as number,
  };
}

/** The bones aren't the same ones: a clip of the one would bend the other out of shape. */
export class Unlike extends Error {}
/** `a` with the clips of `b` after its own, called `as` if that's said. Throws Unlike rather than guess. */
export function joined(a: Uint8Array, b: Uint8Array, as?: string): Uint8Array {
  const to = open(a),
    from = open(b),
    parts: Uint8Array[] = [to.bin, new Uint8Array(pad(to.bin.length))],
    views = new Map<number, number>(),
    accessors = new Map<number, number>();
  let size = to.bin.length + pad(to.bin.length);
  const parent = (g: Glb, n: number) =>
      g.is.nodes[(g.is.nodes as any[]).findIndex((x) => x.children?.includes(n))]?.name,
    only = (g: Glb, name: string) => {
      const all = (g.is.nodes as any[]).flatMap((x, i) => (x.name === name ? [i] : []));
      return all.length === 1 ? all[0] : undefined;
    },
    near = (x: number[] = [], y: number[] = []) =>
      x.length === y.length && x.every((n, i) => Math.abs(n - y[i]) < 1e-3 * (1 + Math.abs(n))),
    REST: Record<string, number[]> = {
      translation: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    };
  const moved = new Set<string>();
  const bone = (n: number, path: string) => {
    const name = from.is.nodes[n]?.name,
      i = name === undefined || only(from, name) === undefined ? undefined : only(to, name);
    if (i === undefined || parent(from, n) !== parent(to, i)) throw new Unlike(`${name}`);
    moved.add(`${i} ${path}`);
    return i;
  };
  const view = (n: number) => {
    const v = from.is.bufferViews[n];
    if (v.buffer || v.extensions) throw new Unlike("nén");
    if (!views.has(n)) {
      const bytes = from.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
      views.set(n, to.is.bufferViews.push({ ...v, byteOffset: size }) - 1);
      parts.push(bytes, new Uint8Array(pad(bytes.length)));
      size += bytes.length + pad(bytes.length);
    }
    return views.get(n)!;
  };
  const accessor = (n: number) => {
    const x = from.is.accessors[n];
    if (x.sparse || x.bufferView === undefined) throw new Unlike("nén");
    if (!accessors.has(n))
      accessors.set(n, to.is.accessors.push({ ...x, bufferView: view(x.bufferView) }) - 1);
    return accessors.get(n)!;
  };
  to.is.animations ??= [];
  const names = new Set(to.is.animations.map((x: any) => x.name)),
    pairs: [number, number][] = [];
  for (const [i, clip] of (from.is.animations ?? []).entries()) {
    const own = as ?? clip.name ?? `animation_${i}`;
    let name = own;
    for (let k = 2; names.has(name); k++) name = `${own} ${k}`;
    names.add(name);
    to.is.animations.push({
      name,
      channels: clip.channels
        .filter((c: any) => c.target.node !== undefined)
        .map((c: any) => {
          const node = bone(c.target.node, c.target.path);
          pairs.push([node, c.target.node]);
          return { ...c, target: { ...c.target, node } };
        }),
      samplers: clip.samplers.map((s: any) => ({
        ...s,
        input: accessor(s.input),
        output: accessor(s.output),
      })),
    });
  }
  // what a clip leaves as it is has to be the same in both
  for (const [i, n] of pairs)
    for (const [path, rest] of Object.entries(REST))
      if (
        !moved.has(`${i} ${path}`) &&
        !near(to.is.nodes[i][path] ?? rest, from.is.nodes[n][path] ?? rest)
      )
        throw new Unlike(to.is.nodes[i].name);
  to.is.buffers = [{ ...to.is.buffers?.[0], byteLength: size }];
  const bin = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    bin.set(p, at);
    at += p.length;
  }
  return close({ is: to.is, bin });
}
