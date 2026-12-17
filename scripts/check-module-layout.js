// Fails when a module in app/modules/ lacks the layout app/modules/README.md
// describes: its implementation in lib/, and at least one test in tests/.
// Usage: node scripts/check-module-layout.js

import { readdirSync } from "node:fs";
import { join } from "node:path";

const MODULES = "app/modules";

const subfolders = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

const hasTest = (dir) =>
  readdirSync(dir, { recursive: true }).some((file) =>
    /\.test\.tsx?$/.test(String(file))
  );

const problems = subfolders(MODULES).flatMap((name) => {
  const dir = join(MODULES, name);
  const folders = subfolders(dir);
  return [
    folders.includes("lib") ? null : `${dir}: no lib/ folder`,
    folders.includes("tests") && hasTest(join(dir, "tests"))
      ? null
      : `${dir}: no test in tests/`,
  ].filter(Boolean);
});

if (problems.length > 0) {
  console.error("Modules missing their layout:\n");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error(`
Each module keeps its implementation in lib/, taking \`db\` as an argument,
and tests it through its entry points in tests/. Copy app/modules/example/.
See app/modules/README.md.`);
  process.exit(1);
}
