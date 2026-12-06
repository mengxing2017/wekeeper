import {browserClient} from '../../../identity/api'
import {createWecomDistributionClient} from '@wekeeper/api-contract/wecom-distribution'
import {createWecomResourcesClient} from '@wekeeper/api-contract/wecom-resources'
import {createProductClient} from '@wekeeper/api-contract/product-workflows'

export const broadcast=createWecomDistributionClient(browserClient).broadcast

export const workspace=createWecomResourcesClient(browserClient)

export const product=createProductClient(browserClient)

export type { BroadcastTask, BroadcastTarget, BroadcastDraftInput, BroadcastAction, BroadcastEvent } from '@wekeeper/api-contract/wecom-distribution'
export type {  Row } from '@wekeeper/api-contract/wecom-resources'

export {executionEvidenceLabels} from '@wekeeper/api-contract/wecom-distribution'
