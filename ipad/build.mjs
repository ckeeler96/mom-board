// Builds the iPad app into ipad/dist. Needs Node and Python with pip. Run:  npm ci && node build.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPyodide, version } from "pyodide";

const here = dirname(fileURLToPath(import.meta.url)), web = join(here, "../web"), app = join(here, "../api/app"), out = join(here, "dist");
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: "inherit" });
const SAFE = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; "
  + "connect-src 'self' https://api.open-meteo.com https://archive-api.open-meteo.com https://api.weather.gov https://openlibrary.org "
  + "https://covers.openlibrary.org https://archive.org https://*.archive.org "
  + "https://oauth2.googleapis.com https://www.googleapis.com; object-src 'none'; base-uri 'none'; form-action 'self'";

// 1. The pages
rmSync(out, { recursive: true, force: true });
run("npx", ["tsc", "--noEmit"], web);
run("npx", ["vite", "build", "--mode", "ipad", "--base", "./", "--outDir", out, "--emptyOutDir"], web);

// 2. The engine: Python for browsers
mkdirSync(join(out, "engine"));
for (const file of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"])
  cpSync(join(here, "node_modules/pyodide", file), join(out, "engine", file));

// 3. The server's code and the same libraries it uses in Docker, compiled ahead so the board opens faster
const py = await loadPyodide();
const abi = py.runPython("import sysconfig, sys; f'{sysconfig.get_platform()} {sys.version_info.major}.{sys.version_info.minor}'").split(" ");
const platform = abi[0].replaceAll(/[-.]/g, "_").replace(/^emscripten.*/, `pyemscripten_${JSON.parse(readFileSync(join(here, "node_modules/pyodide/pyodide-lock.json"))).info.abi_version}_wasm32`);
const wheels = mkdtempSync(join(tmpdir(), "wheels-"));
run("python3", ["-m", "pip", "download", "-q", "--disable-pip-version-check", "-r", join(here, "../api/requirements.txt"), "-d", wheels,
  "--only-binary", ":all:", "--platform", platform, "--python-version", abi[1], "--implementation", "cp", "--abi", `cp${abi[1].replace(".", "")}`, "--abi", "none"]);
py.FS.mkdirTree("/board/app");
for (const wheel of readdirSync(wheels))
  if (!/^(uvicorn|h11|click)-/.test(wheel)) // only for answering over a network
    py.unpackArchive(new Uint8Array(readFileSync(join(wheels, wheel))), "zip", { extractDir: "/board" });
rmSync(wheels, { recursive: true });
for (const file of readdirSync(app)) if (/\.(py|gz)$/.test(file)) py.FS.writeFile(`/board/app/${file}`, new Uint8Array(readFileSync(join(app, file))));
py.FS.writeFile("/board/bridge.py", new Uint8Array(readFileSync(join(here, "bridge.py"))));
py.runPython(`
import compileall, py_compile, sys, zipfile
from pathlib import Path
board = Path("/board")
sys.path.insert(0, "/board")
from app import towns
towns.build(board / "app/towns.db")
(board / "app/towns.tsv.gz").unlink()
assert compileall.compile_dir(board, quiet=1, legacy=True, invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH, stripdir="/board")
with zipfile.ZipFile("/board.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as made:
    for file in sorted(board.rglob("*")):
        if file.is_file() and file.suffix != ".py" and "__pycache__" not in file.parts:
            made.write(file, file.relative_to(board))
`);
writeFileSync(join(out, "engine/board.zip"), py.FS.readFile("/board.zip"));

// 4. The app around it
cpSync(join(here, "engine.js"), join(out, "engine.js"));
writeFileSync(join(out, "manifest.webmanifest"), JSON.stringify({
  id: "./", name: "My board", short_name: "My board", start_url: "./", scope: "./", display: "standalone",
  background_color: "#f3f9fc", theme_color: "#bfdff2", icons: [{ src: "apple-touch-icon.png", sizes: "180x180", type: "image/png" }, { src: "icon.svg", sizes: "any", type: "image/svg+xml" }],
}));
const page = join(out, "index.html");
writeFileSync(page, readFileSync(page, "utf8").replace("<title>", `<meta http-equiv="Content-Security-Policy" content="${SAFE}" />
    <meta name="robots" content="noindex" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="My board" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <title>`));
const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => relative(out, join(f.parentPath, f.name)).replaceAll("\\", "/")).sort()
  .map((f) => [f, createHash("sha256").update(readFileSync(join(out, f))).digest("hex").slice(0, 12)]);
const worker = readFileSync(join(here, "sw.js"), "utf8");
const build = createHash("sha256").update(JSON.stringify(files) + worker + SAFE).digest("hex").slice(0, 12);
writeFileSync(join(out, "sw.js"), worker.replace("__BUILD__", build).replace("__SAFE__", SAFE).replace("__FILES__", JSON.stringify(files)));
console.log(`Built ${build} with Pyodide ${version}: ${files.length} files`);
