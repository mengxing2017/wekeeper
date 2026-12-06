import {browserClient} from '../../../identity/api'
import {createWecomDistributionClient} from '@wekeeper/api-contract/wecom-distribution'
import {createProductClient} from '@wekeeper/api-contract/product-workflows'
import {createWecomResourcesClient} from '@wekeeper/api-contract/wecom-resources'

export const officialSenders=createWecomDistributionClient(browserClient).officialSenders
export const distributionPolicies=createWecomDistributionClient(browserClient).distributionPolicies

export const product=createProductClient(browserClient)

export const workspace=createWecomResourcesClient(browserClient)

export type { OfficialSender } from '@wekeeper/api-contract/wecom-distribution'

export type { SourcePolicy, ResourcePolicy } from '@wekeeper/api-contract/wecom-distribution'

export type {BusinessPreview,UsageSummary,MemberPolicyInput,BusinessRequest,RequestDecision} from '@wekeeper/api-contract/product-workflows'
