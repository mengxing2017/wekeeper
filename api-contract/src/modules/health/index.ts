import type {Client, Cancellation} from '../../http/client'

export interface ReadyResponse { status: 'ready' }

export function createHealthClient(client:Client) {
 return {
  getReadiness:(signal?:Cancellation):Promise<ReadyResponse> => client.requestJson('/readyz', 'GET', undefined, signal),
 }
}
