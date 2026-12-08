// Fails if any word from a private list appears in the repository's files or in the built
// site. The list is `.scrub-terms`, one term per line, and is never committed: the words in
// it are exactly the ones that must not be here. Without the file the check is skipped.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const listFile = path.join(root, ".scrub-terms");
if (!existsSync(listFile)) {
  console.log("scrub: no .scrub-terms file, skipped");
  process.exit(0);
}
const terms = readFileSync(listFile, "utf8")
  .split("\n")
  .map((t, i) => ({ term: t.trim().toLowerCase(), line: i + 1 }))
  .filter(({ term }) => term && !term.startsWith("#"));

const SKIP = new Set(["node_modules", ".git", ".wrangler", "test-results", "playwright-report"]);
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name === ".scrub-terms") return [];
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

let files = walk(root);
try {
  // Inside a git repository, also cover every message in the history.
  const log = execFileSync("git", ["log", "--all", "--format=%B%an%ae"], {
    cwd: root,
    stdio: ["ignore", "pipe", "ignore"],
  });
  files = [...files, { name: "git history", data: log }];
} catch {
  // Not a repository yet.
}

let hits = 0;
for (const file of files) {
  const name = typeof file === "string" ? path.relative(root, file) : file.name;
  // latin1 keeps every byte, so text inside images and other binary files is searched too.
  const data = (typeof file === "string" ? readFileSync(file) : file.data)
    .toString("latin1")
    .toLowerCase();
  for (const { term, line } of terms) {
    if (data.includes(term) || name.toLowerCase().includes(term)) {
      // Name the line of the list, not the word, so this output is safe to paste anywhere.
      console.error(`scrub: term on line ${line} of .scrub-terms found in ${name}`);
      hits += 1;
    }
  }
}
if (hits > 0) process.exit(1);
console.log(`scrub: ${files.length} files clean of ${terms.length} terms`);
