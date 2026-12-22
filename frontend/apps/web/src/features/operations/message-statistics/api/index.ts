import {browserClient} from '../../../identity/api'
import {createMessageStatisticsClient} from '@wekeeper/api-contract/message-statistics'
import {createBusinessDirectoryClient} from '@wekeeper/api-contract/business-directory'

export const messageStatistics=createMessageStatisticsClient(browserClient)

export const businessDirectory=createBusinessDirectoryClient(browserClient)

export {type StatisticsFilter, type StatisticsOverview, type Breakdown, type Counts, type Detail, type DetailFilter, type Bucket, type Outcome} from '@wekeeper/api-contract/message-statistics'
export type { StatisticsModule, StatisticsSnapshot, StatisticsModules, ReceivingBucket, TargetBucket } from '@wekeeper/api-contract/message-statistics'

export {receiptReasonLabels} from '@wekeeper/api-contract/source-access/receipts-client'
