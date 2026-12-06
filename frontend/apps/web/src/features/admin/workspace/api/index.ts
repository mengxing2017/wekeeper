import {browserClient} from '../../../identity/api'
import {createIdentityClient} from '@wekeeper/api-contract/identity'
import {createWecomResourcesClient} from '@wekeeper/api-contract/wecom-resources'
import {createDirectoryClient} from '@wekeeper/api-contract/wecom-resources'
import {createAssetsClient} from '@wekeeper/api-contract/wecom-resources'

export const identity=createIdentityClient(browserClient)

export const workspace=createWecomResourcesClient(browserClient)

export const directory=createDirectoryClient(browserClient)

export const assets=createAssetsClient(browserClient)

export * from '@wekeeper/api-contract/wecom-resources'

export type {User,Session,Administrator} from '@wekeeper/api-contract/identity'
export type {BusinessPreview} from '@wekeeper/api-contract/product-workflows'
