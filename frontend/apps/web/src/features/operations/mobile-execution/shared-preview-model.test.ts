// @vitest-environment node
import {expect,it} from 'vitest'
import {previewSelections,previewResourcesChanged,previewHasNewCandidates,currentReadiness,dispatchLabel,taskNeedsPolling,taskProgressLabel,attemptDispatchLabel} from './shared-preview-model'
import type {SharedPreview} from './api'
it('没有旧选中项的目标也会加入本次设备选择',()=>{
 const items=[{target_id:'target',selected:null},{target_id:'other',selected:{device_id:'other-phone'}}] as SharedPreview['plan']['items']
 expect(previewSelections(items,'target','new-phone')).toEqual([{target_id:'other',device_id:'other-phone'},{target_id:'target',device_id:'new-phone'}])
})
it('业务资源变化要求重新预览，手机状态不影响平台确认',()=>{
 const snapshot={binding_id:'binding',target_id:'target',device_id:'phone',search_text:'群名',plan_selectable:true}
 const preview={plan:{items:[{target_id:'target',target:{search_text:'群名'},candidates:[snapshot],readiness:[snapshot]}]}} as unknown as SharedPreview
 const overview=(row:unknown)=>({readiness:[row]}) as Parameters<typeof previewResourcesChanged>[1]
 expect(previewResourcesChanged(preview,overview({...snapshot,online:false}))).toBe(false)
 expect(previewResourcesChanged(preview,overview({...snapshot,search_text:'新群名'}))).toBe(true)
 expect(previewResourcesChanged(preview,overview({...snapshot,plan_selectable:false}))).toBe(true)
})
it('查询失败或绑定缺失时不把预览快照标为当前',()=>{
 const snapshot={binding_id:'binding'} as import('./api').SharedReadiness
 const overview={readiness:[snapshot]} as Parameters<typeof currentReadiness>[1]
 expect(currentReadiness(snapshot,overview,false)).toBeUndefined()
 expect(currentReadiness(snapshot,{readiness:[]} as unknown as Parameters<typeof currentReadiness>[1],true)).toBeUndefined()
 expect(currentReadiness(snapshot,overview,true)).toBe(snapshot)
})

it('空集合新增和停用变启用只提示重新预览，不阻断原有效范围或扩张快照',()=>{
 const snapshot={binding_id:'old',target_id:'target',device_id:'phone',search_text:'群名',plan_selectable:true}
 const preview={plan:{items:[{target_id:'target',target:{search_text:'群名'},candidates:[],readiness:[]}]}} as unknown as SharedPreview
 const current={readiness:[snapshot]} as Parameters<typeof previewResourcesChanged>[1]
 expect(previewHasNewCandidates(preview,current)).toBe(true)
 expect(previewResourcesChanged(preview,current)).toBe(false)
 expect(preview.plan.items[0].readiness).toEqual([])
 preview.plan.items[0].readiness=[{...snapshot,plan_selectable:false}] as SharedPreview['plan']['items'][number]['readiness']
 expect(previewHasNewCandidates(preview,current)).toBe(true)
 expect(previewResourcesChanged(preview,current)).toBe(false)
 preview.plan.items[0].readiness=[snapshot] as SharedPreview['plan']['items'][number]['readiness']
 preview.plan.items[0].candidates=[snapshot] as unknown as SharedPreview['plan']['items'][number]['candidates']
 expect(previewHasNewCandidates(preview,current)).toBe(false)
 expect(previewResourcesChanged(preview,{readiness:[]} as unknown as typeof current)).toBe(true)
 expect(previewResourcesChanged(preview,undefined)).toBe(false)
})

it('忽略排序、无关目标、离线变化；只对原依赖失效要求更新',()=>{
 const rows=['a','b'].map(binding_id=>({binding_id,target_id:'target',device_id:binding_id,search_text:'群名',plan_selectable:true}))
 const preview={plan:{items:[{target_id:'target',target:{search_text:'群名'},candidates:rows,readiness:[...rows]}]}} as unknown as SharedPreview
 const overview={readiness:[...rows].reverse().map(row=>({...row,online:false}))} as Parameters<typeof previewResourcesChanged>[1]
 expect(previewResourcesChanged(preview,overview)).toBe(false)
 expect(previewHasNewCandidates(preview,overview)).toBe(false)
 expect(previewHasNewCandidates(preview,{readiness:[{...rows[0],binding_id:'unrelated',target_id:'other'}]} as unknown as typeof overview)).toBe(false)
 expect(previewResourcesChanged(preview,{readiness:[{...rows[0],plan_selectable:false},rows[1]]} as unknown as typeof overview)).toBe(true)
 const disabled={...rows[0],binding_id:'disabled',plan_selectable:false}
 preview.plan.items[0].readiness!.push(disabled as unknown as NonNullable<SharedPreview['plan']['items'][number]['readiness']>[number])
 expect(previewResourcesChanged(preview,overview)).toBe(false)
})

it('下发失败不假定已耗尽三轮，未分类资源等待不误报故障耗轮',()=>{
 expect(dispatchLabel('dispatch_failed')).not.toContain('3 轮')
 expect(dispatchLabel('dispatch_failed')).toContain('已停止自动下发')
 expect(dispatchLabel('waiting_resources')).toBe('等待资源，平台将自动重评')
 expect(dispatchLabel('waiting_resources','future_reason')).toBe('等待资源，平台将自动重评')
})

it.each([
 ['device_capacity_wait','等待授权手机空闲'],
 ['fairness_queue_wait','等待更早合法目标先取得同手机'],
])('资源排队 %s 展示自动继续且持续轮询，不掩盖终态', (reason, label)=>{
 expect(dispatchLabel('waiting_resources',reason)).toContain(label)
 expect(dispatchLabel('waiting_resources',reason)).toContain('排队不消耗目标共享轮次')
 expect(dispatchLabel('waiting_resources',reason)).not.toMatch(/轮次上限|重新确认|已停止|失败/)
 const task={stopped:false,items:[{dispatch:{state:'waiting_resources',reason}}]} as unknown as Parameters<typeof taskNeedsPolling>[0]
 expect(taskNeedsPolling(task)).toBe(true)
 expect(dispatchLabel('dispatch_failed',reason)).toContain('已停止自动下发')
 expect(dispatchLabel('confirmation_expired',reason)).toBe('业务确认已到期')
})

it('所有目标终止后停止自动轮询，有其他活动目标时继续轮询',()=>{
 const task=(states:string[])=>({stopped:false,items:states.map(state=>({dispatch:{state}}))}) as unknown as Parameters<typeof taskNeedsPolling>[0]
 expect(taskNeedsPolling(task(['dispatch_failed','completed']))).toBe(false)
 expect(taskNeedsPolling(task(['dispatch_failed','assigned']))).toBe(true)
 expect(taskNeedsPolling(undefined)).toBe(true)
})

it('自动耗尽独立于人工停止标记，部分目标失败不误报整任务停止',()=>{
 const task=(states:string[])=>({stopped:false,items:states.map(state=>({dispatch:{state}}))}) as unknown as Parameters<typeof taskProgressLabel>[0]
 expect(taskProgressLabel(task(['dispatch_failed','completed']))).toBe('任务已停止自动下发：下发失败')
 expect(taskProgressLabel(task(['dispatch_failed','executing']))).toBe('任务正在调度')
 expect(taskProgressLabel(task(['completed']))).toBe('任务已完成')
 expect(taskNeedsPolling({...task(['executing']),stopped:true})).toBe(false)
})

it('终止目标不再把当前尝试的领取记录显示为仍在执行，历史结果保留',()=>{
 const attempt={current:true,state:'leased'} as Parameters<typeof attemptDispatchLabel>[0]
 expect(attemptDispatchLabel(attempt,'dispatch_failed',false)).toBe('已停止自动下发（本目标下发失败）')
 expect(attemptDispatchLabel(attempt,'completed',false)).toBe('目标已完成，本次尝试不再下发')
 expect(attemptDispatchLabel({...attempt,current:false},'dispatch_failed',false)).toBeUndefined()
 expect(attemptDispatchLabel({...attempt,state:'observed_sent'},'dispatch_failed',false)).toBeUndefined()
})

it('采用接口汇总状态，完成优先于人工停止标记，不依赖详情缓存',()=>{
 const task=(status:NonNullable<Parameters<typeof taskProgressLabel>[0]['status']>,stopped=false)=>({status,stopped}) as Parameters<typeof taskProgressLabel>[0]
 expect(taskProgressLabel(task('completed',true))).toBe('任务已完成')
 expect(taskProgressLabel(task('stopped',true))).toBe('任务已手动停止')
 expect(taskProgressLabel(task('dispatch_failed'))).toBe('任务已停止自动下发：下发失败')
 expect(taskNeedsPolling(task('completed'))).toBe(false)
 expect(taskNeedsPolling(task('dispatching'))).toBe(true)
})

it('汇总先记录完成但详情投影尚在刷新时，继续获取逐群最终状态',()=>{
 const task={status:'completed',stopped:false,items:[{dispatch:{state:'executing'}}]} as unknown as Parameters<typeof taskNeedsPolling>[0]
 expect(taskProgressLabel(task!)).toBe('任务已完成')
 expect(taskNeedsPolling(task)).toBe(true)
 expect(taskNeedsPolling({...task!,items:[{dispatch:{state:'completed'}}]} as Parameters<typeof taskNeedsPolling>[0])).toBe(false)
})
