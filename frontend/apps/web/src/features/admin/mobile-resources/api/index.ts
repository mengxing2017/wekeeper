import {browserClient} from '../../../identity/api'
import {createMobileExecutionClient} from '@wekeeper/api-contract/mobile-execution'
import {createSharedSendV2Client} from '@wekeeper/api-contract/mobile-execution/shared-send'

export const api=createMobileExecutionClient(browserClient)

export const sharedSend=createSharedSendV2Client(browserClient)

export type { TargetBinding, SharedBindingInput, MobileTarget, PlatformDevice, MobileClient } from '@wekeeper/api-contract/mobile-execution'
export {mobileClientLabels} from '@wekeeper/api-contract/mobile-execution'

export type { BusinessSchemeInput, BusinessScheme, SendingStatus } from '@wekeeper/api-contract/mobile-execution/shared-send/v2'
