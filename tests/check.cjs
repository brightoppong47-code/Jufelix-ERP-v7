const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
function files(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.name === "node_modules" || e.name === ".git"
        ? []
        : e.isDirectory()
          ? files(path.join(dir, e.name))
          : [path.join(dir, e.name)],
    );
}
let count = 0;
for (const file of files(root)) {
  if (file.endsWith(".js") || file.endsWith(".cjs")) {
    execFileSync(process.execPath, ["--check", file]);
    count++;
  }
  if (file.endsWith(".html")) {
    const text = fs.readFileSync(file, "utf8");
    for (const [, url] of text.matchAll(
      /(?:src|href)\s*=\s*["']([^"']+)["']/g,
    )) {
      if (/^(https?:|data:|#|mailto:|tel:)/.test(url)) continue;
      const local = url.split(/[?#]/)[0];
      if (!local) continue;
      assert.ok(
        fs.existsSync(path.resolve(path.dirname(file), local)),
        file + " missing " + local,
      );
    }
  }
}
console.log(
  "Syntax and local asset references passed (" + count + " JavaScript files).",
);
