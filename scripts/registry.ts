import { execFileSync } from 'node:child_process'
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensure, MAX_ARCHIVE, RegistryError, safeId, utf8 } from './archive.ts'
import { inspectPackage, packagePath } from './package.ts'

const INDEX = 'registry.json'
export const MAX_INDEX = 1024 * 1024
const REGULAR = '100644'
type Entry = { mode: string; oid: string }
type Tree = Map<string, Entry>

function render(paths: string[], load: (path: string) => Buffer) {
  const seen = new Set<string>()
  const items = paths.sort().map(path => {
    const key = path.toLowerCase()
    ensure(!seen.has(key), 'DUPLICATE_VERSION')
    seen.add(key)
    return inspectPackage(path, load(path))
  })
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 2, items }, null, 2) + '\n')
  ensure(bytes.length <= MAX_INDEX, 'INDEX_TOO_LARGE')
  return bytes
}

function file(path: string, limit: number) {
  const stat = lstatSync(path)
  ensure(stat.isFile() && stat.nlink === 1, 'UNSAFE_FILE')
  ensure(stat.size <= limit, limit === MAX_ARCHIVE ? 'ARCHIVE_TOO_LARGE' : 'INDEX_TOO_LARGE')
  return readFileSync(path)
}

// Local commands only. CI never materializes the candidate tree on disk.
export function local(root: string, command: 'check' | 'generate') {
  const paths: string[] = []
  function walk(dir: string, depth: number) {
    const dirPath = join(root, dir)
    const stat = lstatSync(dirPath, { throwIfNoEntry: false })
    if (!stat && depth === 0) return
    ensure(stat?.isDirectory(), 'UNSAFE_DIRECTORY')
    for (const name of readdirSync(dirPath)) {
      const path = `${dir}/${name}`
      if (depth === 3) {
        ensure(packagePath(path), 'INVALID_PACKAGE_PATH')
        paths.push(path)
      } else {
        ensure(safeId(name.toLowerCase()), 'INVALID_PACKAGE_PATH')
        walk(path, depth + 1)
      }
    }
  }
  walk('packages', 0)
  const expected = render(paths, path => file(join(root, path), MAX_ARCHIVE))
  const index = join(root, INDEX)
  const stat = lstatSync(index, { throwIfNoEntry: false })
  if (stat) ensure(stat.isFile() && stat.nlink === 1, 'UNSAFE_FILE')
  if (command === 'generate') writeFileSync(index, expected)
  else ensure(stat && expected.equals(file(index, MAX_INDEX)), 'INDEX_MISMATCH')
}

function git(root: string, args: string[], maxBuffer = 8 * 1024 * 1024) {
  try {
    return execFileSync('git', ['--no-replace-objects', ...args], {
      cwd: root, maxBuffer, stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (cause) {
    throw new RegistryError('GIT_READ_FAILED', cause)
  }
}

function snapshot(root: string, sha: string): Tree {
  ensure(/^[a-f0-9]{40}$/.test(sha), 'INVALID_GIT_SHA')
  const tree: Tree = new Map()
  const records = utf8(git(root, ['ls-tree', '-rz', '--full-tree', sha])).split('\0')
  ensure(records.pop() === '', 'INVALID_GIT_TREE')
  for (const line of records) {
    const entry = /^(\d{6}) (?:tree|blob|commit) ([a-f0-9]{40})\t([^\r\n\t]+)$/.exec(line)
    ensure(entry && !tree.has(entry[3]), 'INVALID_GIT_TREE')
    tree.set(entry[3], { mode: entry[1], oid: entry[2] })
  }
  return tree
}

function blob(root: string, oid: string, limit: number) {
  const size = Number(git(root, ['cat-file', '-s', oid]).toString())
  ensure(Number.isSafeInteger(size) && size <= limit, limit === MAX_ARCHIVE ? 'ARCHIVE_TOO_LARGE' : 'INDEX_TOO_LARGE')
  return git(root, ['cat-file', 'blob', oid], limit)
}

// Compare the entire base and head (not just a merge-base diff or a truncated PR file list).
export function checkPr(root: string, baseSha: string, headSha: string) {
  const base = snapshot(root, baseSha)
  const head = snapshot(root, headSha)
  ensure(base.get(INDEX)?.mode === REGULAR && head.get(INDEX)?.mode === REGULAR &&
    base.get(INDEX)?.oid !== head.get(INDEX)?.oid, 'INDEX_CHANGE_REQUIRED')
  const packages: string[] = []
  let additions = 0
  for (const [path, entry] of head) {
    ensure(entry.mode === REGULAR, 'UNSAFE_FILE')
    if (path === INDEX) continue
    if (packagePath(path)) {
      packages.push(path)
      if (!base.has(path)) additions++
    } else ensure(base.has(path), 'PROTECTED_PATH')
  }
  for (const [path, entry] of base) {
    const candidate = head.get(path)
    ensure(candidate?.mode === entry.mode && (path === INDEX || candidate.oid === entry.oid),
      packagePath(path) ? 'IMMUTABLE_VERSION' : 'PROTECTED_PATH')
  }
  ensure(additions > 0, 'PACKAGE_ADDITION_REQUIRED')
  const actual = blob(root, head.get(INDEX)!.oid, MAX_INDEX)
  const expected = render(packages, path => blob(root, head.get(path)!.oid, MAX_ARCHIVE))
  ensure(expected.equals(actual), 'INDEX_MISMATCH')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  try {
    if (command === 'check-pr' && args.length === 2) checkPr(process.cwd(), args[0], args[1])
    else if ((command === 'generate' || command === 'check') && args.length === 0) local(process.cwd(), command)
    else throw new RegistryError('INVALID_ARGUMENTS')
    console.log(`OK: ${command}`)
  } catch (error) {
    console.error(error instanceof RegistryError ? error.code : 'REGISTRY_IO_ERROR')
    process.exitCode = 1
  }
}
