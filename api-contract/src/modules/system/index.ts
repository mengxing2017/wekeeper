import type {Client, Cancellation} from '../../http/client'
export interface SystemInfo {
  id: string
  application: 'wekeeper'
  version: string
  stage: 'business'
}
export function createSystemClient(client:Client) {
 return {
  getSystemInfo:(signal?:Cancellation):Promise<SystemInfo> => client.requestResource('/api/v1/system', 'GET', undefined, signal),
 }
}
