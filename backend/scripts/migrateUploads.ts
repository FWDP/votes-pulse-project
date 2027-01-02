import fs from 'node:fs/promises'
import { query, close } from '../src/db'
import { attachmentFile, filenameFromAttachmentUrl, uploadOwnerPrefix } from '../src/services/reportUploads.service'
import { importLegacyObject } from '../src/services/objectStorage.service'

// Run on the old host, against the restored target DB. Never removes local files.
const apply=process.argv.includes('--apply')
let failed=0
try {
  const { rows }=await query('SELECT tenant_id,workspace_id,payload FROM field_reports')
  const files=new Map<string,any[]>()
  for(const row of rows) for(const item of row.payload.attachments || []) {
    if(!item.remoteUrl?.startsWith('/api/reports/files/')) continue
    const filename=filenameFromAttachmentUrl(item.remoteUrl)
    const candidates=files.get(filename) || []
    candidates.push({row,item}); files.set(filename,candidates)
  }
  const totals:Record<string,number>={}
  for(const [filename,candidates] of files) {
    try {
      const source=candidates.find(({row})=>row.payload.reporter?.id && filename.startsWith(uploadOwnerPrefix(row.tenant_id,row.workspace_id,row.payload.reporter.id)))
      if(!source) throw new Error('Cannot establish original owner.')
      const {row,item}=source
      const bytes=await fs.readFile(await attachmentFile(filename))
      const result=await importLegacyObject({tenantId:row.tenant_id,workspaceId:row.workspace_id,userId:row.payload.reporter.id},filename,item.name,item.mimeType || item.type,bytes,apply)
      totals[result]=(totals[result] || 0)+1
    } catch { failed++; console.error(`Attachment migration failed: ${filename}`) }
  }
  console.log({mode:apply?'apply':'dry-run',...totals,failed})
  if(failed) process.exitCode=1
} finally { await close() }
