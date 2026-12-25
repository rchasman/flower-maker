import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const pkg = join(root, "blood/botanical");
const artifact = join(root, "client/src/botanical/wasm/botanical_blood");

export function bloodHashes() {
  const sources = createHash("sha256");
  const files = new Bun.Glob("src/**/*.blood").scanSync({ cwd: pkg });
  for (const path of ["package.blood", ...files].sort()) {
    sources
      .update(path)
      .update("\0")
      .update(readFileSync(join(pkg, path)))
      .update("\0");
  }
  return {
    sourceSha256: sources.digest("hex"),
    wasmSha256: createHash("sha256")
      .update(readFileSync(`${artifact}.wasm`))
      .digest("hex"),
  };
}

if (import.meta.main) {
  const version = await Bun.$`blood --version`.quiet();
  const stamp = { ...bloodHashes(), bloodVersion: version.text().trim() };
  writeFileSync(`${artifact}.json`, `${JSON.stringify(stamp, null, 2)}\n`);
}
