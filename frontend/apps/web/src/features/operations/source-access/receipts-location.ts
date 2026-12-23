const allowedViews=new Set(['source-receipts','source-route-configurations'])
const allowedKeys=new Set(['view','route_list_page','rm_page','rm_search','rm_status','rm_caller'])
export function receiptReturn(value:string|null):string {
 if(!value)return '/admin?view=source-receipts'
 try{
  const url=new URL(value,window.location.origin)
  if(url.origin!==window.location.origin||url.pathname!=='/admin'||!allowedViews.has(url.searchParams.get('view')??''))return '/admin?view=source-receipts'
  const result=new URLSearchParams({view:url.searchParams.get('view')!})
  for(const [key,entry] of url.searchParams)if(key!=='view'&&allowedKeys.has(key))result.set(key,entry)
  return `/admin?${result}`
 }catch{return '/admin?view=source-receipts'}
}
export function receiptsHref(route:string,returnTo:string):string {
 return `/admin?${new URLSearchParams({view:'source-receipts',route,return_to:receiptReturn(returnTo)})}`
}
