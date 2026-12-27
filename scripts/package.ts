import { ensure, readArchive, RegistryError, safeId, sha256, utf8 } from './archive.ts'

const licenses = ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'CC-BY-4.0', 'CC0-1.0']
const levels = ['deny', 'restrict', 'ask', 'allow']
const builtins = new Set(['supervisor', 'literature', 'math', 'ideation', 'experiment', 'figures',
  'manuscript', 'patent', 'presentation', 'math-explorer', 'ideation-referee', 'audit-referee',
  'math-referee', 'topic-intake'].map(id => `werden-${id}`))
const semver = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/
const files = { agent: 'agent.werden-agent.zip', skill: 'skill.werden-skill.zip', plugin: 'plugin.werden-plugin.json' } as const
type Kind = keyof typeof files

export function packageKind(path: string): Kind | undefined {
  const parts = path.split('/')
  if (parts.length !== 5 || parts[0] !== 'packages' || !safeId(parts[1]) || !safeId(parts[2]) ||
      parts[3].length > 64 || !semver.test(parts[3]) || parts[3].split('-').slice(1).join('-').split('.').some(v => /^0\d+$/.test(v))) return undefined
  return (Object.keys(files) as Kind[]).find(kind => files[kind] === parts[4])
}
export function packagePath(path: string) {
  return packageKind(path) !== undefined
}

// A screening aid, not proof that prose is safe. Do not print matched text in CI.
const secretPatterns = [
  /\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|xox[baprs]-[\w-]{10,})/i,
  /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----|\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}/,
  /\b(?:bearer|basic)\s+[\w.~+/=-]{8,}/i,
  /\b(?:api[_-]?key|(?:access[_-]?|refresh[_-]?)?token|(?:client[_-]?)?secret|private[_-]?key|passw(?:or)?d|authorization|cookie)['"]?\s*[:=]\s*['"]?[^\s'"`,]{3,}/i,
  /:\/\/[^\s/@:]{1,128}:[^\s/@]+@/,
]
function screen(text: string) {
  ensure(text.split('\n').every(line => line.length <= 16384) && text.isWellFormed() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text), 'UNSAFE_TEXT')
  ensure(!secretPatterns.some(re => re.test(text)), 'SECRET_FOUND')
  ensure(!/(?:\b[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|private|var|tmp)\/|~\/|\.werden[\\/])/i.test(text), 'PRIVATE_PATH_FOUND')
  ensure(!/(?:^\s*#!|<\s*(?:script|iframe|object|embed|svg)\b|\b(?:javascript|vbscript|data):\s*(?:text\/html|application\/|[^\s])|(?:```|~~~)\s*(?:bash|sh|powershell|pwsh|js|javascript|ts|typescript|python|cmd)\b)/im.test(text), 'EXECUTABLE_CONTENT')
}

function parse(data: Buffer): unknown {
  const text = utf8(data)
  let result: unknown
  try {
    result = JSON.parse(text)
  } catch (cause) {
    throw new RegistryError('INVALID_JSON', cause)
  }
  // JSON.parse accepts duplicate keys. Check every decoded string, including shadowed keys and escapes.
  const scopes: Set<string>[] = []
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}\[\]]/g)) {
    const token = match[0]
    if (token === '{' || token === '[') {
      ensure(scopes.length < 12, 'JSON_TOO_DEEP')
      scopes.push(new Set())
    } else if (token === '}' || token === ']') {
      scopes.pop()
    } else {
      const isKey = token.endsWith(':')
      const value = JSON.parse(isKey ? token.slice(0, -1) : token)
      screen(value)
      if (isKey) {
        const scope = scopes.at(-1)!
        ensure(!scope.has(value) && !['__proto__', 'prototype', 'constructor'].includes(value), 'INVALID_JSON_KEY')
        scope.add(value)
      }
    }
  }
  ensure(JSON.stringify(result) === text, 'NONCANONICAL_JSON')
  return result
}

type Fields = Record<string, unknown>
function object(value: unknown): asserts value is Fields {
  ensure(value !== null && typeof value === 'object' && !Array.isArray(value), 'INVALID_OBJECT')
}
function shape(value: unknown, required: string, optional = ''): asserts value is Fields {
  object(value)
  const keys = `${required} ${optional}`.split(' ').filter(Boolean)
  ensure(Object.keys(value).every(k => keys.includes(k)) &&
    required.split(' ').filter(Boolean).every(k => Object.hasOwn(value, k)), 'INVALID_FIELDS')
}
function text(value: unknown): asserts value is string {
  ensure(typeof value === 'string' && value.trim().length > 0, 'INVALID_TEXT')
}
function label(value: unknown, max: number): asserts value is string {
  text(value)
  ensure(value.length <= max && value.trim() === value && value.isWellFormed() && !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value), 'INVALID_LABEL')
}
function strings(value: unknown): asserts value is string[] {
  ensure(Array.isArray(value), 'INVALID_LIST')
  for (const item of value) text(item)
}
function level(value: unknown) {
  const rank = typeof value === 'string' ? levels.indexOf(value) : -1
  ensure(rank !== -1, 'INVALID_PERMISSION')
  return rank
}
function safePermission(value: unknown) {
  const rank = level(value)
  ensure(rank < levels.indexOf('allow'), 'UNSAFE_PERMISSIONS')
  return rank
}
function location(path: string) {
  const [prefix, publisher, slug, version] = path.split('/')
  ensure(prefix === 'packages' && publisher && slug && version, 'INVALID_PACKAGE_PATH')
  return { publisher, slug, version }
}

function manifest(data: Buffer, path: string) {
  const m = parse(data)
  shape(m, 'schemaVersion id kind name version publisher license description entryAgentId artifacts compatibility dependencies permissions provenance')
  shape(m.publisher, 'id displayName')
  const { publisher, slug, version } = location(path)
  ensure(m.schemaVersion === 'werden-agent-bundle.v1' && (m.kind === 'agent' || m.kind === 'bundle'), 'INVALID_SCHEMA')
  ensure(m.id === `community/${publisher}/${slug}` && m.publisher.id === publisher && m.version === version, 'PACKAGE_PATH_MISMATCH')
  ensure(typeof m.license === 'string' && licenses.includes(m.license), 'INVALID_LICENSE')
  text(m.name); text(m.description); text(m.publisher.displayName); text(m.entryAgentId)
  ensure(safeId(publisher) && /^[a-z0-9][a-z0-9_-]{0,95}$/.test(publisher) && m.entryAgentId === slug, 'INVALID_PUBLISHER')
  ensure(m.name.length <= 256 && m.publisher.displayName.length <= 160 && m.description.length <= 4096 &&
    [m.name,m.publisher.displayName,m.description].every(v => v.trim() === v && !/[\p{Cc}\p{Bidi_Control}]/u.test(v)), 'INVALID_LABEL')
  shape(m.compatibility, 'runtimes')
  ensure(JSON.stringify(m.compatibility.runtimes) === '["dsh-native"]', 'INVALID_RUNTIME')
  shape(m.provenance, 'source')
  ensure(m.provenance.source === 'local', 'INVALID_SOURCE')
  shape(m.dependencies, 'skills plugins mcp')
  strings(m.dependencies.skills); strings(m.dependencies.plugins); strings(m.dependencies.mcp)
  shape(m.permissions, 'dataScopes write network subprocess credentials')
  ensure(JSON.stringify(m.permissions.dataScopes) === '["werden-session"]', 'INVALID_SCOPE'); strings(m.permissions.credentials)
  ensure(m.permissions.credentials.length === 0 && m.permissions.subprocess === false &&
    m.permissions.network === 'none', 'UNSAFE_PERMISSIONS')
  const write = safePermission(m.permissions.write)
  ensure(m.dependencies.mcp.length === 0, 'UNSAFE_PERMISSIONS')
  ensure(Array.isArray(m.artifacts), 'INVALID_ARTIFACTS')
  const artifactPaths = new Set<string>()
  for (const artifact of m.artifacts) {
    shape(artifact, 'path bytes sha256')
    text(artifact.path)
    ensure(!artifactPaths.has(artifact.path) && /^(?:agents\/[a-z0-9][a-z0-9_-]{0,127}\.json|skills\/[a-z0-9][a-z0-9_-]{0,127}\/SKILL\.md)$/.test(artifact.path), 'INVALID_ARTIFACTS')
    artifactPaths.add(artifact.path)
  }
  return { item: { id: m.id, version, name: m.name, description: m.description, license: m.license,
    publisher: m.publisher.displayName }, artifacts: m.artifacts, entry: m.entryAgentId, write,
    skills: m.dependencies.skills, plugins: m.dependencies.plugins, mcp: m.dependencies.mcp }
}

function validateAgent(bytes: Buffer, path: string, m: ReturnType<typeof manifest>) {
  const agent = parse(bytes)
  shape(agent, 'id name role kind runtime mode model tone skills plugins mcpServers permissions systemPrompt',
    'baseBuiltinId visibility hierarchy')
  ensure(safeId(agent.id) && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(agent.id) && path === `agents/${agent.id}.json` && !builtins.has(agent.id) &&
    agent.kind === 'custom' && agent.runtime === 'dsh-native', 'INVALID_AGENT')
  text(agent.systemPrompt); text(agent.name); text(agent.role); text(agent.model)
  ensure(typeof agent.systemPrompt === 'string' && Number.isSafeInteger(agent.tone) &&
    ['primary', 'subagent', 'all'].some(v => v === agent.mode), 'INVALID_AGENT')
  if ('visibility' in agent) ensure(agent.visibility === 'topbar' || agent.visibility === 'roster-only', 'INVALID_AGENT')
  if ('baseBuiltinId' in agent) ensure(typeof agent.baseBuiltinId === 'string' && builtins.has(agent.baseBuiltinId) && !['werden-supervisor','werden-topic-intake'].includes(agent.baseBuiltinId), 'INVALID_AGENT')
  strings(agent.skills); strings(agent.plugins); strings(agent.mcpServers)
  ensure(agent.skills.every(id => m.skills.includes(id)) && agent.plugins.every(id => m.plugins.includes(id)) &&
    agent.mcpServers.every(id => m.mcp.includes(id)), 'UNDECLARED_DEPENDENCY')
  const p = agent.permissions
  shape(p, 'default write_werden_dir mcp overrides')
  ensure(safePermission(p.default) <= m.write && p.write_werden_dir === 'deny', 'UNSAFE_PERMISSIONS')
  safePermission(p.mcp)
  object(p.overrides)
  for (const [key, value] of Object.entries(p.overrides)) {
    text(key); ensure(safePermission(value) <= m.write, 'UNSAFE_PERMISSIONS')
    ensure(key !== 'write_werden_dir' || value === 'deny', 'UNSAFE_PERMISSIONS')
  }
  if ('hierarchy' in agent) {
    const h = agent.hierarchy
    shape(h, '', 'parentAgentId delegatableAgentIds disabledDelegatableAgentIds maxConcurrentChildren')
    if (h.parentAgentId != null) text(h.parentAgentId)
    if ('delegatableAgentIds' in h) strings(h.delegatableAgentIds)
    if ('disabledDelegatableAgentIds' in h) strings(h.disabledDelegatableAgentIds)
    if ('maxConcurrentChildren' in h) ensure(Number.isSafeInteger(h.maxConcurrentChildren) && Number(h.maxConcurrentChildren) > 0, 'INVALID_HIERARCHY')
  }
  const parent = (agent.hierarchy as Fields | undefined)?.parentAgentId
  ensure(agent.id === m.entry ? parent == null && agent.mode !== 'subagent' && agent.visibility !== 'roster-only'
    : parent === m.entry && agent.mode === 'subagent' && agent.visibility === 'roster-only', 'INVALID_HIERARCHY')
  return { skills: agent.skills, plugins: agent.plugins, write: Math.max(level(p.default), ...Object.values(p.overrides).map(level)) }
}

function inspectAgent(path: string, zip: Buffer) {
  const files = readArchive(zip)
  const m = manifest(files.get('manifest.json')!, path)
  files.delete('manifest.json')
  ensure(files.has(`agents/${m.entry}.json`), 'MISSING_ENTRY_AGENT')
  const agents: ReturnType<typeof validateAgent>[] = []
  for (const artifact of m.artifacts) {
    shape(artifact, 'path bytes sha256')
    text(artifact.path)
    const data = files.get(artifact.path)
    ensure(data && data.length === artifact.bytes && sha256(data) === artifact.sha256, 'ARTIFACT_MISMATCH')
    files.delete(artifact.path)
    if (artifact.path.startsWith('agents/')) agents.push(validateAgent(data, artifact.path, m))
    else {
      const content = utf8(data)
      text(content); screen(content)
      const id = artifact.path.split('/')[1]
      ensure(m.skills.includes(id) && data.length <= 65536 && /^---\r?\n/.test(content) &&
        content.split(/\r?\n/).includes(`name: ${id}`), 'INVALID_SKILL')
    }
  }
  ensure(files.size === 0, 'UNLISTED_ARTIFACT')
  ensure(agents.length > 0 && agents.length <= 50 && Math.max(...agents.map(a => a.write)) === m.write, 'INVALID_PERMISSION_SUMMARY')
  for (const key of ['skills','plugins'] as const) {
    ensure(JSON.stringify([...new Set(agents.flatMap(a => a[key]))].sort()) === JSON.stringify(m[key]), 'DEPENDENCY_MISMATCH')
  }
  return { kind: 'agent', ...m.item, sha256: sha256(zip), bytes: zip.length, path }
}

function inspectSkill(path: string, zip: Buffer) {
  const { publisher, slug, version } = location(path)
  const files = readArchive(zip)
  const raw = parse(files.get('manifest.json')!)
  shape(raw, 'schemaVersion id name version publisher license description artifact compatibility provenance')
  shape(raw.publisher, 'id displayName')
  shape(raw.artifact, 'path bytes sha256')
  shape(raw.compatibility, 'runtimes')
  shape(raw.provenance, 'source')
  ensure(raw.schemaVersion === 'werden-skill.v1' && safeId(raw.id) && raw.id === slug && raw.publisher.id === publisher && raw.version === version, 'INVALID_SKILL_MANIFEST')
  ensure(typeof raw.license === 'string' && licenses.includes(raw.license), 'INVALID_LICENSE')
  label(raw.name, 256); label(raw.description, 4096); label(raw.publisher.displayName, 160)
  ensure(raw.publisher.displayName.trim() === raw.publisher.displayName && /^[a-z0-9][a-z0-9._-]{0,95}$/.test(publisher), 'INVALID_LABEL')
  ensure(raw.artifact.path === 'SKILL.md' && JSON.stringify(raw.compatibility.runtimes) === '["dsh-native"]' && raw.provenance.source === 'local', 'INVALID_SKILL_MANIFEST')
  const target = `skills/${raw.id}/SKILL.md`
  const body = files.get(target)
  files.delete('manifest.json')
  ensure(files.size === 1 && body && files.has(target), 'INVALID_SKILL_FILES')
  files.delete(target)
  ensure(files.size === 0, 'UNLISTED_ARTIFACT')
  ensure(body.length === raw.artifact.bytes && body.length <= 65536 && sha256(body) === raw.artifact.sha256, 'ARTIFACT_MISMATCH')
  const content = utf8(body)
  text(content); screen(content)
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(content)
  ensure(header?.[1] && content.slice(header[0].length).trim(), 'INVALID_SKILL')
  const fields = new Map<string, string>()
  for (const line of header[1].split(/\r?\n/)) {
    const field = /^(name|description|license|version|when-to-use|disable-model-invocation|user-invocable): +(.+)$/u.exec(line)
    ensure(field?.[1] && field[2] && !fields.has(field[1]), 'INVALID_SKILL_FRONTMATTER')
    fields.set(field[1], field[2].trim())
  }
  ensure(fields.get('name') === raw.id && !!fields.get('description') && fields.get('description')!.length <= 1200 &&
    (fields.get('when-to-use') === undefined || (!!fields.get('when-to-use') && fields.get('when-to-use')!.length <= 1200)) &&
    ['disable-model-invocation','user-invocable'].every(key => fields.get(key) === undefined || fields.get(key) === 'true' || fields.get(key) === 'false'), 'INVALID_SKILL_FRONTMATTER')
  return { kind: 'skill', id: `community/${publisher}/${slug}`, version, name: raw.name, description: raw.description,
    license: raw.license, publisher: raw.publisher.displayName, sha256: sha256(zip), bytes: zip.length, path }
}

function https(value: unknown) {
  label(value, 512)
  let parsed: URL
  try { parsed = new URL(value) } catch { throw new RegistryError('INVALID_SOURCE_URL') }
  const authority = value.slice('https://'.length).split('/')[0] ?? ''
  ensure(parsed.protocol === 'https:' && !parsed.username && !parsed.password && !!parsed.hostname && !authority.includes('@') && !value.includes(' '), 'INVALID_SOURCE_URL')
}
const npmName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const commit = /^[a-f0-9]{40}$/
const toolName = /^[A-Za-z][A-Za-z0-9_]*$/
function githubRepoFromGitSpec(base: string) {
  if (base.startsWith('github:')) {
    const repo = base.slice('github:'.length)
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : undefined
  }
  if (!base.startsWith('git+https://github.com/')) return undefined
  const repo = base.slice('git+https://github.com/'.length).replace(/\.git$/, '')
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : undefined
}
function pluginSource(source: unknown): asserts source is Fields {
  object(source)
  if (source.type === 'npm') {
    shape(source, 'type package url')
    ensure(typeof source.package === 'string' && npmName.test(source.package), 'INVALID_PLUGIN_SOURCE')
    https(source.url)
  } else if (source.type === 'github') {
    shape(source, 'type repository url')
    ensure(typeof source.repository === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repository), 'INVALID_PLUGIN_SOURCE')
    https(source.url)
  } else throw new RegistryError('INVALID_PLUGIN_SOURCE')
}
function pinnedInstall(spec: unknown, packageName: string, source: Fields, version: string) {
  ensure(typeof spec === 'string' && spec.length > 0 && spec.length <= 512 && !/\s/.test(spec) &&
    !/[;&|`$<>]/.test(spec) && !spec.includes('..') && !/^(?:file|link|portal):/i.test(spec), 'INVALID_PLUGIN_INSTALL')
  if (source.type === 'npm') {
    const prefix = `${packageName}@`
    ensure(spec.startsWith(prefix) && semver.test(spec.slice(prefix.length)) && spec.slice(prefix.length) === version, 'INVALID_PLUGIN_INSTALL')
    return
  }
  const hash = spec.lastIndexOf('#')
  ensure(hash >= 0, 'INVALID_PLUGIN_INSTALL')
  ensure(commit.test(spec.slice(hash + 1)), 'INVALID_PLUGIN_INSTALL')
  const repo = githubRepoFromGitSpec(spec.slice(0, hash))
  ensure(typeof source.repository === 'string' && !!repo && repo.toLowerCase() === source.repository.toLowerCase(), 'INVALID_PLUGIN_INSTALL')
}
function inspectPlugin(path: string, data: Buffer) {
  const { publisher, slug, version } = location(path)
  const m = parse(data)
  object(m)
  const schema = m.schemaVersion
  ensure(schema === 'werden-plugin.v1' || schema === 'werden-plugin.v2', 'INVALID_PLUGIN_MANIFEST')
  switch (schema) {
    case 'werden-plugin.v1':
      shape(m, 'schemaVersion id name version publisher license description compatibility source permissions provenance')
      break
    case 'werden-plugin.v2':
      shape(m, 'schemaVersion id name version publisher license description compatibility source permissions provenance runtime install tools setup')
      break
    default: {
      const exhaustive: never = schema
      throw new RegistryError('INVALID_PLUGIN_MANIFEST', exhaustive)
    }
  }
  shape(m.publisher, 'id displayName'); shape(m.compatibility, 'dsh'); shape(m.permissions, 'network subprocess credentials'); shape(m.provenance, 'source')
  ensure(m.id === `community/${publisher}/${slug}` && m.publisher.id === publisher && m.version === version, 'INVALID_PLUGIN_MANIFEST')
  ensure(safeId(publisher) && /^[a-z0-9][a-z0-9._-]{0,95}$/.test(publisher) && typeof m.license === 'string' && licenses.includes(m.license), 'INVALID_PLUGIN_MANIFEST')
  label(m.name, 256); label(m.description, 4096); label(m.publisher.displayName, 160); label(m.compatibility.dsh, 128)
  ensure(m.provenance.source === 'local' && Array.isArray(m.permissions.credentials) && m.permissions.credentials.every(v => typeof v === 'string' && v.length <= 96) &&
    ['none','allowlist','unrestricted'].includes(m.permissions.network) && typeof m.permissions.subprocess === 'boolean', 'INVALID_PLUGIN_MANIFEST')
  pluginSource(m.source)
  if (schema === 'werden-plugin.v2') {
    shape(m.install, 'packageName spec'); shape(m.setup, 'credentials')
    ensure(m.runtime === 'dsh-bundle', 'INVALID_PLUGIN_MANIFEST')
    ensure(typeof m.install.packageName === 'string' && m.install.packageName.length <= 128 && npmName.test(m.install.packageName), 'INVALID_PLUGIN_MANIFEST')
    if (m.source.type === 'npm') ensure(m.install.packageName === m.source.package, 'INVALID_PLUGIN_INSTALL')
    pinnedInstall(m.install.spec, m.install.packageName, m.source, version)
    ensure(Array.isArray(m.tools) && m.tools.length <= 64 && m.tools.every(item => typeof item === 'string' && item.length <= 64 && toolName.test(item)) &&
      new Set(m.tools).size === m.tools.length, 'INVALID_PLUGIN_MANIFEST')
    ensure(Array.isArray(m.setup.credentials) && m.setup.credentials.length === 0 && m.permissions.credentials.length === 0, 'INVALID_PLUGIN_MANIFEST')
  }
  return { kind: 'plugin', id: m.id, version, name: m.name, description: m.description, license: m.license,
    publisher: m.publisher.displayName, sha256: sha256(data), bytes: data.length, path }
}

export function inspectPackage(path: string, bytes: Buffer) {
  const kind = packageKind(path)
  ensure(kind, 'INVALID_PACKAGE_PATH')
  if (kind === 'plugin') {
    ensure(bytes.length <= 32 * 1024, 'ARCHIVE_TOO_LARGE')
    return inspectPlugin(path, bytes)
  }
  return kind === 'agent' ? inspectAgent(path, bytes) : inspectSkill(path, bytes)
}
