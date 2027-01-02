import fs from 'fs'
import path from 'path'
import { createHash, randomUUID } from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { cloudUploads, prepareObjectUploads, finishObjectUpload, readyObject, streamObject } from '../services/objectStorage.service'

import { requireSession, type AuthRequest } from '../middleware/auth'
import {
  createFieldReport,
  FieldReportConflictError,
  canAccessReportAttachment,
  getFieldReport,
  listFieldReportRecipients,
  listFieldReportTopics,
  listFieldReports,
  reviseFieldReportEvidence,
  synchronizeFieldReportRecipients,
  updateFieldReport,
} from '../services/fieldReports.service'
import {
  validateFieldReportPayload,
  type FieldReport,
  type FieldReportEvidenceRevisionInput,
  type FieldReportStatus,
  type FieldReportAttachment,
} from '../../../shared/fieldReports'
import { createRateLimiter, RequestValidationError } from '../middleware/security'
import { attachmentFile, attachmentRoute, filenameFromAttachmentUrl, uploadOwnerPrefix, validateUploadContent, validateUploadMetadata } from '../services/reportUploads.service'

const router = Router()
const uploadDir = path.resolve(process.cwd(), 'backend', 'uploads')

if (!cloudUploads() && !process.env.VERCEL) fs.mkdirSync(uploadDir, { recursive: true })

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, uploadDir)
  },
  filename: (_req, file, callback) => {
    const request = _req as AuthRequest
    const scope = getScope(request)
    const prefix = uploadOwnerPrefix(scope.tenantId, scope.workspaceId, request.auth!.user!.id!)
    callback(null, `${prefix}${randomUUID()}${path.extname(file.originalname).toLowerCase()}`)
  },
})

const upload = multer({
  storage,
  limits: {
    files: 10,
    fileSize: 15 * 1024 * 1024,
    fields: 0,
    parts: 10,
  },
  fileFilter: (_request, file, callback) => {
    try { validateUploadMetadata(file.originalname, file.mimetype); callback(null, true) }
    catch (error) { callback(error as Error) }
  },
})

const hashFile = (filePath: string) => new Promise<string>((resolve, reject) => {
  const hash = createHash('sha256')
  const stream = fs.createReadStream(filePath)
  stream.on('error', reject)
  stream.on('data', chunk => hash.update(chunk))
  stream.on('end', () => resolve(hash.digest('hex')))
})

router.use(requireSession)
router.use((request: AuthRequest, response, next) => {
  if (!request.auth?.user?.tenantId || !request.auth.user.workspaceId) return response.status(403).json({ error: 'An active workspace membership is required.' })
  next()
})

const getScope = (request: AuthRequest) => ({
  tenantId: request.auth!.user!.tenantId!,
  workspaceId: request.auth!.user!.workspaceId!,
})

const getViewer = (request: AuthRequest) => {
  const user = request.auth?.user
  const role = user?.role?.toLowerCase()
  return {
    id: user?.id ?? user?.userId,
    email: user?.email,
    displayName: user?.displayName,
    isSuperadmin: Boolean(
      user?.isSuperadmin ||
      role === 'superadmin' ||
      user?.roles?.some(candidate => candidate.toLowerCase() === 'superadmin'),
    ),
  }
}

async function authorizeAttachments(request: AuthRequest, attachments: FieldReportAttachment[]): Promise<FieldReportAttachment[]> {
  const scope = getScope(request)
  const prefix = uploadOwnerPrefix(scope.tenantId, scope.workspaceId, request.auth!.user!.id!)
  return Promise.all(attachments.map(async attachment => {
    if (!attachment || typeof attachment !== 'object') throw new RequestValidationError('Invalid attachment.')
    if (!attachment.remoteUrl) return { ...attachment, sha256: undefined }
    if (typeof attachment.remoteUrl !== 'string') throw new RequestValidationError('Invalid attachment reference.')
    const filename = filenameFromAttachmentUrl(attachment.remoteUrl)
    if (!filename.startsWith(prefix) && !await canAccessReportAttachment(scope, getViewer(request), attachment.remoteUrl)) {
      throw new RequestValidationError('Attachment is not available to this account.', 403)
    }
    return { ...attachment, sha256: cloudUploads() ? (await readyObject(filename, scope)).sha256 : await hashFile(await attachmentFile(filename)) }
  }))
}

router.get('/', async (request: AuthRequest, response) => {
  try {
    const data = await listFieldReports(getScope(request), getViewer(request))
    return response.json({ data, count: data.length })
  } catch (error) {
    console.error('Unable to list field reports:', error)
    return response.status(500).json({ error: 'Unable to list field reports.' })
  }
})

router.get('/recipients', async (request: AuthRequest, response) => {
  try {
    const data = await listFieldReportRecipients(getScope(request))
    return response.json({ data, count: data.length })
  } catch (error) {
    console.error('Unable to list Field Report recipients:', error)
    return response.status(500).json({ error: 'Unable to list Field Report recipients.' })
  }
})

router.get('/topics', async (request: AuthRequest, response) => {
  try {
    const data = await listFieldReportTopics(getScope(request))
    return response.json({ data, count: data.length })
  } catch (error) {
    console.error('Unable to list Field Report topics:', error)
    return response.status(500).json({ error: 'Unable to list Field Report topics.' })
  }
})

router.put('/recipients', async (request: AuthRequest, response) => {
  if (process.env.NODE_ENV === 'production' || !request.auth?.user?.isSuperadmin || process.env.MOBILE_AUTH_PROTOTYPE_ONLY !== 'true') {
    return response.status(403).json({ error: 'Web account synchronization is only available in prototype mode.' })
  }
  const accounts = Array.isArray(request.body?.accounts) ? request.body.accounts : null
  if (!accounts || accounts.length > 100) {
    return response.status(400).json({ error: 'accounts must contain at most 100 web users.' })
  }
  const invalid = accounts.some((account: unknown) => {
    if (!account || typeof account !== 'object') return true
    const candidate = account as Record<string, unknown>
    return typeof candidate.id !== 'string' ||
      typeof candidate.displayName !== 'string' ||
      typeof candidate.email !== 'string'
  })
  if (invalid) return response.status(400).json({ error: 'Each web account requires an id, displayName, and email.' })

  try {
    const data = await synchronizeFieldReportRecipients(getScope(request), accounts)
    return response.json({ data, count: data.length })
  } catch (error) {
    console.error('Unable to synchronize Field Report recipients:', error)
    return response.status(500).json({ error: 'Unable to synchronize Field Report recipients.' })
  }
})

router.post('/', async (request: AuthRequest, response) => {
  if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
    return response.status(400).json({ error: 'A JSON Field Report payload is required.' })
  }
  const user = request.auth?.user
  const submittedReport = request.body as FieldReport
  const submittedLocation = submittedReport.location ?? { label: '' }
  const assignedCoverageLabel = user?.coverageLabel
  const usesAssignedCoverage = submittedLocation.label === 'Assigned field coverage' ||
    Boolean(assignedCoverageLabel && submittedLocation.label === assignedCoverageLabel)
  const locationLabel = submittedLocation.label === 'Assigned field coverage' && assignedCoverageLabel
    ? assignedCoverageLabel
    : submittedLocation.label
  const report: FieldReport = {
    ...submittedReport,
    recipient: undefined,
    assignedTo: undefined,
    location: {
      ...submittedLocation,
      label: locationLabel,
      localityType: submittedLocation.localityType ?? (usesAssignedCoverage ? user?.localityType : undefined),
      regionCode: submittedLocation.regionCode ?? (usesAssignedCoverage ? user?.regionCode : undefined),
      regionName: submittedLocation.regionName ?? (usesAssignedCoverage ? user?.regionName : undefined),
      provinceCode: submittedLocation.provinceCode ?? (usesAssignedCoverage ? user?.provinceCode : undefined),
      provinceName: submittedLocation.provinceName ?? (usesAssignedCoverage ? user?.provinceName : undefined),
      localityCode: submittedLocation.localityCode ?? (usesAssignedCoverage ? user?.coverageCode : undefined),
      localityName: submittedLocation.localityName ?? (usesAssignedCoverage ? user?.localityName : undefined),
    },
    reporter: {
      id: user?.id ?? user?.userId ?? 'local-user',
      displayName: user?.displayName ?? user?.email ?? 'Field Reporter',
      email: user?.email,
    },
  }
  const errors = validateFieldReportPayload(report)
  if (errors.length) return response.status(400).json({ error: 'Invalid field report.', details: errors })

  try {
    report.attachments = await authorizeAttachments(request, report.attachments)
    if (submittedReport.recipient && !submittedReport.recipient.id) {
      return response.status(400).json({ error: 'Select a recipient from this workspace.' })
    }
    if (submittedReport.recipient?.id) {
      const recipients = await listFieldReportRecipients(getScope(request))
      const authorizedRecipient = recipients.find(recipient => recipient.id === submittedReport.recipient?.id)
      if (!authorizedRecipient) {
        return response.status(400).json({ error: 'The selected recipient is not available in this workspace.' })
      }
      report.recipient = authorizedRecipient
      report.assignedTo = authorizedRecipient.displayName
    }
    const data = await createFieldReport(getScope(request), report)
    return response.status(201).json({ data })
  } catch (error) {
    if (error instanceof FieldReportConflictError) return response.status(409).json({ error: error.message })
    if (error instanceof RequestValidationError) return response.status(error.status).json({ error: error.message })
    console.error('Unable to create field report:', error)
    return response.status(500).json({ error: 'Unable to create field report.' })
  }
})

router.get('/upload/config', (_request, response) => response.json({ storage: cloudUploads() ? 's3' : 'local' }))
router.post('/upload/prepare', createRateLimiter(10), async (request: AuthRequest, response) => {
  if (!cloudUploads()) return response.status(409).json({error:'Direct uploads are not enabled.'})
  const scope = {...getScope(request),userId:request.auth!.user!.id!}
  return response.json({uploads:await prepareObjectUploads(scope,request.body?.files)})
})
router.post('/upload/complete', createRateLimiter(100), async (request: AuthRequest, response) => {
  if (!cloudUploads()) return response.status(409).json({error:'Direct uploads are not enabled.'})
  const scope = {...getScope(request),userId:request.auth!.user!.id!}
  return response.json({file:await finishObjectUpload(scope,request.body?.filename)})
})
router.post('/upload', (request, response, next) => {
  if (cloudUploads() || process.env.VERCEL) return response.status(409).json({error:'Use the direct upload flow for object storage.'})
  next()
}, createRateLimiter(10), upload.array('attachments', 10), async (req, res) => {
  const files = req.files as Express.Multer.File[] | undefined ?? []
  try {
  if (!files.length) throw new RequestValidationError('Select at least one attachment.')
  if (files.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) throw new RequestValidationError('Attachments must total no more than 20 MB.', 413)
  await Promise.all(files.map(validateUploadContent))
  const uploaded = await Promise.all(files.map(async file => ({
    id: `attachment-${file.filename}`,
    kind: file.mimetype.startsWith('image/') ? 'image' : 'document',
    name: file.originalname,
    mimeType: file.mimetype,
    type: file.mimetype,
    size: file.size,
    storedName: file.filename,
    uploadStatus: 'uploaded',
    remoteUrl: `/api/reports/files/${file.filename}`,
    path: `/api/reports/files/${file.filename}`,
    sha256: await hashFile(file.path),
  })))

  res.json({ files: uploaded })
  } catch (error) {
    await Promise.all(files.map(file => fs.promises.unlink(file.path).catch(() => undefined)))
    throw error
  }
})

router.get('/files/:filename', async (req: AuthRequest, res) => {
  const filenameParam = req.params.filename
  const filename = Array.isArray(filenameParam) ? filenameParam[0] ?? '' : filenameParam
  const scope = getScope(req)
  const ownPrefix = uploadOwnerPrefix(scope.tenantId, scope.workspaceId, req.auth!.user!.id!)
  if (!filename.startsWith(ownPrefix) && !await canAccessReportAttachment(scope, getViewer(req), attachmentRoute + filename)) {
    return res.status(404).json({ error: 'Attachment not found.' })
  }
  if (cloudUploads()) {
    const row=await readyObject(filename,scope)
    const object=await streamObject(row)
    if (!object.Body) return res.status(404).json({error:'Attachment not found.'})
    res.set({'Cache-Control':'no-store','Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="${filename}"`})
    await pipeline(object.Body as Readable,res)
    return
  }
  const filePath = await attachmentFile(filename)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.type('application/octet-stream')
  return res.download(filePath, filename)
})

router.get('/:id', async (request: AuthRequest, response) => {
  const reportId = Array.isArray(request.params.id) ? request.params.id[0] ?? '' : request.params.id
  try {
    const data = await getFieldReport(getScope(request), reportId, getViewer(request))
    if (!data) return response.status(404).json({ error: 'Field report not found.' })
    return response.json({ data })
  } catch (error) {
    console.error('Unable to load field report:', error)
    return response.status(500).json({ error: 'Unable to load field report.' })
  }
})

router.put('/:id/evidence', async (request: AuthRequest, response) => {
  const reportId = Array.isArray(request.params.id) ? request.params.id[0] ?? '' : request.params.id
  const viewer = getViewer(request)
  try {
    const current = await getFieldReport(getScope(request), reportId, viewer)
    if (!current) return response.status(404).json({ error: 'Field report not found.' })
    const viewerEmail = viewer.email?.trim().toLowerCase()
    const isReporter = Boolean(
      (viewer.id && viewer.id === current.reporter.id) ||
      (viewerEmail && viewerEmail === current.reporter.email?.trim().toLowerCase()),
    )
    if (!viewer.isSuperadmin && !isReporter) {
      return response.status(403).json({ error: 'Only the original reporter or a superadmin can revise evidence.' })
    }
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
      return response.status(400).json({ error: 'A JSON evidence revision is required.' })
    }
    const body = request.body as FieldReportEvidenceRevisionInput
    const update: FieldReportEvidenceRevisionInput = {
      ...(typeof body.title === 'string' ? { title: body.title.trim() } : {}),
      ...(typeof body.observation === 'string' ? { observation: body.observation.trim() } : {}),
      ...(typeof body.topic === 'string' ? { topic: body.topic.trim() } : {}),
      ...(typeof body.severity === 'string' ? { severity: body.severity } : {}),
      ...(typeof body.evidenceType === 'string' ? { evidenceType: body.evidenceType } : {}),
      ...(body.location && typeof body.location === 'object' ? { location: body.location } : {}),
      ...(Array.isArray(body.attachments) ? { attachments: body.attachments } : {}),
      ...(typeof body.occurredAt === 'string' ? { occurredAt: body.occurredAt } : {}),
    }
    if (!Object.keys(update).length) {
      return response.status(400).json({ error: 'No supported evidence changes were supplied.' })
    }

    if (update.attachments) update.attachments = await authorizeAttachments(request, update.attachments)
    const candidate: FieldReport = { ...current, ...update }
    const errors = validateFieldReportPayload(candidate)
    if (errors.length) return response.status(400).json({ error: 'Invalid evidence revision.', details: errors })

    const result = await reviseFieldReportEvidence(getScope(request), reportId, update, viewer)
    if (!result.report) return response.status(404).json({ error: 'Field report not found.' })
    if (result.unchanged) return response.status(409).json({ error: 'The evidence revision does not change the report content.' })
    return response.json({ data: result.report })
  } catch (error) {
    if (error instanceof RequestValidationError) return response.status(error.status).json({ error: error.message })
    console.error('Unable to revise field report evidence:', error)
    return response.status(500).json({ error: 'Unable to revise field report evidence.' })
  }
})

const allowedStatuses: FieldReportStatus[] = [
  'submitted',
  'under-review',
  'verified',
  'needs-follow-up',
  'rejected',
]

router.patch('/:id', async (request: AuthRequest, response) => {
  if (!request.auth?.user?.isSuperadmin && !['owner', 'administrator', 'field-coordinator'].includes(request.auth?.user?.role ?? '')) {
    return response.status(403).json({ error: 'A coordinator or administrator is required to review or reassign reports.' })
  }
  const reportId = Array.isArray(request.params.id) ? request.params.id[0] ?? '' : request.params.id
  const status = request.body?.status as FieldReportStatus | undefined
  const assignedTo = typeof request.body?.assignedTo === 'string'
    ? request.body.assignedTo.trim().slice(0, 160)
    : undefined
  if (status && !allowedStatuses.includes(status)) {
    return response.status(400).json({ error: 'Invalid field report status.' })
  }
  if (!status && assignedTo === undefined) {
    return response.status(400).json({ error: 'No supported field report changes were supplied.' })
  }

  try {
    let recipient
    if (assignedTo) {
      const recipients = await listFieldReportRecipients(getScope(request))
      const matching = recipients.filter(recipient => recipient.displayName === assignedTo)
      if (matching.length !== 1) return response.status(400).json({ error: 'Select a uniquely identified recipient from this workspace.' })
      recipient = matching[0]
    }
    const data = await updateFieldReport(getScope(request), reportId, { status, assignedTo,
      ...(assignedTo !== undefined ? { recipient: recipient ?? null } : {}),
    }, getViewer(request))
    if (!data) return response.status(404).json({ error: 'Field report not found.' })
    return response.json({ data })
  } catch (error) {
    console.error('Unable to update field report:', error)
    return response.status(500).json({ error: 'Unable to update field report.' })
  }
})

export default router
