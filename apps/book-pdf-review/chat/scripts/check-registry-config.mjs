import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const npmrcUrl = process.env.PDF_REVIEW_NPMRC
  ? pathToFileURL(resolve(process.env.PDF_REVIEW_NPMRC))
  : new URL("../.npmrc", import.meta.url);
const npmrc = await readFile(npmrcUrl, "utf8");
const expectedRegistry =
  "@jeremie:registry=http://host.tailnet.example:3000/api/packages/jeremiealcaraz/npm/";
const forbidden = [/_authToken/i, /password\s*=/i, /username\s*=/i, /GITEA_.*TOKEN/i];

const failures = [];
if (!npmrc.split(/\r?\n/).includes(expectedRegistry)) {
  failures.push("the @jeremie registry URL is missing or changed");
}
for (const pattern of forbidden) {
  if (pattern.test(npmrc)) failures.push(`project .npmrc contains forbidden credential material (${pattern})`);
}

if (failures.length) {
  console.error(`FAIL registry config check: ${failures.join("; ")}`);
  process.exit(1);
}

console.log("PASS registry config check (public read URL only, no credentials)");
