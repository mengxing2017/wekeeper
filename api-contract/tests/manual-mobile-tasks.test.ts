import {expect,it,vi} from 'vitest'
import fixture from '../fixtures/manual-mobile-task.json'
import {createSharedSendV2Client, type ManualTaskRow, type TaskAuthorization} from '../src/modules/mobile-execution/shared-send/v2'
import authorizationFixture from '../fixtures/mobile-task-authorization.json'

it('uses separate server-paginated task and draft queries and safely encodes cursor and search',async()=>{
 const requestResource=vi.fn().mockResolvedValue({items:[]})
 const client=createSharedSendV2Client({requestResource})
 await client.manualTasks({cursor:'["2026-12-05", "id"]',search:'通知 & 例会',without_unit:true,status:'dispatching',page_size:1})
 const taskUrl=new URL(requestResource.mock.calls[0][0],'http://localhost')
 expect(taskUrl.pathname).toBe('/api/v1/mobile-execution/shared-v2-task-list')
 expect(taskUrl.searchParams.get('cursor')).toBe('["2026-12-05", "id"]')
 expect(taskUrl.searchParams.get('search')).toBe('通知 & 例会')
 expect(taskUrl.searchParams.get('without_unit')).toBe('true')
 expect(taskUrl.searchParams.get('status')).toBe('dispatching')
 await client.drafts({draft_id:'draft/id'})
 expect(requestResource).toHaveBeenLastCalledWith('/api/v1/mobile-execution/shared-v2-draft-list?draft_id=draft%2Fid')
})

it('reads the same manual task summary fixture serialized by Rust',()=>{
 const row:ManualTaskRow={...fixture,authorization_kind:'manual',client_kind:'wecom',status:'dispatching'}
 expect(row).toEqual(fixture)
 expect(row.completed_count).toBeLessThanOrEqual(row.target_count)
 expect(row.historical_risk).toBe(true)
})
it('preserves source authorization and the full body independently from manual confirmation',()=>{
 const authorization:TaskAuthorization=authorizationFixture
 expect(authorization.message).toBe('自动来源正文\n保留换行')
 expect(authorization.executed_by).toBe('message-orchestration')
 expect(authorization).not.toHaveProperty('manually_confirmed')
})
