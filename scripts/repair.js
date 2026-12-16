import { execFileSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  renameSync,
  copyFileSync,
  constants,
  globSync,
} from "node:fs";
import { constants as zlib, zstdCompressSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";

// Run only on a stopped DSH profile. Preserve original bytes of all other lines.
export function repair(file, apply = false) {
  const bytes = readFileSync(file),
    source = execFileSync("zstd", ["-dc"], {
      input: bytes,
      maxBuffer: 512 * 1024 * 1024,
    }).toString();
  let count = 0;
  const lines = source.split("\n").map((line) => {
    if (!line) return line;
    const event = JSON.parse(line);
    if (!["ade/bound", "ade/link", "ade/permissions"].includes(event.type))
      return line;
    count++;
    const changed = JSON.stringify({
      ...event,
      type: "plugin:dsh-" + event.type,
      ignorable: true,
    });
    const { ignorable, type, ...check } = JSON.parse(changed);
    if (!isDeepStrictEqual({ ...check, type: event.type }, event))
      throw Error("Cannot convert record losslessly");
    return changed;
  });
  if (count && apply) {
    const compress = (b) =>
      zstdCompressSync(b, { params: { [zlib.ZSTD_c_checksumFlag]: 1 } });
    const output = Buffer.concat([
      compress(Buffer.from(lines[0] + "\n")),
      compress(Buffer.from(lines.slice(1).join("\n"))),
    ]);
    if (
      execFileSync("zstd", ["-dc"], {
        input: output,
        maxBuffer: 512 * 1024 * 1024,
      }).toString() !== lines.join("\n")
    )
      throw Error("Archive mismatch");
    const backup = file + ".pre-ade-05",
      tmp = file + ".ade-tmp";
    copyFileSync(file, backup, constants.COPYFILE_EXCL);
    writeFileSync(tmp, output, { flag: "wx", mode: 0o600 });
    if (!bytes.equals(readFileSync(file)))
      throw Error("Session changed during repair");
    renameSync(tmp, file);
  }
  return count;
}
if (import.meta.main) {
  const root = process.argv[2];
  if (!root || root.startsWith("-"))
    throw Error("Pass the stopped DSH home directory");
  for (const f of globSync(
    join(root, "sessions", "*", "*", "session.v4.jsonl.zstd"),
  )) {
    const n = repair(f, process.argv[3] === "--apply");
    if (n) console.log(f, n);
  }
}
