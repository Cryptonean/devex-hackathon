import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// A small JSON file rewritten whole on each change (temp file + rename, so a
// crash never leaves half a file), readable by the server's user only. Writes
// are synchronous: a change is on disk before anything acts on it, so a
// restart never hands out the same wallet account twice.

export class JsonFile<T> {
  constructor(readonly path: string) {}

  read(fallback: T): T {
    return existsSync(this.path) ? (JSON.parse(readFileSync(this.path, "utf8")) as T) : fallback;
  }

  write(value: T): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
