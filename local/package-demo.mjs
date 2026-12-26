import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Only stage the compiled static demo. Never upload the workspace or a local database.
const root = "dist-demo/noodle-house-demo";
const dist = join(root, "dist");
const files = readdirSync(dist, { recursive: true, withFileTypes: true });
if (!files.some((f) => f.name.endsWith(".wasm")))
  throw Error("Missing demo database");
for (const file of files) {
  if (file.isDirectory()) continue;
  if (!/\.(js|css|html|webp|woff2|wasm|data)$/.test(file.name))
    throw Error("Unexpected demo asset: " + file.name);
  if (!/\.(js|html)$/.test(file.name)) continue;
  const source = readFileSync(join(file.parentPath, file.name), "utf8");
  if (
    /sb_(publishable|secret)_|https:\/\/[a-z0-9]{20}\.supabase\.co|\/__example/.test(
      source,
    )
  )
    throw Error("Demo must be isolated from live and local servers");
}
const config = {
  framework: null,
  buildCommand: null,
  installCommand: null,
  outputDirectory: "dist",
  headers: JSON.parse(readFileSync("vercel.json", "utf8")).headers,
};
writeFileSync(join(root, "vercel.json"), JSON.stringify(config, null, 2));
console.log("Verified static browser demo in " + root);
