import type {
    FieldReport,
    FieldReportDetailResponse,
    FieldReportEvidenceRevisionInput,
    FieldReportListResponse,
    FieldReportRecipientListResponse,
    FieldReportTopicListResponse,
    FieldReportStatus,
} from '../../../shared/fieldReports'
import { getApiUrl } from '../utils/getApiUrl'

const requestJson = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
    const headers = new Headers(options.headers)
    if (!headers.has('Accept')) headers.set('Accept', 'application/json')
    if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
    }
    const response = await fetch(getApiUrl(path), {
        credentials: 'include',
        ...options,
        headers,
    })
    if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error ?? `Field Reports API returned ${response.status}`)
    }
    return response.json() as Promise<T>
}

const withToken = (token: string) => ({ Authorization: `Bearer ${token}` })

export const synchronizeFieldReportRecipients = (
    token: string,
    accounts: Array<{ id: string; displayName: string; email: string; isSuperadmin?: boolean }>,
    signal?: AbortSignal,
) => requestJson<FieldReportRecipientListResponse>('/api/reports/recipients', {
    method: 'PUT',
    signal,
    headers: withToken(token),
    body: JSON.stringify({ accounts }),
})

export const listFieldReports = (token: string, signal?: AbortSignal) =>
    requestJson<FieldReportListResponse>('/api/reports', {
        signal,
        headers: withToken(token),
    })

export const listFieldReportTopics = (token: string, signal?: AbortSignal) =>
    requestJson<FieldReportTopicListResponse>('/api/reports/topics', {
        signal,
        headers: withToken(token),
    })

export const createFieldReport = (report: FieldReport, token: string) =>
    requestJson<FieldReportDetailResponse>('/api/reports', {
        method: 'POST',
        headers: withToken(token),
        body: JSON.stringify(report),
    })

export const updateFieldReport = (
    id: string,
    update: { status?: FieldReportStatus; assignedTo?: string },
    token: string,
) => requestJson<FieldReportDetailResponse>(`/api/reports/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: withToken(token),
    body: JSON.stringify(update),
})

export const reviseFieldReportEvidence = (
    id: string,
    update: FieldReportEvidenceRevisionInput,
    token: string,
) => requestJson<FieldReportDetailResponse>(`/api/reports/${encodeURIComponent(id)}/evidence`, {
    method: 'PUT',
    headers: withToken(token),
    body: JSON.stringify(update),
})

export async function uploadReportFiles(files: File[], token: string) {
  const configuration=await requestJson<{storage:string}>('/api/reports/upload/config',{headers:withToken(token)})
  if(configuration.storage !== 's3') {
    const body=new FormData();files.forEach(file=>body.append('attachments',file))
    return requestJson<{files:any[]}>('/api/reports/upload',{method:'POST',headers:withToken(token),body})
  }
  const prepared=await requestJson<{uploads:{filename:string;url:string;contentType:string}[]}>('/api/reports/upload/prepare',{
    method:'POST',headers:withToken(token),body:JSON.stringify({files:files.map(file=>({name:file.name,type:file.type,size:file.size}))})})
  const uploaded=[]
  for(const [index,item] of prepared.uploads.entries()) {
    const response=await fetch(item.url,{method:'PUT',headers:{'Content-Type':item.contentType},body:files[index],credentials:'omit'})
    if(!response.ok) throw new Error('Unable to upload attachment to storage.')
    const result=await requestJson<{file:any}>('/api/reports/upload/complete',{method:'POST',headers:withToken(token),body:JSON.stringify({filename:item.filename})})
    uploaded.push(result.file)
  }
  return {files:uploaded}
}
