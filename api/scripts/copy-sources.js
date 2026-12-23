// Copies the versioned source data the Function reads at runtime into api/data,
// so the deployed package carries exactly the files committed under /sources.
const fs = require("node:fs");
const path = require("node:path");
const src = path.join(__dirname, "..", "..", "sources");
const dest = path.join(__dirname, "..", "data");
fs.mkdirSync(dest, { recursive: true });
for (const f of fs.readdirSync(src).filter((f) => f.endsWith(".csv"))) {
  fs.copyFileSync(path.join(src, f), path.join(dest, f));
  console.log(`copied ${f}`);
}
