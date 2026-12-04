#!/usr/bin/env node
// Checks that the code excerpts of the demos/ pages match the demo repository (opngw-demo).
// A code block whose title is a path of that repository must equal a contiguous run of the
// file's lines, compared without their common indentation. Skipped when no checkout is found:
// OPNGW_DEMO_DIR, default ../opngw-demo next to this repository.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const demo = path.resolve(root, process.env.OPNGW_DEMO_DIR || "../opngw-demo")
const pages = readdirSync(path.join(root, "demos"))
  .filter((f) => f.endsWith(".md"))
  .map((f) => `demos/${f}`)

if (!existsSync(path.join(demo, "apps"))) {
  console.log(`demo excerpts: no checkout at ${demo}, skipped`)
  process.exit(0)
}

const dedent = (lines) => {
  const indents = lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length)
  const cut = indents.length ? Math.min(...indents) : 0
  return lines.map((l) => l.slice(cut).trimEnd()).join("\n")
}

const errors = []
let checked = 0
const fence = /^```(\S+)([^\n]*)\n([\s\S]*?)^```$/gm
for (const page of pages) {
  const text = readFileSync(path.join(root, page), "utf8")
  for (const match of text.matchAll(fence)) {
    const title = /title="([^"]+)"/.exec(match[2])?.[1]
    if (!title || !existsSync(path.join(demo, title))) continue
    const block = match[3].replace(/\n$/, "").split("\n")
    const want = dedent(block)
    const lines = readFileSync(path.join(demo, title), "utf8").split("\n")
    let found = false
    for (let i = 0; i + block.length <= lines.length && !found; i++) {
      found = dedent(lines.slice(i, i + block.length)) === want
    }
    checked++
    if (!found) {
      const line = text.slice(0, match.index).split("\n").length
      errors.push(`${page}:${line}: excerpt of ${title} is not in ${demo}`)
    }
  }
}

if (errors.length) {
  console.error(errors.join("\n"))
  process.exit(1)
}
console.log(`demo excerpts: ${checked} match ${demo}`)
