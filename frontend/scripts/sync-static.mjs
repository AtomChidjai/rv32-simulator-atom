import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "../out");
const targetDir = path.resolve(__dirname, "../../gui/static");

if (!fs.existsSync(outDir)) {
  console.error(`Expected Next.js export directory not found: ${outDir}`);
  process.exit(1);
}

fs.rmSync(targetDir, { recursive: true, force: true });
fs.cpSync(outDir, targetDir, { recursive: true });
console.log(`Synced static export: ${outDir} -> ${targetDir}`);
