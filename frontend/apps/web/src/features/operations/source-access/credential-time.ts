import {parseDate} from '../../../shared/format-date'

const pad=(value:number)=>String(value).padStart(2,'0')
export function credentialLocalTime(value:string | null | undefined):string {
 const date=parseDate(value)
 if(!date)return ''
 return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Reject local clock times that do not exist or identify more than one instant. */
export function credentialUtcTime(value:string):string {
 const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value)
 if(!match)throw new Error('请输入有效的日期和时间')
 const [,year,month,day,hour,minute,second='00']=match
 const normalized=`${year}-${month}-${day}T${hour}:${minute}:${second}`
 const date=new Date(normalized)
 if(!Number.isFinite(date.getTime())||credentialLocalTime(date.toISOString())!==normalized)throw new Error('该本地时间无效或不存在，请重新选择')
 const naive=new Date(0)
 naive.setUTCFullYear(Number(year),Number(month)-1,Number(day))
 naive.setUTCHours(Number(hour),Number(minute),Number(second),0)
 const offsets=new Set<number>()
 for(let hours=-48;hours<=48;hours++)offsets.add(new Date(date.getTime()+hours*3600000).getTimezoneOffset())
 const candidates=[...offsets].filter(offset=>{
  const candidate=new Date(naive.getTime()+offset*60000)
  return credentialLocalTime(candidate.toISOString())===normalized
 })
 if(candidates.length!==1)throw new Error('该本地时间存在时区歧义，请选择其他时间')
 return date.toISOString()
}

export function credentialResolvedTime(value:string,initialLocal:string,initialUtc:string | null | undefined):string {
 if(value===initialLocal&&initialUtc&&parseDate(initialUtc))return initialUtc
 return credentialUtcTime(value)
}

/** Compare the full sub-millisecond precision returned by the API. */
export function credentialInstant(value:string):bigint {
 const date=parseDate(value)
 if(!date)throw new Error('请输入有效的日期和时间')
 const fraction=/T\d{2}:\d{2}:\d{2}(?:\.(\d+))?/.exec(value)?.[1]??''
 return BigInt(date.getTime())*1000000n+BigInt(fraction.padEnd(9,'0').slice(3,9)||'0')
}
