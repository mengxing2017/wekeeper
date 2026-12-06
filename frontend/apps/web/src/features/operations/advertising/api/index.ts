import {browserClient} from '../../../identity/api'
import {createBusinessDirectoryClient} from '@wekeeper/api-contract/business-directory'
import {createScopedMaterialClient} from '@wekeeper/api-contract/advertising'
import {createAdPlacementClient} from '@wekeeper/api-contract/advertising'

export const businessDirectory=createBusinessDirectoryClient(browserClient)

export const scopedMaterials=createScopedMaterialClient(browserClient)

export const adPlacements=createAdPlacementClient(browserClient)

export * from '@wekeeper/api-contract/advertising'
