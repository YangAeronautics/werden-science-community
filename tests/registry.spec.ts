import { crc32 } from 'node:zlib'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_ARCHIVE, RegistryError, readArchive, sha256 } from '../scripts/archive.ts'
import { MAX_INDEX, checkPr, local } from '../scripts/registry.ts'
import { packagePath } from '../scripts/package.ts'

function git(root: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'init.defaultBranch=main', '-C', root, ...args], { encoding: 'utf8' }).trim()
}
test('empty registry path policy is strict', () => {
  assert.equal(packagePath('packages/yangaeronautics/werden-evidence-review/1.0.0/agent.werden-agent.zip'), true)
  assert.equal(packagePath('packages/Example/reviewer/1.0.0/agent.werden-agent.zip'), false)
  assert.equal(packagePath('packages/example/reviewer/1.0/agent.werden-agent.zip'), false)
  assert.equal(packagePath('packages/example/reviewer/1.0.0/agent.werden-agent.exe'), false)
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
    const head = commit(path,'registry.json'); checkPr(root,base,head)
    writeFileSync(join(root,'README.md'),'changed')
    assert.throws(() => checkPr(root,base,commit('README.md')), (e:unknown) => e instanceof RegistryError && e.code === 'PROTECTED_PATH')
    writeFileSync(join(root,'README.md'),'baseline'); writeFileSync(join(root,path),'changed'); writeFileSync(join(root,'registry.json'),'{}')
    assert.throws(() => checkPr(root,head,commit('README.md',path,'registry.json')), (e:unknown) => e instanceof RegistryError && e.code === 'IMMUTABLE_VERSION')
  } finally { rmSync(root,{recursive:true,force:true}) }
})
