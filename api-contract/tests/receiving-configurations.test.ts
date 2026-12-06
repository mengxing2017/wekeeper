import {client} from './transport'
import {afterEach, expect, it, vi} from 'vitest'
import {createReceivingConfigurationClient} from '../src/modules/receiving-configurations'
import fixture from '../fixtures/receiving-configuration.json'
import resourcesFixture from '../fixtures/mobile-candidate-resources.json'
import duplicateFixture from '../fixtures/receiving-target-duplicate.json'
import type {ReceivingResources} from '../src/modules/receiving-configurations'

const mobileReceivingConfigurations=createReceivingConfigurationClient(client, 'mobile')
const wecomReceivingConfigurations=createReceivingConfigurationClient(client, 'wecom')

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['mobile-execution', 'mobile-receiving-configurations', mobileReceivingConfigurations],
  ['wecom-distribution', 'wecom-receiving-configurations', wecomReceivingConfigurations],
] as const)('uses channel-owned %s resources and shared serialization', async (channel, type, client) => {
  const configuration = channel === 'mobile-execution' ? fixture.configuration : fixture.wecom_configuration
  const {id, ...attributes} = configuration
  const response = {data: {type, id, attributes}}
  const fetchMock = vi.fn().mockImplementation(async () => Response.json(response, {headers: {'content-type': 'application/vnd.api+json'}}))
  vi.stubGlobal('fetch', fetchMock)
  const input = channel === 'mobile-execution' ? fixture.input : fixture.wecom_input
  expect(await client.save(configuration.business_unit_id, id, {...input,client_kind:channel==='mobile-execution'?'wecom':undefined,target_selection_mode:'all',device_dispatch_mode:channel==='mobile-execution'?'round_robin':null})).toEqual(configuration)
  const base = `/api/v1/${channel}/business-units/${configuration.business_unit_id}/receiving-configurations`
  expect(fetchMock.mock.calls[0][0]).toBe(`${base}/${id}`)
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({data: {type, attributes: input}})
  await client.get(configuration.business_unit_id, id)
  expect(fetchMock.mock.calls[1][0]).toBe(`${base}/${id}`)
  fetchMock.mockImplementationOnce(async () => Response.json({data: [response.data], meta: {page: {number: 1, size: 30, has_more: false}}}, {headers: {'content-type': 'application/vnd.api+json'}}))
  expect(await client.list(configuration.business_unit_id)).toMatchObject({items: [configuration], page: {has_more: false}})
  expect(fetchMock.mock.calls[2][0]).toBe(`${base}?page[number]=1&page[size]=30`)
})

it('creates a receiving target directly in a business unit',async()=>{
 const input={...fixture.target_input,client_kind:"wecom" as const};const unit=fixture.configuration.business_unit_id,id=fixture.target.id
 const fetchMock=vi.fn().mockResolvedValue(Response.json({data:{type:'receiving-targets',id,attributes:{name:input.name}}},{headers:{'content-type':'application/vnd.api+json'}}));vi.stubGlobal('fetch',fetchMock)
 expect(await mobileReceivingConfigurations.target(unit,id,input)).toEqual({id,name:'接收群'})
 expect(fetchMock.mock.calls[0][0]).toBe(`/api/v1/mobile-execution/business-units/${unit}/receiving-targets/${id}`)
 expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({data:{type:'receiving-targets',attributes:input}})
})

it('preserves receiving target identity and duplicate confirmation on explicit retry', async () => {
  const unit = fixture.configuration.business_unit_id
  const {id, ...attributes} = duplicateFixture
  const fetchMock = vi.fn().mockImplementation(async () => Response.json({data: {type: 'receiving-targets', id, attributes}}, {headers: {'content-type': 'application/vnd.api+json'}}))
  vi.stubGlobal('fetch', fetchMock)
  const input = {client_kind: 'wechat' as const, name: '个人微信接收群', directory_group_id: null}
  const result = await mobileReceivingConfigurations.target(unit, id, input)
  expect(result).toEqual(duplicateFixture)
  if (!('confirmation_required' in result)) throw new Error('expected duplicate confirmation')
  await mobileReceivingConfigurations.target(unit, id, {...input, duplicate_confirmation: result.duplicate_confirmation})
  expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[0][0])
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).data.attributes).toEqual({...input, duplicate_confirmation: duplicateFixture.duplicate_confirmation})
})

it('exposes actual resource eligibility without equating configuration phones to enabled bindings', async () => {
  const resources: ReceivingResources = {
    ...resourcesFixture,
    targets: resourcesFixture.targets.map(target => ({...target, client_kind: 'wechat'})),
  }
  const unit = fixture.configuration.business_unit_id
  const fetchMock = vi.fn().mockResolvedValue(Response.json({data: {type: 'receiving-resources', id: unit, attributes: resources}}, {headers: {'content-type': 'application/vnd.api+json'}}))
  vi.stubGlobal('fetch', fetchMock)
  expect(await mobileReceivingConfigurations.resources(unit)).toMatchObject(resources)
  expect(fetchMock.mock.calls[0][0]).toBe(`/api/v1/mobile-execution/business-units/${unit}/receiving-resources`)
  expect(resources.devices[0].enabled).toBe(true)
  expect(resources.bindings[0].enabled).toBe(false)
})
