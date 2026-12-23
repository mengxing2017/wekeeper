import {afterEach,describe,expect,it} from 'vitest'
import {credentialInstant,credentialLocalTime,credentialResolvedTime,credentialUtcTime} from './credential-time'

const originalZone=process.env.TZ
afterEach(()=>{if(originalZone===undefined)delete process.env.TZ;else process.env.TZ=originalZone})
describe('credential time conversion',()=>{
 it('converts offset timestamps to local time and preserves untouched precision',()=>{
  process.env.TZ='Asia/Shanghai'
  const original='2026-01-01T00:00:00.123456789-05:00'
  const local=credentialLocalTime(original)
  expect(local).toBe('2026-01-01T13:00:00')
  expect(credentialResolvedTime(local,local,original)).toBe(original)
  expect(credentialUtcTime('2026-01-02T00:30:00')).toBe('2026-01-01T16:30:00.000Z')
 })
 it('rejects nonexistent and ambiguous local daylight-saving times',()=>{
  process.env.TZ='America/New_York'
  expect(()=>credentialUtcTime('2026-03-08T02:30:00')).toThrow(/不存在/)
  expect(()=>credentialUtcTime('2026-11-01T01:30:00')).toThrow(/歧义/)
  expect(credentialUtcTime('2026-11-01T03:30:00')).toBe('2026-11-01T08:30:00.000Z')
 })
 it('compares sub-millisecond instants without losing precision',()=>{
  expect(credentialInstant('2026-01-01T00:00:00.123456789Z')).toBeGreaterThan(credentialInstant('2026-01-01T00:00:00.123456788Z'))
 })
})
