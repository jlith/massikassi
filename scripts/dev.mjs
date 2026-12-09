// Starts several dev processes side by side and stops them all together on Ctrl+C.
// Usage: node scripts/dev.mjs "name=command" "name=command" ...
import { spawn } from "node:child_process";

const colors = [34, 35, 32, 33, 36];
const children = process.argv.slice(2).map((arg, i) => {
  const at = arg.indexOf("=");
  const name = arg.slice(0, at);
  const prefix = `\x1b[${colors[i % colors.length]}m[${name}]\x1b[0m `;
  const child = spawn(arg.slice(at + 1), { shell: true, stdio: ["inherit", "pipe", "pipe"] });
  const pipe = (from, to) => {
    let rest = "";
    from.on("data", (chunk) => {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) to.write(prefix + line + "\n");
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on("exit", (code) => {
    console.log(`${prefix}exited with code ${code}`);
    stopAll();
  });
  return child;
});

let stopping = false;
function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null) continue;
    // On Windows the shell's children don't get the signal, so end the whole process tree.
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
