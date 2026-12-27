/** Start the production app, run one test against it, stop it again: node harness/with-app.mjs harness/last.mjs [arguments] */
import { spawn } from "node:child_process";
import path from "node:path";
const app = path.resolve("../frontend"), server = spawn(process.execPath, [path.join(app, "node_modules/next/dist/bin/next"), "start", "-p", "3001"], { cwd: app, stdio: "ignore" });
let code = 1;
try {
  for (let i = 0; i < 120; i++) {
    if (await fetch("http://localhost:3001/").then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  code = await new Promise((done) => spawn(process.execPath, process.argv.slice(2), { stdio: "inherit" }).on("exit", done));
} finally {
  server.kill();
}
process.exit(code ?? 1);
