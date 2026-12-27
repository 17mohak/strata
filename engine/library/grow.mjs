/** Split, fingerprint and pack in one go: node library/grow.mjs. Resumable: stop it whenever you like and start it again. */
import { spawn } from "node:child_process";
const run = (cmd, ...args) => new Promise((done) => spawn(cmd, args, { stdio: "inherit" }).on("exit", done));
await Promise.all([
  run(".venv-cuda/Scripts/python.exe", "library/split.py", "--gentle"),
  run(process.execPath, "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "library/embed.mts"),
]);
process.exit(await run(".venv/Scripts/python.exe", "library/build.py"));
