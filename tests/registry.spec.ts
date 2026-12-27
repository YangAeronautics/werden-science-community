import { crc32 } from 'node:zlib'
import test from 'node:test'
const readFileSyncText = (p: string) => execFileSync('node', ['-e', 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8"))', p], { encoding: 'utf8' })
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_ARCHIVE, RegistryError, readArchive, sha256 } from '../scripts/archive.ts'
import { MAX_INDEX, checkPr, local } from '../scripts/registry.ts'
import { inspectPackage, packagePath } from '../scripts/package.ts'

function git(root: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'init.defaultBranch=main', '-C', root, ...args], { encoding: 'utf8' }).trim()
}
test('empty registry path policy is strict', () => {
  assert.equal(packagePath('packages/yangaeronautics/werden-evidence-review/1.0.0/agent.werden-agent.zip'), true)
  assert.equal(packagePath('packages/Example/reviewer/1.0.0/agent.werden-agent.zip'), false)
  assert.equal(packagePath('packages/example/reviewer/1.0/agent.werden-agent.zip'), false)
  assert.equal(packagePath('packages/example/reviewer/1.0.0/agent.werden-agent.exe'), false)
  assert.equal(packagePath('packages/example/reviewer/1.0.0/skill.werden-skill.zip'), true)
  assert.equal(packagePath('packages/example/reviewer/1.0.0/plugin.werden-plugin.json'), true)
  assert.equal(packagePath('packages/example/reviewer/1.0.0/plugin.werden-plugin.exe'), false)
})
test('archive and index sizes are bounded before parsing', () => {
  assert.equal(MAX_INDEX, 1024 * 1024)
  assert.throws(() => readArchive(Buffer.alloc(MAX_ARCHIVE + 1)), (e: unknown) => e instanceof RegistryError && e.code === 'ARCHIVE_TOO_LARGE')
  assert.equal(sha256(Buffer.from('ok')).length, 64)
})

// A deterministic data-only test archive, constructed independently of the workbench.
function sample() {
  const agent = {id:'sample',kind:'custom',name:'Reviewer',role:'Check evidence',model:'auto',runtime:'dsh-native',
    tone:1,mode:'primary',skills:[],plugins:[],mcpServers:[],systemPrompt:'Use only public evidence.',
    permissions:{default:'restrict',mcp:'deny',write_werden_dir:'deny',overrides:{}}}
  const body = Buffer.from(JSON.stringify(agent))
  const manifest = {schemaVersion:'werden-agent-bundle.v1',kind:'bundle',id:'community/example/sample',name:agent.name,
    description:agent.role,version:'1.0.0',license:'MIT',publisher:{id:'example',displayName:'Example'},entryAgentId:'sample',
    permissions:{write:'restrict',network:'none',subprocess:false,credentials:[],dataScopes:['werden-session']},
    dependencies:{skills:[],plugins:[],mcp:[]},compatibility:{runtimes:['dsh-native']},provenance:{source:'local'},
    artifacts:[{path:'agents/sample.json',sha256:sha256(body),bytes:body.length}]}
  const files: Buffer[] = [], directory: Buffer[] = []
  let size = 0
  for (const [path, data] of [['agents/sample.json',body],['manifest.json',Buffer.from(JSON.stringify(manifest))]] as const) {
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4); header.writeUInt16LE(2048,6); header.writeUInt16LE(33,12)
    header.writeUInt32LE(crc32(data),14); header.writeUInt32LE(data.length,18); header.writeUInt32LE(data.length,22)
    header.writeUInt16LE(path.length,26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50); record.writeUInt16LE(20,4); header.copy(record,6,4,30); record.writeUInt32LE(size,42)
    files.push(header,Buffer.from(path),data); directory.push(record,Buffer.from(path)); size += 30 + path.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(2,8); end.writeUInt16LE(2,10)
  end.writeUInt32LE(Buffer.concat(directory).length,12); end.writeUInt32LE(size,16)
  return Buffer.concat([...files,...directory,end])
}

test('accepts an indexed contribution; rejects protected edits and rewriting an existing version', () => {
  const root = mkdtempSync(join(tmpdir(),'community-test-'))
  const path = 'packages/example/sample/1.0.0/agent.werden-agent.zip'
  const commit = (...paths:string[]) => {
    git(root,'add','--',...paths); git(root,'commit','-qm','test(registry): record fixture')
    return git(root,'rev-parse','HEAD')
  }
  try {
    git(root,'init','-q'); git(root,'config','user.email','fixture@example.invalid'); git(root,'config','user.name','Fixture')
    git(root,'config','core.autocrlf','false')
    writeFileSync(join(root,'README.md'),'baseline'); local(root,'generate')
    const base = commit('README.md','registry.json')
    mkdirSync(join(root,'packages/example/sample/1.0.0'),{recursive:true})
    writeFileSync(join(root,path),sample()); local(root,'generate'); local(root,'check')
    const index = JSON.parse(readFileSyncText(join(root,'registry.json')))
    assert.equal(index.schemaVersion, 2)
    assert.equal(index.items[0].kind, 'agent')
    const head = commit(path,'registry.json'); checkPr(root,base,head)
    writeFileSync(join(root,'README.md'),'changed')
    assert.throws(() => checkPr(root,base,commit('README.md')), (e:unknown) => e instanceof RegistryError && e.code === 'PROTECTED_PATH')
    writeFileSync(join(root,'README.md'),'baseline'); writeFileSync(join(root,path),'changed'); writeFileSync(join(root,'registry.json'),'{}')
    assert.throws(() => checkPr(root,head,commit('README.md',path,'registry.json')), (e:unknown) => e instanceof RegistryError && e.code === 'IMMUTABLE_VERSION')
  } finally { rmSync(root,{recursive:true,force:true}) }
})


function makeZip(entries: [string, Buffer][]) {
  const files: Buffer[] = [], directory: Buffer[] = []
  let size = 0
  for (const [name, data] of entries.slice().sort(([a], [b]) => a < b ? -1 : 1)) {
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4); header.writeUInt16LE(2048,6); header.writeUInt16LE(33,12)
    header.writeUInt32LE(crc32(data),14); header.writeUInt32LE(data.length,18); header.writeUInt32LE(data.length,22); header.writeUInt16LE(name.length,26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50); record.writeUInt16LE(20,4); header.copy(record,6,4,30); record.writeUInt32LE(size,42)
    files.push(header, Buffer.from(name), data); directory.push(record, Buffer.from(name)); size += 30 + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length,8); end.writeUInt16LE(entries.length,10)
  end.writeUInt32LE(Buffer.concat(directory).length,12); end.writeUInt32LE(size,16)
  return Buffer.concat([...files, ...directory, end])
}
test('accepts validated skill and metadata-only plugin packages', () => {
  const content = '---\nname: evidence-check\ndescription: Check public evidence\n---\nRead only public evidence.'
  const body = Buffer.from(content)
  const manifest = {schemaVersion:'werden-skill.v1',id:'evidence-check',name:'Evidence check',version:'1.0.0',publisher:{id:'example',displayName:'Example'},license:'MIT',description:'Check evidence',artifact:{path:'SKILL.md',bytes:body.length,sha256:sha256(body)},compatibility:{runtimes:['dsh-native']},provenance:{source:'local'}}
  const zip = makeZip([['manifest.json', Buffer.from(JSON.stringify(manifest))], ['skills/evidence-check/SKILL.md', body]])
  const skillPath = 'packages/example/evidence-check/1.0.0/skill.werden-skill.zip'
  assert.equal(inspectPackage(skillPath, zip).kind, 'skill')
  const plugin = {schemaVersion:'werden-plugin.v1',id:'community/example/exporter',name:'Exporter',version:'1.0.0',publisher:{id:'example',displayName:'Example'},license:'MIT',description:'Export plugin metadata',compatibility:{dsh:'>=0.2.2-rc.5 <0.3.0-0'},source:{type:'npm',package:'@example/exporter',url:'https://www.npmjs.com/package/@example/exporter'},permissions:{network:'none',subprocess:false,credentials:[]},provenance:{source:'local'}}
  const pluginPath = 'packages/example/exporter/1.0.0/plugin.werden-plugin.json'
  assert.equal(inspectPackage(pluginPath, Buffer.from(JSON.stringify(plugin))).kind, 'plugin')
  assert.throws(() => inspectPackage(pluginPath, Buffer.from(JSON.stringify({...plugin, description:'token=sk-test-12345678901234567890'}))), (e: unknown) => e instanceof RegistryError && e.code === 'SECRET_FOUND')
  assert.throws(() => inspectPackage(skillPath, makeZip([['manifest.json', Buffer.from(JSON.stringify(manifest))], ['skills/evidence-check/SKILL.md', Buffer.from(content.replace('Read only', 'Bearer abcdefghijklmnop'))]])), (e: unknown) => e instanceof RegistryError && ['ARTIFACT_MISMATCH', 'SECRET_FOUND'].includes(e.code))
})
test('accepts pinned werden-plugin.v2 manifests and keeps v1 readable', () => {
  const pluginV1 = {schemaVersion:'werden-plugin.v1',id:'community/example/exporter',name:'Exporter',version:'1.0.0',publisher:{id:'example',displayName:'Example'},license:'MIT',description:'Export plugin metadata',compatibility:{dsh:'>=0.2.2-rc.5 <0.3.0-0'},source:{type:'npm',package:'@example/exporter',url:'https://www.npmjs.com/package/@example/exporter'},permissions:{network:'none',subprocess:false,credentials:[]},provenance:{source:'local'}}
  const pluginPath = 'packages/example/exporter/1.0.0/plugin.werden-plugin.json'
  assert.equal(inspectPackage(pluginPath, Buffer.from(JSON.stringify(pluginV1))).kind, 'plugin')
  const pluginV2 = {schemaVersion:'werden-plugin.v2',id:'community/example/exporter',name:'Exporter',version:'1.0.0',publisher:{id:'example',displayName:'Example'},license:'MIT',description:'Pinned exporter bundle',compatibility:{dsh:'>=0.3.0-rc.1 <0.4.0-0'},source:{type:'npm',package:'@example/exporter',url:'https://www.npmjs.com/package/@example/exporter'},permissions:{network:'none',subprocess:false,credentials:[]},provenance:{source:'local'},runtime:'dsh-bundle',install:{packageName:'@example/exporter',spec:'@example/exporter@1.0.0'},tools:['export_run'],setup:{credentials:[]}}
  assert.equal(inspectPackage(pluginPath, Buffer.from(JSON.stringify(pluginV2))).kind, 'plugin')
  const pluginV2Git = {...pluginV2, source:{type:'github',repository:'example/exporter',url:'https://github.com/example/exporter'}, install:{packageName:'@example/exporter',spec:'github:example/exporter#0123456789abcdef0123456789abcdef01234567'}}
  assert.equal(inspectPackage(pluginPath, Buffer.from(JSON.stringify(pluginV2Git))).kind, 'plugin')
  assert.equal(inspectPackage(pluginPath, Buffer.from(JSON.stringify({...pluginV2Git, install:{packageName:'@example/exporter',spec:'git+https://github.com/example/exporter.git#0123456789abcdef0123456789abcdef01234567'}}))).kind, 'plugin')
  const reject = (value: unknown, code: string) => assert.throws(() => inspectPackage(pluginPath, Buffer.from(JSON.stringify(value))), (e: unknown) => e instanceof RegistryError && e.code === code)
  reject({...pluginV2, install:{packageName:'@example/exporter',spec:'@example/exporter@^1.0.0'}}, 'INVALID_PLUGIN_INSTALL')
  reject({...pluginV2, install:{packageName:'@example/exporter',spec:'@example/exporter'}}, 'INVALID_PLUGIN_INSTALL')
  reject({...pluginV2Git, install:{packageName:'@example/exporter',spec:'github:example/exporter'}}, 'INVALID_PLUGIN_INSTALL')
  reject({...pluginV2Git, install:{packageName:'@example/exporter',spec:'github:example/exporter#main'}}, 'INVALID_PLUGIN_INSTALL')
  reject({...pluginV2Git, install:{packageName:'@example/exporter',spec:'github:example/exporter#v1.0.0'}}, 'INVALID_PLUGIN_INSTALL')
  reject({...pluginV2Git, install:{packageName:'@example/exporter',spec:'github:other/exporter#0123456789abcdef0123456789abcdef01234567'}}, 'INVALID_PLUGIN_INSTALL')
  reject({...pluginV2Git, install:{packageName:'@example/exporter',spec:'https://github.com/example/exporter/archive/0123456789abcdef0123456789abcdef01234567.tar.gz#0123456789abcdef0123456789abcdef01234567'}}, 'INVALID_PLUGIN_INSTALL')
  reject({...pluginV2, runtime:'mcp'}, 'INVALID_PLUGIN_MANIFEST')
  reject({...pluginV2, setup:{credentials:['API_KEY']}}, 'INVALID_PLUGIN_MANIFEST')
  reject({...pluginV2, permissions:{network:'none',subprocess:false,credentials:['API_KEY']}}, 'INVALID_PLUGIN_MANIFEST')
  reject({...pluginV2, schemaVersion:'werden-plugin.v3'}, 'INVALID_PLUGIN_MANIFEST')
  reject({...pluginV2, description:'token=sk-test-12345678901234567890'}, 'SECRET_FOUND')
  reject({...pluginV1, runtime:'dsh-bundle'}, 'INVALID_FIELDS')
  assert.equal(packagePath('packages/example/exporter/1.0.0/plugin.js'), false)
  assert.throws(() => inspectPackage(pluginPath, Buffer.alloc(32 * 1024 + 1)), (e: unknown) => e instanceof RegistryError && e.code === 'ARCHIVE_TOO_LARGE')
})
