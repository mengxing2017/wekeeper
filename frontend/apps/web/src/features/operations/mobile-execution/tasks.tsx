import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button } from 'antd'
import { useSearchParams } from 'react-router-dom'
import { ManualCompose } from './manual-compose'
import { MobileTaskDetail } from './task-detail'
import { sharedSend, type SharedDraft, type SharedTask } from './api'
import { taskError } from './task-model'

export function MobileExecutionTasks({admin,mode}: {admin:boolean;mode:'compose'|'detail'}) {
  const [params,setParams]=useSearchParams()
  const cache=useQueryClient()
  const draftId=params.get('draft')
  const copyId=params.get('copy_task')
  const returnTo=params.get('return_to')
  const backHref=returnTo?.startsWith('/admin?')?returnTo:undefined
  const initial=useQuery({
    queryKey:['mobile-execution','composer-source',draftId,copyId],
    enabled:mode==='compose'&&!!(draftId||copyId),
    queryFn:async():Promise<{draft?:SharedDraft;copy?:SharedTask}>=>{
      if(draftId){const page=await sharedSend.drafts({draft_id:draftId});if(!page.items[0])throw new Error('草稿不存在或已经确认，请返回草稿列表刷新');return {draft:page.items[0]}}
      return {copy:await sharedSend.task(copyId!)}
    },
  })
  if(mode==='detail'){
    const taskId=params.get('task')
    return taskId?<MobileTaskDetail key={taskId} admin={admin} taskId={taskId} backHref={backHref}/>:<Alert type="error" title="缺少任务 ID"/>
  }
  if((draftId||copyId)&&initial.isPending)return <p role="status">正在读取编辑内容…</p>
  if(initial.error)return <Alert type="error" title="编辑内容读取失败" description={taskError(initial.error)} action={<Button onClick={()=>void initial.refetch()}>重试</Button>}/>
  return <ManualCompose key={`${draftId}:${copyId}`} admin={admin} initialDraft={initial.data?.draft} copyFrom={initial.data?.copy} backHref={backHref} onComplete={task=>{
    cache.setQueryData(['mobile-execution','shared-task',task.id],task)
    const next=new URLSearchParams({view:'mobile-task-detail',task:task.id})
    if(backHref)next.set('return_to',backHref)
    setParams(next,{replace:true})
  }}/>
}
