import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { S3Client, PutObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { query } from '../db'
import { RequestValidationError } from '../middleware/security'
import { attachmentRoute, uploadOwnerPrefix, validateUploadMetadata, validateUploadHeader } from './reportUploads.service'

export const cloudUploads = () => process.env.UPLOAD_STORAGE === 's3'
export type UploadScope = { tenantId: string; workspaceId: string; userId: string }
let client: S3Client | undefined
export function objectStorage() {
  if (!process.env.S3_BUCKET || !process.env.S3_REGION || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) throw new RequestValidationError('Object storage is not configured.', 503)
  if (process.env.S3_ENDPOINT && new URL(process.env.S3_ENDPOINT).protocol !== 'https:') throw new RequestValidationError('Object storage requires HTTPS.', 503)
  client ??= new S3Client({ region: process.env.S3_REGION, endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY },
    requestHandler: { connectionTimeout: 5000, requestTimeout: 60000 }, maxAttempts: 2,
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  })
  return client
}
const bucket = () => process.env.S3_BUCKET!
const owned = (row: any, scope: UploadScope) => row.tenant_id === scope.tenantId && row.workspace_id === scope.workspaceId && row.user_id === scope.userId
const attachment = (row: any) => ({ id: `attachment-${row.filename}`, name: row.original_name, mimeType: row.mime_type, type: row.mime_type,
  kind: row.mime_type.startsWith('image/') ? 'image' : 'document', size: row.expected_size, storedName: row.filename,
  uploadStatus: 'uploaded', remoteUrl: attachmentRoute + row.filename, path: attachmentRoute + row.filename, sha256: row.sha256 })

export async function prepareObjectUploads(scope: UploadScope, value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 10) throw new RequestValidationError('Choose 1–10 attachments.')
  const files = value.map(file => {
    if (!file || typeof file.name !== 'string' || typeof file.type !== 'string') throw new RequestValidationError('Invalid attachment metadata.')
    validateUploadMetadata(file.name, file.type)
    if (!Number.isInteger(file.size) || file.size <= 0 || file.size > 15 * 1024 * 1024) throw new RequestValidationError('Each attachment must be at most 15 MB.', 413)
    return { name: file.name as string, type: file.type as string, size: file.size as number }
  })
  if (files.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) throw new RequestValidationError('Attachments must total no more than 20 MB.', 413)
  const storage = objectStorage()
  return Promise.all(files.map(async file => {
    const filename = uploadOwnerPrefix(scope.tenantId, scope.workspaceId, scope.userId) + randomUUID() + path.extname(file.name).toLowerCase()
    const staging = `staging/${filename}`
    await query(`INSERT INTO report_uploads(filename,tenant_id,workspace_id,user_id,original_name,mime_type,expected_size,staging_key,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '15 minutes')`, [filename,scope.tenantId,scope.workspaceId,scope.userId,file.name,file.type,file.size,staging])
    const url = await getSignedUrl(storage,new PutObjectCommand({ Bucket: bucket(), Key: staging, ContentType: file.type, ContentLength: file.size }),{ expiresIn: 300 })
    return { filename, url, contentType: file.type }
  }))
}

export async function readyObject(filename: string, scope: Pick<UploadScope,'tenantId'|'workspaceId'>) {
  const { rows } = await query("SELECT * FROM report_uploads WHERE filename=$1 AND tenant_id=$2 AND workspace_id=$3 AND state='ready'",[filename,scope.tenantId,scope.workspaceId])
  if (!rows[0]) throw new RequestValidationError('Attachment not found.',404)
  return rows[0]
}

export async function finishObjectUpload(scope: UploadScope, filename: unknown) {
  if (typeof filename !== 'string' || filename.length > 240) throw new RequestValidationError('Invalid attachment.')
  const { rows } = await query('SELECT * FROM report_uploads WHERE filename=$1',[filename])
  const row=rows[0]
  if (!row || !owned(row,scope)) throw new RequestValidationError('Attachment not found.',404)
  if (row.state === 'ready') return attachment(row)
  if (row.state !== 'pending' || new Date(row.expires_at).getTime() < Date.now()) throw new RequestValidationError('Upload expired. Select the file again.',410)
  const storage=objectStorage()
  const result=await storage.send(new GetObjectCommand({Bucket:bucket(),Key:row.staging_key}),{abortSignal:AbortSignal.timeout(60000)})
  if (result.ContentLength !== row.expected_size || !result.Body || !result.ETag) throw new RequestValidationError('Uploaded file size does not match.',415)
  const hash=createHash('sha256'); let size=0; let header=Buffer.alloc(0)
  for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
    const bytes=Buffer.from(chunk); size+=bytes.length
    if (size>row.expected_size) throw new RequestValidationError('Uploaded file exceeds its declared size.',413)
    if(header.length<32) header=Buffer.concat([header,bytes.subarray(0,32-header.length)])
    hash.update(bytes)
  }
  if(size!==row.expected_size) throw new RequestValidationError('Incomplete upload.',415)
  try { validateUploadHeader(row.original_name,row.mime_type,header) }
  catch(error) {
    await query("UPDATE report_uploads SET state='rejected' WHERE filename=$1 AND state='pending'",[filename])
    await storage.send(new DeleteObjectCommand({Bucket:bucket(),Key:row.staging_key})).catch(()=>undefined)
    throw error
  }
  // Promote an immutable, verified copy. Reusing a signed staging PUT cannot
  // replace a published attachment. Each finalization uses a distinct key.
  const key=`attachments/${randomUUID()}/${filename}`
  await storage.send(new CopyObjectCommand({Bucket:bucket(),Key:key,CopySource:encodeURIComponent(`${bucket()}/${row.staging_key}`),CopySourceIfMatch:result.ETag}))
  const updated=await query(`UPDATE report_uploads SET object_key=$2,sha256=$3,state='ready'
    WHERE filename=$1 AND state='pending' RETURNING *`,[filename,key,hash.digest('hex')])
  if(!updated.rows[0]) {
    await storage.send(new DeleteObjectCommand({Bucket:bucket(),Key:key})).catch(()=>undefined)
    return attachment(await readyObject(filename,scope))
  }
  await storage.send(new DeleteObjectCommand({Bucket:bucket(),Key:row.staging_key})).catch(()=>undefined)
  return attachment(updated.rows[0])
}

export async function streamObject(row: any) {
  return objectStorage().send(new GetObjectCommand({Bucket:bucket(),Key:row.object_key}),{abortSignal:AbortSignal.timeout(60000)})
}

// Operational cleanup: signed PUTs expire before these rows become eligible.
export async function cleanupObjectUploads() {
  const storage = objectStorage()
  const { rows } = await query("SELECT filename,staging_key FROM report_uploads WHERE state<>'ready' AND expires_at<now() ORDER BY expires_at LIMIT 500")
  let removed = 0
  for (const row of rows) {
    await storage.send(new DeleteObjectCommand({Bucket:bucket(),Key:row.staging_key}))
    const result = await query("DELETE FROM report_uploads WHERE filename=$1 AND state<>'ready' AND expires_at<now()",[row.filename])
    removed += result.rowCount || 0
  }
  return removed
}

export async function importLegacyObject(scope: UploadScope, filename: string, name: string, mime: string, bytes: Buffer, apply: boolean) {
  if (!filename.startsWith(uploadOwnerPrefix(scope.tenantId,scope.workspaceId,scope.userId))) throw new Error('Legacy attachment owner does not match.')
  if (!bytes.length || bytes.length>15*1024*1024) throw new Error('Invalid legacy attachment size.')
  validateUploadHeader(name,mime,bytes.subarray(0,32))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const { rows } = await query('SELECT * FROM report_uploads WHERE filename=$1',[filename])
  if (rows[0]) {
    if (!owned(rows[0],scope) || rows[0].state!=='ready' || rows[0].sha256!==sha256) throw new Error('Existing attachment conflicts with legacy file.')
    return 'existing'
  }
  if (!apply) return 'validated'
  const storage=objectStorage(); const key=`attachments/${randomUUID()}/${filename}`
  await storage.send(new PutObjectCommand({Bucket:bucket(),Key:key,Body:bytes,ContentType:mime,ContentLength:bytes.length}))
  try {
    await query(`INSERT INTO report_uploads(filename,tenant_id,workspace_id,user_id,original_name,mime_type,expected_size,staging_key,object_key,sha256,state,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ready',now())`,[filename,scope.tenantId,scope.workspaceId,scope.userId,name,mime,bytes.length,`legacy/${filename}`,key,sha256])
  } catch (error) {
    await storage.send(new DeleteObjectCommand({Bucket:bucket(),Key:key})).catch(()=>undefined)
    throw error
  }
  return 'imported'
}
