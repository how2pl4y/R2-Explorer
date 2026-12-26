// @ts-ignore
const fs = require("node:fs");
const path = require("node:path");

const WORKERS_CI = process.env.WORKERS_CI;
let R2EXPLORER_WORKER_NAME = process.env.R2EXPLORER_WORKER_NAME;
const R2EXPLORER_BUCKETS = process.env.R2EXPLORER_BUCKETS;
const R2EXPLORER_CONFIG = process.env.R2EXPLORER_CONFIG;
const R2EXPLORER_DOMAIN = process.env.R2EXPLORER_DOMAIN;


let baseDir = __dirname;
const repoRoot = path.resolve(__dirname, "../..");
if (WORKERS_CI === "1") {
	baseDir = repoRoot;
	R2EXPLORER_WORKER_NAME = R2EXPLORER_WORKER_NAME || "r2-explorer";
}

if (!R2EXPLORER_WORKER_NAME) {
	console.error("R2EXPLORER_WORKER_NAME variable is required to continue!");
	process.exit(1);
}

if (!R2EXPLORER_BUCKETS) {
	console.error("R2EXPLORER_BUCKETS variable is required to continue!");
	process.exit(1);
}

if (!R2EXPLORER_CONFIG) {
	console.error("R2EXPLORER_CONFIG variable is required to continue!");
	process.exit(1);
}

if (!R2EXPLORER_DOMAIN) {
	console.error("R2EXPLORER_DOMAIN is required for 1017K.");
	process.exit(1);
}

if (/\b(?:basicAuth|cfAccessTeamName)\b/.test(R2EXPLORER_CONFIG)) {
	console.error("Remove legacy login settings from R2EXPLORER_CONFIG.");
	process.exit(1);
}

const relative = (file) => path.relative(baseDir, path.join(repoRoot, file)).split(path.sep).join("/");
const workerImport = path.relative(path.join(baseDir, "src"), path.join(repoRoot, "packages/worker/src/index")).split(path.sep).join("/");
let wranglerConfig = `
name = "${R2EXPLORER_WORKER_NAME}"
compatibility_date = "2024-11-06"
main = "src/index.ts"
assets = { directory = "${relative("packages/dashboard/dist/spa")}", binding = "ASSETS", html_handling = "auto-trailing-slash", not_found_handling = "single-page-application", run_worker_first = true }
`;

wranglerConfig += `
workers_dev = false
routes = [
  { pattern = "${R2EXPLORER_DOMAIN}", custom_domain = true }
]
`;

wranglerConfig += `
preview_urls = false
keep_vars = true

[vars]
APP_ID = "r2-explorer"
APP_ORIGIN = "https://${R2EXPLORER_DOMAIN}"
AUTH_ORIGIN = "https://key.10171017.xyz"

[[services]]
binding = "AUTH"
service = "1017-key"
entrypoint = "AuthService"
`;

for (const rawBucket of R2EXPLORER_BUCKETS.split("\n")) {
  const bucket = rawBucket.trim();
  if (!bucket) continue; // skip empty lines
  const split = bucket.split(":");
  if (split.length !== 2 && split.length !== 3) {
    console.error("R2EXPLORER_BUCKETS is not set correctly!");
    console.error(`"${bucket}" is not in the correct format => ALIAS:BUCKET_NAME[:JURISDICTION]`);
    process.exit(1);
  }

  const [alias, bucketName, jurisdiction] = split;

  wranglerConfig += `
[[r2_buckets]]
binding = '${alias}'
bucket_name = '${bucketName}'
preview_bucket_name = '${bucketName}'
`;
  if (jurisdiction) {
    wranglerConfig += `jurisdiction = '${jurisdiction}'
`;
  }
}

fs.writeFileSync(`${baseDir}/wrangler.toml`, wranglerConfig);

if (!fs.existsSync(`${baseDir}/src/`)) {
	fs.mkdirSync(`${baseDir}/src/`);
}

fs.writeFileSync(
	`${baseDir}/src/index.ts`,
	`
import { R2Explorer } from "${workerImport.startsWith(".") ? workerImport : "./" + workerImport}";

export default R2Explorer({ ...(${R2EXPLORER_CONFIG}), auth1017k: true });
`,
);
