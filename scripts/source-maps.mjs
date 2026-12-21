// Moves the build's source maps out of dist, which ships in the app, into source-maps/, beside a copy of the
// JavaScript they describe: release.yml uploads that folder to errors.laibe.cc.
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

const built = "dist";
const kept = "source-maps";

rmSync(kept, { recursive: true, force: true });
mkdirSync(kept);
const maps = readdirSync(built, { recursive: true }).filter((file) => file.endsWith(".map"));
for (const map of maps) {
  const from = join(built, map);
  const script = from.slice(0, -".map".length);
  if (existsSync(script)) copyFileSync(script, join(kept, basename(script)));
  renameSync(from, join(kept, basename(from)));
}
if (maps.length === 0) throw new Error(`${built} has no source maps`);
