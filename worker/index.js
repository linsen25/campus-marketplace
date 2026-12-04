/* Custom next-pwa worker; existing Workbox fetch/cache behavior is untouched. */
const uuId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function safeTarget(raw) {
  if(typeof raw!=='string' || !raw.startsWith('/') || raw.startsWith('//'))return null
  try {
    const u=new URL(raw,self.location.origin)
    if(u.origin!==self.location.origin || u.hash || (u.pathname!=='/home' && !/^\/listings\/[0-9a-f-]{36}$/i.test(u.pathname)))return null
    return u.pathname+u.search
  } catch {return null}
}
async function resolveDelivery(id) {
  if(typeof id!=='string'||!uuId.test(id))return null
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),8000)
  try {
    const result=await fetch('/api/web-push',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','X-Marketplace-Request':'1'},body:JSON.stringify({action:'resolve',deliveryId:id}),signal:controller.signal})
    if(!result.ok)return null
    return safeTarget((await result.json()).target)
  }catch{return null}finally{clearTimeout(timer)}
}
self.addEventListener('push',(event)=>{
  event.waitUntil((async()=>{
    let data;try{data=event.data?.json()}catch{return}
    if(data?.v!==1 || !uuId.test(data.deliveryId||''))return
    // Re-authorize against the CURRENT cookie-backed session before showing anything.
    if(!await resolveDelivery(data.deliveryId))return
    await self.registration.showNotification('Usual & Unusual',{body:'You have a new update. Open UU to view it.',icon:'/static/icons/icon-192x192.png',tag:`uu-${data.deliveryId}`,renotify:false,data:{uuPush:1,deliveryId:data.deliveryId}})
  })())
})
self.addEventListener('notificationclick',(event)=>{
  const data=event.notification.data
  if(data?.uuPush!==1 || !uuId.test(data.deliveryId||''))return
  event.notification.close()
  event.waitUntil((async()=>{
    const target=await resolveDelivery(data.deliveryId)||'/home'
    const url=new URL(target,self.location.origin).href
    for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})) {
      if(new URL(client.url).origin!==self.location.origin)continue
      try {const navigated=await client.navigate(url);if(navigated){await navigated.focus();return}}catch{/* open the same-origin destination below */}
    }
    await self.clients.openWindow(url)
  })())
})
