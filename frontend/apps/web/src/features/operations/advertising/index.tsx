import {useQuery} from '@tanstack/react-query'
import {Alert,Space,Typography} from 'antd'
import {businessMessages} from '../source-access/api'
export {MaterialLibrary} from './material-library'
export {PlacementList} from './placement-list'
export {MaterialDetail} from './material-detail'

export function AdCompositions({route,receipt}:{route:string;receipt:string}) {
  const query=useQuery({queryKey:['message-advertisement',route,receipt],queryFn:()=>businessMessages.list(route,receipt)})
  const message=query.data?.items[0]
  return <Space orientation="vertical"><Typography.Title level={5}>广告决定与组合正文</Typography.Title>{query.error?<Alert type="error" title={query.error.message}/>:<><p>{message?.decision?(message.decision.selected_ad?'已追加广告':'未追加广告'):(query.isFetching?'正在读取广告决定':'尚未形成或暂不可用')}</p>{message?.decision&&<Typography.Paragraph style={{whiteSpace:'pre-wrap'}}>{message.decision.content}</Typography.Paragraph>}</>}</Space>
}
