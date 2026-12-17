// Fails when .oxlintrc.json exempts a file from a rule it did not exempt at
// the merge base with origin/main (BASE overrides it). An exemption list only
// shrinks: a file split out of an exempted one does not inherit its
// exemptions, it gets fixed. Usage: node scripts/check-lint-exemptions.js

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const CONFIG = ".oxlintrc.json";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

// The config is JSON with whole-line `//` comments.
const parse = (text) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));

// "rule\u0000file" for every file an override turns a rule off for.
const exemptions = (config) =>
  new Set(
    (config.overrides ?? []).flatMap(({ files = [], rules = {} }) =>
      Object.entries(rules)
        .filter(([, setting]) => setting === "off")
        .flatMap(([rule]) => files.map((file) => `${rule}\u0000${file}`))
    )
  );

const base = git(
  "merge-base",
  process.env.BASE ?? "origin/main",
  "HEAD"
).trim();
const before = exemptions(parse(git("show", `${base}:${CONFIG}`)));
const after = exemptions(parse(readFileSync(CONFIG, "utf8")));
const added = [...after].filter((entry) => !before.has(entry));

if (added.length > 0) {
  console.error(`${CONFIG} adds lint exemptions:\n`);
  for (const entry of added) {
    const [rule, file] = entry.split("\u0000");
    console.error(`  ${rule}: ${file}`);
  }
  console.error(`
Exemption lists only shrink. Fix the code instead: split the long function or
file until the rule passes. A file split out of an exempted file does not
inherit the exemption.`);
  process.exit(1);
}
