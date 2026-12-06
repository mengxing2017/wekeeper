import {useQuery} from '@tanstack/react-query'
import {Alert,Button,Space,Typography} from 'antd'
import {businessMessages} from '../source-access/api'
export {MaterialLibrary} from './material-library'
export {PlacementList} from './placement-list'
export {MaterialDetail} from './material-detail'

export function RouteAdvertising() {
  return <Alert type="info" title="消息按所属业务单位自动匹配并轮询广告，无需单独配置路由广告池。" action={<Button href="/admin?view=ad-placements">前往广告投放配置</Button>}/>
}
export function AdCompositions({route,receipt}:{route:string;receipt:string}) {
  const query=useQuery({queryKey:['message-advertisement',route,receipt],queryFn:()=>businessMessages.list(route,receipt)})
  const message=query.data?.items[0]
  return <Space orientation="vertical"><Typography.Title level={5}>广告决定与发送正文</Typography.Title>{query.error&&<Alert type="error" title={query.error.message}/>}<p>{message?.decision?(message.decision.selected_ad?'已插入一个广告':'未插入广告'):(message?.state==='historical'?'历史消息保留原发送正文':(query.isFetching?'正在读取广告决定':'未形成广告决定'))}</p><Typography.Paragraph style={{whiteSpace:'pre-wrap'}}>{message?.content}</Typography.Paragraph></Space>
}
