import {browserClient} from '../../../identity/api'
import {createSourceAccessClient} from '@wekeeper/api-contract/source-access'
import {createSourceRoutingClient} from '@wekeeper/api-contract/source-access'
import {createSourceReceiptsClient} from '@wekeeper/api-contract/source-access'
import {createKeywordRulesClient} from '@wekeeper/api-contract/source-access'
import {createMessageClient} from '@wekeeper/api-contract/source-access'

export const sourceAccess=createSourceAccessClient(browserClient)

export const sourceRouting=createSourceRoutingClient(browserClient)

export const sourceReceipts=createSourceReceiptsClient(browserClient)

export const keywordRules=createKeywordRulesClient(browserClient)

export const businessMessages=createMessageClient(browserClient)

export * from '@wekeeper/api-contract/source-access'
