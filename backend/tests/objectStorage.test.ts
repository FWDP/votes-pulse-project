import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import { createHash } from 'node:crypto'
import { Pool } from 'pg'
import { S3Client, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'

process.env.DATABASE_URL='postgres://fixture:fixture@localhost/fixture'
Object.assign(process.env,{UPLOAD_STORAGE:'s3',S3_ENDPOINT:'https://fixture.storage.supabase.co/storage/v1/s3',S3_BUCKET:'private-reports',S3_REGION:'us-east-1',S3_ACCESS_KEY_ID:'fixture',S3_SECRET_ACCESS_KEY:'fixture',S3_FORCE_PATH_STYLE:'true'})
const records=new Map<string,any>()
const objects=new Map<string,{bytes:Buffer;etag:string}>()
const scope={tenantId:'tenant',workspaceId:'workspace',userId:'user'}
let replaceBeforeCopy=false
Pool.prototype.query=(async (sql:string,args:any[])=>{
  if(sql.startsWith('INSERT INTO report_uploads')) {
    const [filename,tenant_id,workspace_id,user_id,original_name,mime_type,expected_size,staging_key]=args
    records.set(filename,{filename,tenant_id,workspace_id,user_id,original_name,mime_type,expected_size,staging_key,state:'pending',expires_at:new Date(Date.now()+900000)})
    return {rows:[],rowCount:1}
  }
  const row=records.get(args[0])
  if(sql.startsWith('SELECT')) return {rows:row && (!sql.includes("state='ready'") || row.state==='ready' && row.tenant_id===args[1] && row.workspace_id===args[2])?[{...row}]:[]}
  if(sql.includes("SET state='rejected'")) {row.state='rejected';return {rows:[]}}
  if(sql.includes('SET object_key=')) {
    if(row.state!=='pending') return {rows:[]}
    Object.assign(row,{object_key:args[1],sha256:args[2],state:'ready'});return {rows:[{...row}]}
  }
  throw new Error('Unexpected fixture query')
}) as any
S3Client.prototype.send=(async(command:any)=>{
  const {Key,CopySourceIfMatch}=command.input
  if(command instanceof GetObjectCommand) {
    const value=objects.get(Key); assert.ok(value)
    return {ContentLength:value.bytes.length,ETag:value.etag,Body:Readable.from([value.bytes])}
  }
  if(command instanceof CopyObjectCommand) {
    const source=decodeURIComponent(command.input.CopySource!).split('/').slice(1).join('/')
    const value=objects.get(source); assert.ok(value)
    if(replaceBeforeCopy || value.etag!==CopySourceIfMatch) throw new Error('Precondition failed')
    objects.set(Key,{...value});return {}
  }
  if(command instanceof DeleteObjectCommand) {objects.delete(Key);return {}}
  throw new Error('Unexpected storage command')
}) as any
const {prepareObjectUploads,finishObjectUpload,readyObject,streamObject}=await import('../src/services/objectStorage.service')
const pdf=Buffer.from('%PDF-1.4\nfixture')
async function staged(bytes=pdf) {
  const [file]=await prepareObjectUploads(scope,[{name:'evidence.pdf',type:'application/pdf',size:bytes.length}])
  const row=records.get(file.filename)
  objects.set(row.staging_key,{bytes,etag:'"fixture-version"'})
  return {file,row}
}
test('Supabase-compatible private uploads validate and publish immutable attachments',async()=>{
  const {file,row}=await staged()
  const url=new URL(file.url)
  assert.equal(url.origin,'https://fixture.storage.supabase.co')
  assert.ok(url.pathname.includes('/storage/v1/s3/private-reports/staging/'))
  assert.equal(url.searchParams.get('X-Amz-Expires'),'300')
  await assert.rejects(readyObject(file.filename,scope),/not found/)
  await assert.rejects(finishObjectUpload({...scope,userId:'other'},file.filename),/not found/)
  const result=await finishObjectUpload(scope,file.filename)
  assert.equal(result.sha256,createHash('sha256').update(pdf).digest('hex'))
  assert.equal(result.path,'/api/reports/files/'+file.filename)
  assert.ok(row.object_key.startsWith('attachments/'))
  assert.equal(objects.has(row.staging_key),false)
  objects.set(row.staging_key,{bytes:Buffer.from('replacement'),etag:'"new"'})
  assert.equal((await finishObjectUpload(scope,file.filename)).sha256,result.sha256)
  const stored=await readyObject(file.filename,scope)
  const downloaded=await streamObject(stored)
  const chunks:Buffer[]=[];for await(const chunk of downloaded.Body as any) chunks.push(chunk)
  assert.deepEqual(Buffer.concat(chunks),pdf)
  await assert.rejects(readyObject(file.filename,{...scope,workspaceId:'other'}),/not found/)
})
test('invalid content and changed staging versions cannot become ready',async()=>{
  const invalid=await staged(Buffer.from('not a pdf'))
  await assert.rejects(finishObjectUpload(scope,invalid.file.filename),/contents/)
  assert.equal(invalid.row.state,'rejected')
  assert.equal(objects.has(invalid.row.staging_key),false)
  const changed=await staged();replaceBeforeCopy=true
  try {await assert.rejects(finishObjectUpload(scope,changed.file.filename),/Precondition/)}
  finally {replaceBeforeCopy=false}
  assert.equal(changed.row.state,'pending')
})
test('metadata and size limits are enforced before issuing upload URLs',async()=>{
  await assert.rejects(prepareObjectUploads(scope,[{name:'script.html',type:'text/html',size:1}]),/Unsupported/)
  await assert.rejects(prepareObjectUploads(scope,[{name:'big.pdf',type:'application/pdf',size:16*1024*1024}]),/15 MB/)
  await assert.rejects(prepareObjectUploads(scope,Array.from({length:2},()=>({name:'big.pdf',type:'application/pdf',size:11*1024*1024}))),/20 MB/)
})

test('upload CSP permits only the configured HTTPS storage origin',async()=>{
  const {webContentSecurityPolicy}=await import('../../shared/securityPolicy')
  const policy=webContentSecurityPolicy(undefined,'https://fixture.storage.supabase.co')
  assert.ok(policy.includes("connect-src 'self' https://fixture.storage.supabase.co"))
  assert.throws(()=>webContentSecurityPolicy(undefined,'http://fixture.storage.supabase.co'),/HTTPS/)
  assert.throws(()=>webContentSecurityPolicy(undefined,'https://user:password@fixture.storage.supabase.co'),/HTTPS/)
})
