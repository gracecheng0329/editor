import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const sourcePattern = /\.(?:[cm]?js|jsx|ts|tsx)$/
const sourceFiles = (directory) =>
   readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) return sourceFiles(path)
      return sourcePattern.test(path) && !path.endsWith('.d.ts') ? [path] : []
   })
const files = [
   ...['app', 'lib', 'packages', 'g0', 'sync', 'scripts', 'tests'].flatMap(sourceFiles),
   ...readdirSync(root).filter((path) => sourcePattern.test(path) && !path.endsWith('.d.ts')),
]

test('JavaScript and TypeScript implementations follow the arrow function convention', () => {
   const violations = []
   for (const path of files) {
      const source = ts.createSourceFile(
         path,
         readFileSync(join(root, path), 'utf8'),
         ts.ScriptTarget.Latest,
         true,
      )
      const visit = (node) => {
         if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
            violations.push(`${path}:${line + 1}: use a const arrow function`)
         }
         ts.forEachChild(node, visit)
      }
      visit(source)
   }
   // SDK prototype methods and declaration-merging interfaces retain their API contracts.
   assert.deepEqual(violations, [])
})

test('Next.js UI entry points export a named component at the end of the module', () => {
   for (const path of files.filter((path) =>
      /\/(?:page|layout|loading|error|not-found)\.tsx$/.test(path),
   )) {
      const source = ts.createSourceFile(
         path,
         readFileSync(join(root, path), 'utf8'),
         ts.ScriptTarget.Latest,
         true,
      )
      const last = source.statements.at(-1)
      assert.ok(last && ts.isExportAssignment(last) && ts.isIdentifier(last.expression), path)
   }
})

for (const path of [
   'README.md',
   'docs/frontend-guidelines.md',
   'docs/next-coding-style.md',
   'docs/verification/portfolio-acceptance.md',
]) {
   test(`${path} has valid local documentation links`, () => {
      const markdown = readFileSync(join(root, path), 'utf8').replace(/```.*?```/gs, '')
      const missing = []
      for (const match of markdown.matchAll(/\[[^\]]+\]\(([^\s)]+)\)/g)) {
         const target = match[1]
         if (target.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(target)) continue
         if (!existsSync(resolve(root, dirname(path), target.split(/[?#]/)[0])))
            missing.push(target)
      }
      assert.deepEqual(missing, [], path)
   })
}

test('coding style examples have valid TypeScript syntax', () => {
   const markdown = readFileSync(join(root, 'docs/next-coding-style.md'), 'utf8')
   const snippets = [...markdown.matchAll(/```(tsx|ts)\n([\s\S]*?)```/g)]
   assert.ok(snippets.length > 0)
   for (const [index, snippet] of snippets.entries()) {
      const result = ts.transpileModule(snippet[2], {
         fileName: `example-${index + 1}.${snippet[1]}`,
         reportDiagnostics: true,
         compilerOptions: { target: ts.ScriptTarget.ES2017, jsx: ts.JsxEmit.ReactJSX },
      })
      assert.deepEqual(
         (result.diagnostics ?? []).filter((item) => item.category === ts.DiagnosticCategory.Error),
         [],
      )
   }
})
