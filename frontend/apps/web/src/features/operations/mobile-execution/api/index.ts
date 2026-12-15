import {browserClient} from '../../../identity/api'
import {createMobileExecutionClient} from '@wekeeper/api-contract/mobile-execution'
import {createSharedSendV2Client} from '@wekeeper/api-contract/mobile-execution/shared-send'
import {createDispatchRecordsClient} from '@wekeeper/api-contract/mobile-execution/dispatch-records'

export const api=createMobileExecutionClient(browserClient)

export const sharedSend=createSharedSendV2Client(browserClient)

export const dispatchRecords=createDispatchRecordsClient(browserClient)
export type {DeviceQueueDelivery, DeviceQueueOccupancy, DeviceQueueQuery, DeviceQueueTarget} from '@wekeeper/api-contract/mobile-execution/dispatch-records'

export type { PlatformDevice, MobileTarget, TargetInput, MobileDevice, PlatformTarget, SharedBindingInput, TargetBinding } from '@wekeeper/api-contract/mobile-execution'

export type { SharedDraft, SharedPreview, SharedTask, SharedAttempt, SharedCandidate, SharedReadiness, SharedOverview } from '@wekeeper/api-contract/mobile-execution/shared-send/v2'
export type { ManualTaskQuery, ManualTaskRow, ManualTaskPage, SharedTaskStatus } from '@wekeeper/api-contract/mobile-execution/shared-send/v2'

export {executionEvidenceLabels} from '@wekeeper/api-contract/mobile-execution/shared-send/v2'

export type {DispatchQuery, DispatchPage, DispatchIntake, DispatchOperation, DispatchCheck, DispatchEvent, DeliveryExchange} from '@wekeeper/api-contract/mobile-execution/dispatch-records'

export {mobileClientLabels} from '@wekeeper/api-contract/mobile-execution'
export type {MobileClient} from '@wekeeper/api-contract/mobile-execution'
