import { cpSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, "../dist");
const root = path.resolve(here, "../..");
for (const name of ["index.html", "CNAME", "sw.js", "manifest.webmanifest", "logo.svg", "favicon-32.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"]) {
  cpSync(path.join(dist, name), path.join(root, name));
}
