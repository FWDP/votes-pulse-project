import { requestJson } from './apiClient'
import type {
    FieldReport,
    FieldReportAttachment,
    FieldReportDetailResponse,
    FieldReportListResponse,
    FieldReportRecipientListResponse,
} from '@/types/fieldReports'

export const listFieldReports = (token: string) =>
    requestJson<FieldReportListResponse>('/api/reports', { token })

export const listFieldReportRecipients = (token: string) =>
    requestJson<FieldReportRecipientListResponse>('/api/reports/recipients', { token })

export const submitFieldReport = (report: FieldReport, token: string) =>
    requestJson<FieldReportDetailResponse>('/api/reports', {
        method: 'POST',
        token,
        body: JSON.stringify(report),
    })

export async function uploadFieldReportAttachments(
    attachments: FieldReportAttachment[],
    token: string,
): Promise<FieldReportAttachment[]> {
    const pending = attachments.filter(attachment => attachment.localUri && !attachment.remoteUrl)
    if (!pending.length) return attachments

    const configuration=await requestJson<{storage:string}>('/api/reports/upload/config',{token})
    if(configuration.storage==='s3') {
        const blobs: Blob[]=[]
        for(const item of pending) blobs.push(await (await fetch(item.localUri!)).blob())
        const prepared=await requestJson<{uploads:{filename:string;url:string;contentType:string}[]}>('/api/reports/upload/prepare',{
            method:'POST',token,body:JSON.stringify({files:pending.map((item,index)=>({name:item.name,type:item.mimeType,size:blobs[index]!.size}))})})
        const completed: FieldReportAttachment[]=[]
        for(const [index,item] of prepared.uploads.entries()) {
            const result=await fetch(item.url,{method:'PUT',headers:{'Content-Type':item.contentType},body:blobs[index]})
            if(!result.ok) throw new Error('Unable to upload attachment to storage.')
            const response=await requestJson<{file:FieldReportAttachment}>('/api/reports/upload/complete',{
                method:'POST',token,body:JSON.stringify({filename:item.filename})})
            completed.push({...response.file,localUri:pending[index]!.localUri})
        }
        let index=0
        return attachments.map(item=>item.localUri&&!item.remoteUrl?completed[index++]!:item)
    }

    const formData = new FormData()
    pending.forEach(attachment => {
        formData.append('attachments', {
            uri: attachment.localUri,
            name: attachment.name,
            type: attachment.mimeType,
        } as unknown as Blob)
    })

    const response = await requestJson<{ files: FieldReportAttachment[] }>('/api/reports/upload', {
        method: 'POST',
        token,
        body: formData,
    })
    let uploadedIndex = 0
    return attachments.map(attachment => {
        if (!attachment.localUri || attachment.remoteUrl) return attachment
        const uploaded = response.files[uploadedIndex++]
        return uploaded ? { ...uploaded, localUri: attachment.localUri } : attachment
    })
}

export const updateFieldReport = (
    id: string,
    update: Pick<FieldReport, 'status' | 'assignedTo'>,
    token: string,
) => requestJson<FieldReportDetailResponse>(`/api/reports/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify(update),
})
