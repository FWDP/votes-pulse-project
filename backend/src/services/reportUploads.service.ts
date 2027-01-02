import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { RequestValidationError } from '../middleware/security'

export const uploadDirectory = path.resolve(process.cwd(), 'backend', 'uploads')
export const attachmentRoute = '/api/reports/files/'

const formats: Record<string, { extensions: string[]; matches: (header: Buffer) => boolean }> = {
  'image/jpeg': { extensions: ['.jpg', '.jpeg'], matches: header => header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  'image/png': { extensions: ['.png'], matches: header => header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  'image/webp': { extensions: ['.webp'], matches: header => header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP' },
  'application/pdf': { extensions: ['.pdf'], matches: header => header.toString('ascii', 0, 5) === '%PDF-' },
  'application/zip': { extensions: ['.zip'], matches: header => [0x04034b50, 0x06054b50, 0x08074b50].includes(header.length >= 4 ? header.readUInt32LE(0) : 0) },
}
for (const [mime, extension] of [
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
]) formats[mime] = { ...formats['application/zip'], extensions: [extension] }
for (const [mime, extension] of [['application/msword', '.doc'], ['application/vnd.ms-excel', '.xls']]) {
  formats[mime] = { extensions: [extension], matches: header => header.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex')) }
}

export function validateUploadMetadata(name: string, mime: string): string {
  const extension = path.extname(name).toLowerCase()
  if (!name || name.length > 200 || !formats[mime]?.extensions.includes(extension)) {
    throw new RequestValidationError('Unsupported attachment type or filename. Use JPEG, PNG, WebP, PDF, ZIP, or supported Office documents.', 415)
  }
  return extension
}

export function uploadOwnerPrefix(tenantId: string, workspaceId: string, userId: string): string {
  const tenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
  const owner = createHash('sha256').update(JSON.stringify([tenantId, workspaceId, userId])).digest('hex').slice(0, 24)
  return `${tenant}-${owner}-`
}

export function filenameFromAttachmentUrl(value: string): string {
  const filename = value.startsWith(attachmentRoute) ? value.slice(attachmentRoute.length) : ''
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,239}$/.test(filename)) throw new RequestValidationError('Invalid attachment reference.')
  return filename
}

export async function attachmentFile(filename: string): Promise<string> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,239}$/.test(filename)) throw new RequestValidationError('Attachment not found.', 404)
  const file = path.join(uploadDirectory, filename)
  const stat = await fs.lstat(file).catch(() => null)
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new RequestValidationError('Attachment not found.', 404)
  return file
}

export function validateUploadHeader(name: string, mime: string, header: Buffer): void {
  validateUploadMetadata(name, mime)
  if (!formats[mime]?.matches(header)) throw new RequestValidationError('Attachment contents do not match the declared file type.', 415)
}

export async function validateUploadContent(file: Express.Multer.File): Promise<void> {
  validateUploadMetadata(file.originalname, file.mimetype)
  const handle = await fs.open(file.path, 'r')
  try {
    const header = Buffer.alloc(32)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (!formats[file.mimetype].matches(header.subarray(0, bytesRead))) throw new RequestValidationError('Attachment contents do not match the declared file type.', 415)
  } finally { await handle.close() }
}
