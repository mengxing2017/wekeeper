import {browserClient} from '../../../identity/api'
import {createBusinessDirectoryClient} from '@wekeeper/api-contract/business-directory'
import {createReceivingConfigurationClient, type ReceivingChannel} from '@wekeeper/api-contract/receiving-configurations'
import {createMobileExecutionClient} from '@wekeeper/api-contract/mobile-execution'

export const businessDirectory=createBusinessDirectoryClient(browserClient)
export const mobileCatalog=createMobileExecutionClient(browserClient)

export type {MobileReceivingRule,ReceivingChannel,ReceivingConfiguration,ReceivingConfigurationInput,ReceivingTargetInput,ReceivingTargetResult,ReceivingResources} from '@wekeeper/api-contract/receiving-configurations'
export const receivingConfigurations=(channel:ReceivingChannel)=>createReceivingConfigurationClient(browserClient,channel)
export async function receivingUnits(){
 const units:{id:string;name:string}[]=[]
 for(let page=1;;page++) {const platforms=await businessDirectory.platforms(page)
  for(const platform of platforms.items) for(let unitPage=1;;unitPage++) {const result=await businessDirectory.units(platform.id,unitPage);units.push(...result.items.map(u=>({id:u.id,name:`${platform.name} / ${u.name}`})));if(!result.has_more)break}
  if(!platforms.has_more)break
 }
 return units
}
