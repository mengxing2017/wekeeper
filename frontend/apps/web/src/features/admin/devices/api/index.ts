import {browserClient} from '../../../identity/api'
import {createDeviceRegistryClient} from '@wekeeper/api-contract/device-registry'

export const api=createDeviceRegistryClient(browserClient)

export type {Device,DeviceControlPresence,DeviceControlKind} from '@wekeeper/api-contract/device-registry'
