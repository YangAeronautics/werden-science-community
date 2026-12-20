import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'

export const MAX_ARCHIVE = 180 * 1024
export const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')

export class RegistryError extends Error {
  readonly code: string
  constructor(code: string, cause?: unknown) {
    super(code, { cause })
    this.code = code
  }
}

export function ensure(ok: unknown, code: string): asserts ok {
  if (!ok) throw new RegistryError(code)
}

export function utf8(data: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch (cause) {
    throw new RegistryError('INVALID_UTF8', cause)
  }
}

export function safeId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(id) && !id.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/.test(id)
}

function allowedPath(path: string) {
  if (path === 'manifest.json') return true
  const agent = /^agents\/([^/]+)\.json$/.exec(path)
  if (agent) return safeId(agent[1]) && !agent[1].includes('.')
  const skill = /^skills\/([^/]+)\/SKILL\.md$/.exec(path)
  return skill && safeId(skill[1])
}

// Strict single-disk STORE profile. Never extract, inflate or open archive-provided paths.
export function readArchive(zip: Buffer): Map<string, Buffer> {
  ensure(zip.length <= MAX_ARCHIVE, 'ARCHIVE_TOO_LARGE')
  const end = zip.length - 22
  ensure(end >= 0 && zip.readUInt32LE(end) === 0x06054b50 && zip.readUInt16LE(end + 20) === 0,
    'INVALID_ZIP_END')
  const count = zip.readUInt16LE(end + 10)
  const central = zip.readUInt32LE(end + 16)
  ensure(zip.readUInt32LE(end + 4) === 0 && zip.readUInt16LE(end + 8) === count &&
    count >= 2 && count <= 100 && central + zip.readUInt32LE(end + 12) === end, 'INVALID_ZIP_DIRECTORY')

  const files = new Map<string, Buffer>()
  const ranges: [number, number][] = []
  let pos = central
  for (let i = 0; i < count; i++) {
    ensure(pos + 46 <= end && zip.readUInt32LE(pos) === 0x02014b50, 'INVALID_ZIP_DIRECTORY')
    const flags = zip.readUInt16LE(pos + 8)
    const size = zip.readUInt32LE(pos + 24)
    const length = zip.readUInt16LE(pos + 28)
    const attrs = zip.readUInt32LE(pos + 38)
    const mode = attrs >>> 16
    const local = zip.readUInt32LE(pos + 42)
    const next = pos + 46 + length
    ensure((flags === 0x800) && zip.readUInt16LE(pos + 10) === 0 &&
      zip.readUInt32LE(pos + 20) === size && size > 0 && zip.readUInt16LE(pos + 6) <= 20,
      'UNSUPPORTED_ZIP_METHOD')
    // No extra fields, comments, split disks, DOS directories/reparse points, Unix links or execute bits.
    ensure(next <= end && zip.readUInt32LE(pos + 30) === 0 && zip.readUInt16LE(pos + 34) === 0 &&
      (attrs & 0x418) === 0 && [0, 0o100000].includes(mode & 0o170000) && (mode & 0o7111) === 0,
      'UNSAFE_ZIP_ENTRY')
    const name = zip.subarray(pos + 46, next)
    const path = utf8(name)
    ensure(allowedPath(path) && !files.has(path), 'INVALID_ARCHIVE_PATH')
    ensure(local === (ranges.at(-1)?.[1] ?? 0) && (files.size === 0 || [...files.keys()].at(-1)! < path), 'NONCANONICAL_ORDER')
    ensure(zip.readUInt16LE(pos + 4) === 20 && zip.readUInt16LE(pos + 6) === 20 &&
      zip.readUInt32LE(pos + 12) === 0x00210000 && zip.readUInt16LE(pos + 36) === 0 && attrs === 0, 'NONCANONICAL_ZIP')
    const start = local + 30 + length
    // Compare version, flags, method, time, CRC, both sizes and filename length byte for byte.
    ensure(start + size <= central && zip.readUInt32LE(local) === 0x04034b50 &&
      zip.subarray(local + 4, local + 28).equals(zip.subarray(pos + 6, pos + 30)) &&
      zip.readUInt16LE(local + 28) === 0 && name.equals(zip.subarray(local + 30, start)),
      'ZIP_HEADER_MISMATCH')
    const bytes = zip.subarray(start, start + size)
    ensure(crc32(bytes) === zip.readUInt32LE(pos + 16), 'ZIP_CRC_MISMATCH')
    files.set(path, bytes)
    ranges.push([local, start + size])
    pos = next
  }
  ensure(pos === end && files.has('manifest.json'), 'INVALID_ZIP_DIRECTORY')
  let cursor = 0
  for (const [start, stop] of ranges.sort((a, b) => a[0] - b[0])) {
    ensure(start === cursor, 'ZIP_LAYOUT_MISMATCH')
    cursor = stop
  }
  ensure(cursor === central, 'ZIP_LAYOUT_MISMATCH')
  return files
}
