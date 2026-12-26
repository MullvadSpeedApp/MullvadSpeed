import './check-design.mjs'
import verify from '../sprint-smoke/Design.cjs'
import { build } from "esbuild"
import { writeFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"

process.chdir(fileURLToPath(new URL(".", import.meta.url)))
const result = await build({
  absWorkingDir: process.cwd(),
  entryPoints: ["Main.jsx"], bundle: true, minify: true, write: false, metafile: true,
  outdir: "dist", platform: "browser", target: "edge110", jsx: "automatic",
  legalComments: "inline", loader: { ".svg": "dataurl", ".bin": "dataurl" },
  define: { "process.env.NODE_ENV": '"production"' }
})
const find = ext => result.outputFiles.find(f => f.path.endsWith(ext)).text
const script = find(".js").replace(/<\/script/gi, "<\\/script")
const style = find(".css").replace(/<\/style/gi, "<\\/style")
const packages = [...new Set(Object.keys(result.metafile.inputs)
  .filter(path => path.startsWith("node_modules/")).map(path => path.split("/")[1]))].sort()
const text = path => readFileSync(path, "utf8")
const licenses = ["Motion Primitives / Sliding Number (120f64f6ca60348e251f929e9c81f11ccbe45eda)",
  text("vendor/motion-primitives.LICENSE"), text("vendor/Apache-2.0.txt")]
for (const name of packages) {
  const folder = "node_modules/" + name + "/"
  const info = JSON.parse(text(folder + "package.json"))
  const files = readdirSync(folder).filter(file => /^(license|notice)(\.|$)/i.test(file))
  if (!files.length) throw Error("Missing license for " + name)
  licenses.push(name + " " + info.version, ...files.map(file => text(folder + file)))
}
const html = Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MullvadSpeed</title><style>' + style + '</style><body><div id="root"></div><script>' + script + '</script></body></html>')
// Validate these exact bytes before replacing the WebView assets used by the native build.
await verify(html)
mkdirSync("dist", {recursive:true})
writeFileSync("dist/Web.NOTICE.txt", licenses.join("\n\n"))
writeFileSync("dist/index.html", html)
console.log("Offline UI built", script.length, style.length, packages)
