import { avatarDeadline, avatarRepository } from '@/lib/server/profile-avatar-repository'

export type CaptureState = 'none' | 'pending' | 'saved' | 'unavailable'
const buckets = ['listing-images','listing-images-private','review-photos','shop-logos','profile-avatars']
const states = ['none','pending','saved','unavailable']
export function evidenceMime(bytes: Buffer) {
  if (bytes.length < 12 || bytes.length > 3*1024*1024) return null
  if (bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex'))) return 'image/jpeg'
  if (bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'image/png'
  if (bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') return 'image/webp'
  return null
}
export async function captureReportImage(reportId: string, actorId: string): Promise<CaptureState> {
  const {client}=avatarRepository(avatarDeadline(12000))
  const args={p_report_id:reportId,p_actor:actorId}
  const source=await client.rpc('marketplace_report_image_capture_source',args)
  if(source.error || !source.data || !states.includes(source.data.state)) throw new Error('Evidence lookup unavailable.')
  const data=source.data
  if(data.state!=='pending') return data.state as CaptureState
  if(!buckets.includes(data.bucket)||typeof data.path!=='string'||!data.path||data.path.length>1024) throw new Error('Invalid evidence source.')
  const file=await client.storage.from(data.bucket).download(data.path)
  // A temporary storage failure is not proof of loss. Recheck on an explicit retry.
  if(file.error||!file.data) throw new Error('Evidence download unavailable.')
  if(file.data.size>3*1024*1024) throw new Error('Evidence exceeds size limit.')
  const bytes=Buffer.from(await file.data.arrayBuffer()),mime=evidenceMime(bytes)
  if(!mime) throw new Error('Unsupported evidence image.')
  const saved=await client.rpc('marketplace_report_image_capture_finish',{...args,p_mime:mime,p_base64:bytes.toString('base64')})
  if(saved.error||!saved.data||!states.includes(saved.data.state)) throw new Error('Evidence save unavailable.')
  return saved.data.state as CaptureState
}
