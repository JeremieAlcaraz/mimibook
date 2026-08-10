import { readFile } from "node:fs/promises";

const bundleUrl = new URL("../../_legacy/chat-client.js", import.meta.url);
const metadataUrl = new URL("../dist/meta/client-meta.json", import.meta.url);
const [bundle, metadataText] = await Promise.all([
  readFile(bundleUrl, "utf8"),
  readFile(metadataUrl, "utf8"),
]);
const metadata = JSON.parse(metadataText);
const inputPaths = Object.keys(metadata.inputs ?? {});

const forbiddenBundlePatterns = [
  [/_authToken/i, "registry credential key"],
  [/GITEA_NPM_TOKEN/i, "registry token environment name"],
  [/OPENAI_API_KEY/i, "provider token environment name"],
  [/dandelion\.tailnet-example\.ts\.net:3000\/api\/packages/i, "private registry URL"],
  [/process\.env/i, "Node environment access"],
];

const failures = [];
if (bundle.length < 1_000) failures.push("browser bundle is unexpectedly small");
if (!bundle.includes("pdfReviewChatClient")) failures.push("browser global is missing");
if (!bundle.includes("createPdfReviewChat")) failures.push("PDF Review chat factory is missing");
for (const [pattern, label] of forbiddenBundlePatterns) {
  if (pattern.test(bundle)) failures.push(`bundle contains ${label}`);
}
if (inputPaths.some((path) => /(^|\/)react(\/|$)/i.test(path))) {
  failures.push("React was included in the browser dependency graph");
}
if (inputPaths.some((path) => path.startsWith("node:"))) {
  failures.push("a Node built-in was included in the browser dependency graph");
}

if (failures.length) {
  console.error(`FAIL browser bundle check: ${failures.join("; ")}`);
  process.exit(1);
}

console.log(`PASS browser bundle check (${bundle.length} bytes, ${inputPaths.length} inputs, no secrets or React)`);
