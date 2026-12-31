// What the assistant writes, as it's shown: paragraphs, lists, bold, code and links. Everything becomes text or an element
// made here, so nothing it writes can be anything else.
const LINK = /^https?:\/\/[^\s<>"]+$/,
  INSIDE =
    /(`+)(.+?)\1|\*\*(.+?)\*\*|(?<![\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>")]*[^\s<>").,;:!?])/;

const make = (tag, ...inside) => {
  const e = document.createElement(tag);
  e.append(...inside);
  return e;
};
function line(text) {
  const out = [];
  for (let left = text; left; ) {
    const m = INSIDE.exec(left);
    if (!m) {
      out.push(left);
      break;
    }
    const [all, , code, bold, slant, name, to, bare] = m,
      url = to ?? bare;
    if (m.index) out.push(left.slice(0, m.index));
    if (code !== undefined) out.push(make("code", code.trim() || code));
    else if (bold !== undefined) out.push(make("b", ...line(bold)));
    else if (slant !== undefined) out.push(make("em", ...line(slant)));
    else if (LINK.test(url)) {
      const a = make("a", name ?? bare);
      a.href = url;
      a.target = "_blank";
      a.rel = "noreferrer";
      out.push(a);
    } else out.push(name); // somewhere on this computer, or nowhere
    left = left.slice(m.index + all.length);
  }
  return out;
}
const ITEM = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;
/** The elements a text is shown as. */
export function words(text) {
  const lines = text.replace(/\r/g, "").split("\n"),
    out = [];
  for (let n = 0; n < lines.length; ) {
    const l = lines[n],
      fence = /^\s*(```+|~~~+)/.exec(l)?.[1];
    if (fence) {
      const from = ++n;
      while (n < lines.length && !lines[n].trim().startsWith(fence)) n++;
      out.push(make("pre", make("code", lines.slice(from, n++).join("\n"))));
    } else if (ITEM.test(l)) {
      const [, , mark] = ITEM.exec(l),
        list = make(/\d/.test(mark) ? "ol" : "ul");
      if (/\d/.test(mark)) list.start = Number.parseInt(mark, 10);
      for (let is; n < lines.length && (is = ITEM.exec(lines[n])); n++) {
        const item = make("li", ...line(is[3]));
        if (is[1].length > 1) item.dataset.in = "";
        // a line under it that's set in is more of it
        while (n + 1 < lines.length && /^\s{2,}\S/.test(lines[n + 1]) && !ITEM.test(lines[n + 1]))
          item.append(" ", ...line(lines[++n].trim()));
        list.append(item);
      }
      out.push(list);
    } else if (!l.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) n++;
    else {
      const head = /^#{1,6}\s+(.*)$/.exec(l);
      if (head) {
        out.push(make("p", make("b", ...line(head[1]))));
        n++;
        continue;
      }
      const p = make("p");
      for (; n < lines.length && lines[n].trim() && !ITEM.test(lines[n]); n++) {
        if (/^(#{1,6}\s|\s*(```|~~~))/.test(lines[n])) break;
        if (p.childNodes.length) p.append(make("br"));
        p.append(...line(lines[n].replace(/^>\s?/, "")));
      }
      out.push(p);
    }
  }
  return out;
}
