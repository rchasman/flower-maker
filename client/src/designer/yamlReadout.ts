export interface YamlRow {
  path: string;
  parent: string;
  text: string;
}

// A display lexer, not a YAML parser. Only completed scalar lines become notes.
export function outlineYaml(
  source: string,
  complete: boolean,
): Map<string, YamlRow> {
  const rows = new Map<string, YamlRow>();
  const stack = [{ indent: -1, path: "", name: "", items: 0, item: false }];
  let scalarIndent: number | undefined;
  const lines = source.split("\n");
  if (!complete) lines.pop();
  for (const line of lines) {
    let text = line.trim();
    if (!text || text.startsWith("#")) continue;
    let indent = line.search(/\S/);
    if (scalarIndent !== undefined && indent > scalarIndent) continue;
    scalarIndent = undefined;
    const dash = /^-(?:\s+|$)/.exec(text);
    let parent = stack.at(-1)!;
    // A sequence can start in the same column as its owning key.
    while (
      parent.indent > indent ||
      (parent.indent === indent && (!dash || parent.item))
    ) {
      stack.pop();
      parent = stack.at(-1)!;
    }
    if (dash) {
      const index = parent.items++;
      const path = parent.path ? `${parent.path}.${index}` : String(index);
      const name = `${parent.name}[${index}]`;
      parent = { indent, path, name, items: 0, item: true };
      stack.push(parent);
      indent += dash[0].length;
      text = text.slice(dash[0].length);
    }
    const pair = /^([^:]+):(?:\s+|$)(.*)$/.exec(text);
    const value = pair?.[2] ?? text;
    if (/^[|>][+\d-]*(?:\s|$)/.test(value)) {
      scalarIndent = pair ? indent : parent.indent;
      continue;
    }
    if (!pair) {
      if (dash && text)
        rows.set(parent.path, {
          path: parent.path,
          parent: stack.at(-2)!.name,
          text: `- ${text}`,
        });
      continue;
    }
    const name = pair[1]!;
    const path = parent.path ? `${parent.path}.${name}` : name;
    if (!value || value.startsWith("#"))
      stack.push({ indent, path, name, items: 0, item: false });
    else rows.set(path, { path, parent: parent.name, text });
  }
  return rows;
}

export interface DisplayRow {
  id: number;
  text: string;
  header: boolean;
  fresh: boolean;
}

function titleOf(row?: YamlRow) {
  const value = row?.text.slice(5).trim() ?? "";
  if (value.startsWith("'") && value.endsWith("'"))
    return value.slice(1, -1).replaceAll("''", "'");
  if (value.startsWith('"') && value.endsWith('"'))
    return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
  return value;
}

interface Note extends DisplayRow {
  path: string;
  parent: string;
  heading?: DisplayRow;
}

const WINDOW_ROWS = 16;

export class YamlReadout {
  title = "";
  rows: readonly DisplayRow[] = [];
  private source = new Map<string, YamlRow>();
  private queue = new Set<string>();
  private visible: Note[] = [];
  private serial = 0;
  private changed = false;
  private lastEmit?: number;

  ingest(source: string, complete: boolean) {
    const next = outlineYaml(source, complete);
    const title = titleOf(next.get("name"));
    this.changed ||= title !== this.title;
    this.title = title;
    for (const path of this.queue) if (!next.has(path)) this.queue.delete(path);
    if (!this.queue.size) this.lastEmit = undefined;
    for (const [path, row] of next) {
      if (path === "name" || path === "species" || path.startsWith("taxonomy."))
        continue;
      if (row.text !== this.source.get(path)?.text) this.queue.add(path);
    }
    this.source = next;
    if (this.visible.some(row => !next.has(row.path))) {
      this.visible = this.visible.filter(row => next.has(row.path));
      this.window();
    }
  }

  private window() {
    const rows: DisplayRow[] = [];
    // Keep one extra line for a clipped group's heading.
    let start = this.visible.length;
    while (start && rows.length < WINDOW_ROWS) {
      const note = this.visible[--start]!;
      rows.unshift(note);
      if (
        note.heading &&
        (rows.length === WINDOW_ROWS ||
          note.parent !== this.visible[start - 1]?.parent)
      )
        rows.unshift(note.heading);
    }
    this.rows = rows;
    this.visible.splice(0, start);
    this.changed = true;
  }

  step(now: number, flush: boolean): boolean {
    for (const path of this.queue) {
      if (!flush) {
        if (this.lastEmit === undefined || now - this.lastEmit > 250)
          this.lastEmit = now;
        if (
          now - this.lastEmit <
          Math.max(16, Math.min(60, 700 / this.queue.size))
        )
          break;
      }
      this.lastEmit = now;
      this.queue.delete(path);
      const { parent, text } = this.source.get(path)!;
      const index = this.visible.findIndex(row => row.path === path);
      const previous = this.visible.at(index);
      const note: Note = {
        id: ++this.serial,
        path,
        parent,
        text: `  ${text}`,
        header: false,
        fresh: true,
      };
      // An append (index -1) can share the last group's heading. An edit keeps its own.
      if (parent)
        note.heading =
          previous?.parent === parent
            ? previous.heading
            : {
                id: ++this.serial,
                text: `${parent}:`,
                header: true,
                fresh: false,
              };
      if (index < 0) this.visible.push(note);
      else this.visible[index] = note;
      this.window();
      if (!flush) break;
    }
    const changed = this.changed;
    this.changed = false;
    return changed;
  }
}
