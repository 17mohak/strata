/** `npm run dev`: the app, with the audio worklet rebuilt whenever it changes. */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
await import("./prepare.mjs"); // with --watch in argv this keeps running
const next = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev", ...process.argv.slice(2).filter((a) => a !== "--watch")], { cwd: root, stdio: "inherit" });
next.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => next.kill(s));
