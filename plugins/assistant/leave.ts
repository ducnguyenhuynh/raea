// What the assistant does, in words for somebody who doesn't know raea's commands, and whether it may do that by itself.
// Only what's here is let through; a tool or a command that isn't, as one a newer raea or Claude may have, is asked about.
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

const last = (a: unknown) => basename(`${a ?? ""}`) || "dự án",
  /** raea's commands that only look, or that `raea undo` takes back */
  COMMANDS: Record<string, string | ((args: string[]) => string)> = {
    help: "Xem lại cách dùng raea",
    brief: "Đọc yêu cầu của dự án",
    render: (a) =>
      a.includes("--at")
        ? "Vẽ thử một hình"
        : `Dựng video ${last(a.find((f) => /\.mp4$/.test(f)))}`,
    check: "Kiểm tra cảnh có lỗi không",
    add: (a) => `Đưa ${last(a[0])} vào dự án`,
    find: "Tìm trong lời nói và hình",
    fix: "Sửa chữ trong lời nói",
    keep: "Chọn đoạn đưa vào phim",
    remove: "Bỏ một đoạn khỏi phim",
    restore: "Đưa lại đoạn đã bỏ",
    move: "Đổi thứ tự các đoạn",
    split: "Tách một đoạn làm hai",
    replace: "Thay một đoạn bằng bản quay khác",
    picture: "Chỉnh hình lệch so với tiếng",
    use: (a) => `Bật tự động ${last(a[0])}`,
    undo: "Hoàn tác",
    cut: "Xem bản cắt hiện tại",
    videos: "Xem các video đã dựng",
    why: "Xem đoạn này từ đâu ra",
    log: "Xem lại những gì đã làm",
    back: "Quay về bản của một video trước",
    note: "Ghi chú vào video",
    answer: "Trả lời ghi chú",
    made: (a) => `Nộp ${last(a[0])}`,
    stage: "Xem dự án đang tới bước nào",
    trial: "Xem kết quả thử nghiệm",
    alike: "Tìm bài tương tự",
  },
  /** what raea's scenes and notes are written in */
  WRITES = /^\.(tsx?|m?js|json|md|css|svg|txt|srt|vtt)$/,
  TOOLS: Record<string, (i: any) => string> = {
    Read: (i) => `Đọc ${last(i.file_path)}`,
    Glob: () => "Tìm file",
    Grep: () => "Tìm trong các file",
    Write: (i) => `Viết ${last(i.file_path)}`,
    Edit: (i) => `Sửa ${last(i.file_path)}`,
    mcp__raea__where: () => "Xem có những dự án nào",
    mcp__raea__look: (i) => `Xem hình ở ${i.at || "0:00"} của ${last(i.file ?? "scene.tsx")}`,
    mcp__page__show: (i) => `Mở ${last(i.folder)} cho bạn xem`,
  },
  own = (of: object, k: string) => Object.hasOwn(of, k);

export function does(tool: string, input: any): string {
  if (tool === "mcp__raea__run") {
    const [command = "", ...args] = Array.isArray(input?.line) ? input.line.map(String) : [],
      is = own(COMMANDS, command) ? COMMANDS[command] : `Chạy lệnh raea ${command}`;
    return typeof is === "string" ? is : is(args);
  }
  return own(TOOLS, tool) ? TOOLS[tool](input ?? {}) : `Dùng ${tool.replace(/^mcp__/, "")}`;
}
/** Whether a file is really in a folder, wherever its links lead. */
function inside(root: string, file: string): boolean {
  let d = resolve(root, file);
  while (!existsSync(d)) d = dirname(d);
  return `${realpathSync(d)}${sep}`.startsWith(`${realpathSync(root)}${sep}`);
}
/** Whether it may without asking, or what a person is asked. */
export function leave(
  tool: string,
  input: any,
  root: string,
): true | { text: string; about?: string } {
  if (tool === "Write" || tool === "Edit") {
    const file = `${input?.file_path ?? ""}`,
      hidden = resolve(root, file).slice(resolve(root).length).includes(`${sep}.`);
    if (inside(root, file) && WRITES.test(extname(file)) && !hidden) return true;
    return {
      text: `Cho trợ lý ghi file ${last(file)}?`,
      about: inside(root, file) ? relative(root, resolve(root, file)) : file,
    };
  }
  if (tool === "mcp__raea__run") {
    const [command = "", ...args] = Array.isArray(input?.line) ? input.line.map(String) : [];
    if (own(COMMANDS, command)) return true;
    return {
      text:
        command === "step"
          ? "Chuyển dự án sang bước tiếp theo?"
          : `Cho trợ lý chạy lệnh raea ${command}?`,
      about: `${join(`${input?.folder ?? ""}`)}: raea ${[command, ...args].join(" ")}`,
    };
  }
  if (own(TOOLS, tool)) return true;
  return { text: `Cho trợ lý dùng ${tool}?`, about: JSON.stringify(input ?? {}).slice(0, 400) };
}
