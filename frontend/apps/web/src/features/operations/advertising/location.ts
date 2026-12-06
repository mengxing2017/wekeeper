import {useEffect} from 'react'
import {useSearchParams} from 'react-router-dom'

const allowedViews=new Set(['ad-materials','ad-placements','ad-material-detail'])
const allowedKeys=new Set(['view','page','q','archived','material','scope_kind','platform_id','unit_id','enabled','eligibility'])
export function safeReturn(value:string|null) {
  if(!value)return '/admin?view=ad-materials'
  try {
    const url=new URL(value,window.location.origin)
    if(url.origin!==window.location.origin||url.pathname!=='/admin'||!allowedViews.has(url.searchParams.get('view')??''))return '/admin?view=ad-materials'
    const params=new URLSearchParams()
    for(const [key,entry] of url.searchParams)if(allowedKeys.has(key))params.set(key,entry)
    return `/admin?${params}`
  }catch{return '/admin?view=ad-materials'}
}
export function detailUrl(id:string,returnTo:string) {
  return `/admin?${new URLSearchParams({view:'ad-material-detail',material:id,return_to:safeReturn(returnTo)})}`
}
export function placementUrl(id:string,compose=false) {
  return `/admin?${new URLSearchParams({view:'ad-placements',material:id,...(compose?{compose:'1'}:{})})}`
}
export function useAdvertisingLocation() {
  const [params,setParams]=useSearchParams()
  const parsed=Number(params.get('page')??1)
  const page=Number.isInteger(parsed)&&parsed>0&&parsed<=100000?parsed:1
  function update(values:Record<string,string|undefined>,resetPage=true) {
    setParams(previous=>{const next=new URLSearchParams(previous);if(resetPage)next.delete('page');for(const [key,value] of Object.entries(values)){if(value!==undefined&&value!=='')next.set(key,value);else next.delete(key)}return next})
  }
  return {params,page,update,returnTo:`/admin?${params}`}
}
export function useListScroll(key:string,ready:boolean) {
  useEffect(()=>{
    const remember=()=>{try{sessionStorage.setItem(`advertising-scroll:${key}`,String(window.scrollY))}catch{return}}
    window.addEventListener('pagehide',remember)
    return ()=>{remember();window.removeEventListener('pagehide',remember)}
  },[key])
  useEffect(()=>{
    if(!ready)return
    try{const position=Number(sessionStorage.getItem(`advertising-scroll:${key}`));if(position>0)window.scrollTo(0,position)}catch{return}
  },[key,ready])
}
export function useUnsavedChanges(dirty:boolean) {
  useEffect(()=>{
    if(!dirty)return
    const unload=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
    const navigate=(event:MouseEvent)=>{
      const anchor=(event.target as Element).closest?.('a[href],[role="menuitem"]')
      if(anchor&&!(anchor as HTMLAnchorElement).target&&!window.confirm('放弃尚未保存的内容？')){event.preventDefault();event.stopPropagation()}
    }
    window.addEventListener('beforeunload',unload);document.addEventListener('click',navigate,true)
    return ()=>{window.removeEventListener('beforeunload',unload);document.removeEventListener('click',navigate,true)}
  },[dirty])
}
