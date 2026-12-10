import {it,expect} from 'vitest'
import {createHash,createPublicKey,verify} from 'node:crypto'
import fixture from '../fixtures/durable-execution.json'
import directDelivery from '../fixtures/direct-execution-delivery.json'
import {durableExecutionApi, executionTiming, type ExecutionCompletion} from '../src/modules/mobile-execution/shared-send/v2'
import {createClient} from '../src/http/client'
import observation from '../fixtures/attempt-execution-observation.json'
import type { SharedAttempt } from '../src/modules/mobile-execution/shared-send/v2'

const canonical=(v:unknown):string=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v!==null&&typeof v==='object'?`{${Object.entries(v).sort(([a],[b])=>a.localeCompare(b,'en')).map(([k,x])=>`${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`:JSON.stringify(v)
it('shares signed grants and immutable completion payloads with Rust and Kotlin',()=>{
 expect(directDelivery.executions[0].delivery).toEqual(fixture.delivery)
 const {signature,key_id,...body}=fixture.grant
 const point=Buffer.from(fixture.verification_key,'hex')
 const key=createPublicKey({key:Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200','hex'),point]),format:'der',type:'spki'})
 expect(verify('sha256',Buffer.from(canonical(body)),key,Buffer.from(signature,'hex'))).toBe(true)
 expect(createHash('sha256').update(fixture.verification_key).digest('hex')).toBe(key_id)
})
it('signs the ten-minute budget and rejects budget tampering',()=>{
 const {signature,key_id,...body}=fixture.grant
 const point=Buffer.from(fixture.verification_key,'hex')
 const key=createPublicKey({key:Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200','hex'),point]),format:'der',type:'spki'})
 expect(body.local_budget_ms).toBe(executionTiming.send.local_budget_ms)
 expect(Date.parse(body.timing.execute_before)-Date.parse(body.timing.server_time)).toBe(executionTiming.send.grant_window_seconds*1000)
 expect(key_id).toBe(fixture.grant.key_id)
 expect(verify('sha256',Buffer.from(canonical({...body,local_budget_ms:300000})),key,Buffer.from(signature,'hex'))).toBe(false)
})
it('uses only the new completion resource and stable result identity',async()=>{
 const calls:Array<{path:string;body:unknown;key:string|undefined}>=[]
 const client=createClient(async r=>{calls.push({path:r.path,body:JSON.parse(r.body as string),key:r.headers['Idempotency-Key']});return {status:200,headers:{'content-type':'application/vnd.api+json'},body:{data:{id:fixture.completion.result_id,type:'execution-completions',attributes:{recorded:true}}}}})
 const body:ExecutionCompletion={...fixture.completion,outcome:'observed_sent'}
 await durableExecutionApi(client).complete(body)
 expect(calls[0]).toEqual({path:'/api/v10/device-execution/execution-completions',body:{data:{type:'execution-completions',attributes:body}},key:body.result_id})
})

it('uses an explicit zero-send inspection endpoint without candidate selection',async()=>{
 const calls:Array<{path:string;body:unknown}>=[]
 const client=createClient(async r=>{calls.push({path:r.path,body:JSON.parse(r.body as string)});return {status:200,headers:{'content-type':'application/vnd.api+json'},body:{data:{id:fixture.grant.id,type:'inspection-executions',attributes:{state:'waiting'}}}}})
 const body={runtime_epoch:fixture.grant.runtime_epoch,inspection_id:'00000000-0000-4000-8000-000000000011'}
 await durableExecutionApi(client).inspect(body,'inspection')
 expect(calls[0]).toEqual({path:'/api/v10/device-execution/inspection-executions',body:{data:{type:'inspection-executions',attributes:body}}})
 expect(durableExecutionApi(client)).not.toHaveProperty('deliver')
 expect(durableExecutionApi(client)).not.toHaveProperty('grant')
})

// The same serialized observation is consumed by the task UI and checked by Rust.

it('keeps result, inbox and execution receipts independent',()=>{
 const attempt: Pick<SharedAttempt,'execution_id'|'execution_accepted_at'|'result_received_at'|'device_started_at'|'device_finished_at'|'inbox_received_at'> = {...observation,inbox_received_at:'2026-11-17T17:41:50Z'}
 expect(attempt.execution_accepted_at).toBeNull()
 expect(attempt.result_received_at! < attempt.inbox_received_at!).toBe(true)
 expect(attempt).not.toHaveProperty('device_received_at')
})
it('distinguishes signed execution and result deadlines in the shared observation',()=>{
 expect(observation.execute_before).toBe('2026-11-17T17:41:38Z')
 expect(observation.execution_assigned_at).toBe('2026-11-17T17:31:38Z')
 expect(observation.result_deadline_at).toBe('2026-11-17T17:41:38Z')
 expect(executionTiming.send).toEqual({grant_window_seconds:600,local_budget_ms:600000,result_wait_seconds:600})
 expect(executionTiming.inspection).toEqual({grant_window_seconds:210,local_budget_ms:210000,result_wait_seconds:300})
 expect(executionTiming.receipt_wait_seconds).toBe(60)
})
