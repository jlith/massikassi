// Creates api/local.settings.json from the committed example if it doesn't exist yet.
// The real file is gitignored because in Azure-connected setups it can hold secrets.
import { copyFileSync, existsSync } from "node:fs";

const target = new URL("../api/local.settings.json", import.meta.url);
const example = new URL("../api/local.settings.example.json", import.meta.url);

if (!existsSync(target)) {
  copyFileSync(example, target);
  console.log("Created api/local.settings.json from api/local.settings.example.json");
}
