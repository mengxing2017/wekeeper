import {browserClient} from '../../../identity/api'
import {createSystemClient} from '@wekeeper/api-contract/system'
import {createHealthClient} from '@wekeeper/api-contract/health'

export const getSystemInfo=createSystemClient(browserClient).getSystemInfo

export const getReadiness=createHealthClient(browserClient).getReadiness
