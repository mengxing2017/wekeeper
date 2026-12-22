import type { ReactNode } from 'react'
import {
  AimOutlined,
  BarChartOutlined,
  ApartmentOutlined,
  BranchesOutlined,
  ControlOutlined,
  FileDoneOutlined,
  HistoryOutlined,
  KeyOutlined,
  LinkOutlined,
  OrderedListOutlined,
  ScheduleOutlined,
  StopOutlined,
  ThunderboltOutlined,
  UnlockOutlined,
  UserSwitchOutlined,
  WechatOutlined,
  AuditOutlined,
  ClusterOutlined,
  MessageOutlined,
  MobileOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  SnippetsOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons'

export const DEFAULT_ADMIN_VIEW = 'statistics-overview'
export const DEFAULT_ADMIN_URL = `/admin?view=${DEFAULT_ADMIN_VIEW}`
export type NavigationDomain = 'overview' | 'source' | 'wecom' | 'mobile' | 'support'
export const navigationDomains = [
  { key: 'overview', label: '统计分析', icon: <BarChartOutlined /> },
  { key: 'source', label: '消息接收管理', icon: <MessageOutlined /> },
  { key: 'mobile', label: '移动端分发管理', icon: <MobileOutlined /> },
  { key: 'wecom', label: '企业微信分发管理', icon: <TeamOutlined /> },
  { key: 'support', label: '系统管理', icon: <SafetyCertificateOutlined /> },
] as const
export type NavigationPage =
  | {kind: 'mobile-target-bindings'}
  | {kind: 'statistics-overview' | 'statistics-receiving' | 'statistics-sending' | 'statistics-failures' | 'statistics-units' | 'mobile-dispatch-records' | 'mobile-device-queue' | 'mobile-delivery-exchanges' | 'groups' | 'broadcast-tasks' | 'execution-devices' | 'mobile-business-schemes' | 'mobile-manual-tasks' | 'mobile-manual-compose' | 'mobile-task-detail' | 'mobile-targets' | 'wecom-senders' | 'audit' | 'wecom-assets' | 'wecom-directory' | 'administrators' | 'source-credentials' | 'ad-materials' | 'ad-placements' | 'ad-material-detail' | 'keyword-rules' | 'source-automation-tasks'}
  | {kind: 'receiving-configurations'; channel: 'mobile' | 'wecom'}
  | {kind: 'source-routes'; mode: 'receipts' | 'configuration'}

export interface NavigationItem {
  key: string
  page: NavigationPage
  label: string
  description: string
  domain: NavigationDomain
  icon: ReactNode
  topLevel?: boolean
  hidden?: boolean
  parentKey?: string
}
export const navigation: NavigationItem[] = [
  {key:DEFAULT_ADMIN_VIEW,page:{kind:'statistics-overview'},label:'统计概览',description:'查看消息接收和发送结果概览。',domain:'overview',icon:<BarChartOutlined/>},
  {key:'statistics-receiving',page:{kind:'statistics-receiving'},label:'接收趋势',description:'查看消息接收趋势与周期对比。',domain:'overview',icon:<BarChartOutlined/>},
  {key:'statistics-sending',page:{kind:'statistics-sending'},label:'发送分析',description:'按发送途径查看目标与执行责任。',domain:'overview',icon:<SendOutlined/>},
  {key:'statistics-failures',page:{kind:'statistics-failures'},label:'失败与核对',description:'查看未下发、失败与未知结果。',domain:'overview',icon:<HistoryOutlined/>},
  {key:'statistics-units',page:{kind:'statistics-units'},label:'业务单位',description:'按业务单位查看统计。',domain:'overview',icon:<ApartmentOutlined/>},
  {key:'mobile-dispatch-records',page:{kind:'mobile-dispatch-records'},label:'自动任务下发记录',description:'追踪自动来源的目标责任项、创建失败与执行结果。',domain:'mobile',icon:<HistoryOutlined/>},
  {key:'mobile-device-queue',page:{kind:'mobile-device-queue'},label:'手机设备队列',description:'查看手机占用、等待目标和计划重评时间。',domain:'mobile',icon:<OrderedListOutlined/>},
  {
    key: 'groups', page: {kind: 'groups'},
    icon: <TeamOutlined />,
    label: '客户群',
    description: '维护企业微信客户群。',
    domain: 'wecom',


  },
  {
    key: 'broadcast-tasks', page: {kind: 'broadcast-tasks'},
    icon: <SendOutlined />,
    label: '群发任务',
    description: '统一创建客户群任务，查看成员执行和各群结果。',
    domain: 'wecom',


  },
  {
    key: 'execution-devices', page: {kind: 'execution-devices'},
    icon: <MobileOutlined />,
    label: '手机设备',
    description: '维护共享手机和执行程序；设备备注不认证实际登录身份。',
    domain: 'mobile',


  },
  { key: 'mobile-delivery-exchanges', page: {kind: 'mobile-delivery-exchanges'}, icon: <HistoryOutlined />, label: '手机执行包记录', description: '独立查询 WSS 传输、落盘确认及执行结果事实，不补发消息。', domain: 'mobile' },
  { key: 'mobile-business-schemes', page: {kind: 'mobile-business-schemes'}, icon: <UnlockOutlined />, label: '默认手机群消息业务方案', description: '维护各单位未配置专属方案时使用的默认发送规则。', domain: 'mobile' },
  { key: 'mobile-manual-tasks', page: {kind: 'mobile-manual-tasks'}, icon: <ScheduleOutlined />, label: '手动发送', description: '查看人工发送任务与草稿，从新建入口编写、预览并确认。', domain: 'mobile' },
  { key: 'mobile-manual-compose', page: {kind: 'mobile-manual-compose'}, icon: <SendOutlined />, label: '新建手动发送', description: '编辑手机群消息并预览确认。', domain: 'mobile', hidden:true },
  { key: 'mobile-task-detail', page: {kind: 'mobile-task-detail'}, icon: <HistoryOutlined />, label: '发送详情', description: '查看授权、逐群进度、执行尝试与诊断。', domain: 'mobile', hidden:true },
  { key: 'mobile-targets', page: {kind: 'mobile-targets'}, icon: <AimOutlined />, label: '手机目标群', description: '维护手机目标群的类型、名称、备注和启用状态。', domain: 'mobile' },
  { key: 'mobile-target-bindings', page: {kind: 'mobile-target-bindings'}, icon: <LinkOutlined />, label: '手机候选绑定', description: '维护手机与目标群的候选关系及真实关系约束。', domain: 'mobile' },
  { key: 'mobile-receiving-configurations', page: {kind: 'receiving-configurations', channel: 'mobile'}, icon: <ControlOutlined />, label: '手机接收配置', description: '按业务单位维护接收群与候选手机。', domain: 'mobile' },
  { key: 'wecom-receiving-configurations', page: {kind: 'receiving-configurations', channel: 'wecom'}, icon: <WechatOutlined />, label: '企业微信接收配置', description: '按业务单位维护接收群与发送账号。', domain: 'wecom' },
  { key: 'wecom-senders', page: {kind: 'wecom-senders'}, icon: <UserOutlined />, label: '发送账号', description: '查看已核实的官方成员及发送资格，与手机账号无关。', domain: 'wecom' },
  {
    key: 'audit', page: {kind: 'audit'},
    icon: <AuditOutlined />,
    label: '操作审计',
    description: '查询系统操作、执行人、对象与请求记录。',
    domain: 'support',


  },
  {
    key: 'wecom-assets', page: {kind: 'wecom-assets'},
    icon: <ClusterOutlined />,
    label: '客户群总览',
    description: '客户群目录、运营成员统计与同步任务。',
    domain: 'wecom',


  },
  {
    key: 'wecom-directory', page: {kind: 'wecom-directory'},
    icon: <ApartmentOutlined />,
    label: '企业微信集成',
    description: '同步应用可见成员与部门，查看同步状态。',
    domain: 'wecom',


  },
  {
    key: 'administrators', page: {kind: 'administrators'},
    icon: <UserSwitchOutlined />,
    label: '系统管理员',
    description: '查询、新增、编辑和删除系统管理员，维护启用状态与登录密码。',
    domain: 'support',


  },
  {key:'source-credentials', page: {kind: 'source-credentials'},label:'调用方凭据',description:'签发下游消息推送凭据，维护消息分发路由。',domain:'source',icon:<KeyOutlined/>},
  {key:'ad-materials',page:{kind:'ad-materials'},label:'广告素材库',description:'维护广告正文、链接、版本与归档，不自动创建投放。',domain:'source',icon:<SnippetsOutlined/>},
  {key:'ad-placements',page:{kind:'ad-placements'},label:'广告投放配置',description:'维护素材适用范围、有效期与启停，不立即发送。',domain:'source',icon:<ControlOutlined/>},
  {key:'ad-material-detail',page:{kind:'ad-material-detail'},label:'素材详情',description:'查看广告正文与版本历史。',domain:'source',icon:<SnippetsOutlined/>,hidden:true,parentKey:'ad-materials'},
  {key:'keyword-rules', page: {kind: 'keyword-rules'},label:'敏感词拦截',description:'维护来源消息的敏感词拦截规则。',domain:'source',icon:<StopOutlined/>},
  {key:'source-automation-tasks', page: {kind: 'source-automation-tasks'},label:'即时消息与发送结果',description:'查看即时消息、通道委托及实际发送结果。',domain:'source',icon:<ThunderboltOutlined/>},
  {key:'source-receipts', page: {kind: 'source-routes', mode: 'receipts'},label:'收件与回执',description:'按路由查看消息收件与实际发送结果。',domain:'source',icon:<FileDoneOutlined/>},
  {key:'source-route-configurations', page: {kind: 'source-routes', mode: 'configuration'},label:'路由执行配置',description:'按业务单位维护通道接收配置。',domain:'source',icon:<BranchesOutlined/>},
]

export function canNavigate(_item: NavigationItem, platformAdmin: boolean): boolean { return platformAdmin }
export function visibleNavigationKeys(platformAdmin: boolean) {
  return navigation.filter(item => canNavigate(item, platformAdmin)).map(item => item.key)
}
