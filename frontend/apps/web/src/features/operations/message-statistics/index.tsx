import { ReloadOutlined } from '@ant-design/icons'
import { PaginationControls } from '../../../shared/pagination-controls'
import { ClientPaginatedTable } from '../../../shared/client-paginated-table'
import { DrawerFooter } from '../../../shared/drawer-footer'
import { useMemo, useState, type ReactNode } from 'react'
import { queryOptions, useQueries, useQuery, useMutation } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  Alert,
  Button,
  Card,
  Col,
  Drawer,
  Dropdown,
  Flex,
  Input,
  Popover,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  theme,
  Typography,
} from 'antd'
import { InfoCircleOutlined } from '@ant-design/icons'
import {
  messageStatistics,
  businessDirectory,
  receiptReasonLabels,
  type StatisticsFilter,
  type StatisticsModule,
  type StatisticsSnapshot,
  type StatisticsModules,
  type Counts,
  type Breakdown,
  type DetailFilter,
  type Detail,
  type Outcome,
} from './api'
import {
  Trend,
  OutcomeTrend,
  ResultChart,
  GroupCharts,
  FailureCharts,
  count,
} from './charts'

const filterKey = (value: StatisticsFilter) =>
  JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
const pageModules = {
  overview: ['overview', 'receiving-trend', 'attention'],
  receiving: ['receiving-periods', 'receiving-trend'],
  sending: ['sending-channels', 'sending-targets', 'sending-responsibilities', 'sending-trend'],
  failures: ['failure-summary', 'failure-reasons'],
  units: ['units'],
} satisfies Record<string, StatisticsModule[]>
const moduleTitles: Record<StatisticsModule, string> = {
  overview: '期间概况',
  'receiving-trend': '接收消息趋势',
  'receiving-periods': '接收周期对比',
  'sending-channels': '发送途径',
  'sending-targets': '群目标结果',
  'sending-responsibilities': '执行责任结果',
  'sending-trend': '目标结果趋势',
  'failure-summary': '失败汇总',
  'failure-reasons': '失败原因',
  units: '业务单位',
  attention: '当前关注',
}
const filterValueNames: Record<string, string> = {
  hour: '小时',
  day: '日',
  week: '周',
  month: '月',
  year: '年',
  all: '全部来源',
  source_route: '来源自动分发',
  manual: '手动任务',
  wecom: '企业微信',
  mobile: '手机分发',
  wechat: '个人微信',
  unclassified: '未识别',
}
const titles: Record<string, string> = { day: '今日', week: '本周', month: '本月', year: '本年' }
const outcomeNames: Record<string, string> = {
  received: '已接收',
  sent: '成功',
  failed: '失败',
  unknown: '未知',
  pending: '处理中',
  not_dispatched: '未下发',
  partial_failed: '部分失败',
}
const paths: Record<string, string> = {
  'wecom:wecom': '企业微信官方通道',
  'mobile:wecom': '手机企业微信',
  'mobile:wechat': '手机个人微信',
  'mobile:unclassified': '手机类型未识别',
}
const time = (v: string) => new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
function ratio(c: Counts, settled = false) {
  const n = BigInt(c.sent),
    d = settled ? n + BigInt(c.failed) : BigInt(c.total)
  return d === 0n ? '—' : `${Number((n * 10000n) / d) / 100}%`
}
function dateAt(offset = 0) {
  return new Date(Date.now() + 8 * 3600000 + offset * 86400000).toISOString().slice(0, 10)
}
function change(current: string, previous: string) {
  const c = BigInt(current),
    p = BigInt(previous)
  if (p === 0n) return c === 0n ? '无变化' : `新增 ${count(current)}`
  const points = ((c - p) * 10000n) / p
  const magnitude = points < 0n ? -points : points
  const fraction = String(magnitude % 100n)
    .padStart(2, '0')
    .replace(/0+$/, '')
  return `${c >= p ? '+' : '-'}${count(String(magnitude / 100n))}${fraction ? `.${fraction}` : ''}%`
}
function Details({
  snapshot,
  filter,
  onClose,
  onRefresh,
}: {
  snapshot: string
  filter: DetailFilter
  onClose: () => void
  onRefresh: () => void
}) {
  const [page, setPage] = useState(1)
  const q = useQuery({
    queryKey: ['statistics-details', snapshot, filter, page],
    queryFn: ({ signal }) => messageStatistics.details(snapshot, { ...filter, page }, signal),
    retry: false,
  })
  return (
    <Drawer title="统计明细" open size="large" onClose={onClose} footer={<DrawerFooter><Button onClick={onClose}>关闭</Button></DrawerFooter>}>
      <Typography.Paragraph>
        与图表使用同一查询版本。原记录展示最新业务状态，可能较统计时间更新。
      </Typography.Paragraph>
      {q.error && (
        <Alert
          type="error"
          title={q.error.message}
          action={<Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" autoInsertSpace={false} onClick={onRefresh} />}
        />
      )}
      <Table<Detail>
        rowKey="id"
        loading={q.isFetching}
        dataSource={q.error ? [] : (q.data?.items ?? [])}
        pagination={false}
        scroll={{ x: 950 }}
        columns={[
          { title: '归属时间', dataIndex: 'cohort_at', render: time },
          { title: '业务单位', dataIndex: 'unit_name' },
          { title: '目标', render: (_, r) => r.target_name ?? '来源消息' },
          {
            title: '发送途径',
            render: (_, r) =>
              r.channel ? (paths[`${r.channel}:${r.client_kind}`] ?? '类型未识别') : '—',
          },
          {
            title: '结果与原因',
            render: (_, r) => (
              <>
                {outcomeNames[r.outcome] ?? r.outcome}
                <div>{receiptReasonLabels[r.reason_code ?? ''] ?? r.reason_code}</div>
                {r.historical_risk && <Tag color="warning">历史未知风险</Tag>}
                {r.device_id && <div>责任手机：{r.device_id}</div>}
              </>
            ),
          },
          {
            title: '原记录',
            render: (_, r) =>
              r.receipt_id ? (
                <a
                  href={`/admin?view=source-automation-tasks&receipt=${encodeURIComponent(r.receipt_id)}`}
                >
                  查看消息
                </a>
              ) : r.task_id ? (
                <a
                  href={`/admin?view=${r.channel === 'mobile' ? 'mobile-task-detail' : 'broadcast-tasks'}&task=${encodeURIComponent(r.task_id)}`}
                >
                  查看任务
                </a>
              ) : (
                '尚未创建任务'
              ),
          },
        ]}
      />
      <PaginationControls subject="统计明细" page={page} more={!q.error && !!q.data?.has_more} busy={q.isFetching} change={setPage}/>

    </Drawer>
  )
}
export default function StatisticsOverview() {
  const { token } = theme.useToken()
  const [params, setParams] = useSearchParams()
  const [advanced,setAdvanced]=useState(false)
  const [customRange,setCustomRange]=useState(false)
  const [storedDetail, setDetail] = useState<{
    snapshot: string
    module: StatisticsModule
    filter: DetailFilter
    queryKey: string
  }>()
  const [pendingDetail, setPendingDetail] = useState<{
    channel: string
    client: string
    previous: string
    filter: DetailFilter
    queryKey: string
  }>()
  const filter = useMemo(() => {
    const f: Record<string, string> = {}
    for (const key of [
      'start',
      'end',
      'grain',
      'platform_id',
      'business_unit_id',
      'route_id',
      'source_kind',
      'channel',
      'client_kind',
    ]) {
      const v = params.get(`stats_${key}`)
      if (v) f[key] = v
    }
    return f as StatisticsFilter
  }, [params])
  const requestedView = params.get('view') ?? 'statistics-overview'
  const requestedTab = requestedView === 'statistics-overview' ? (params.get('stats_tab') ?? 'overview') : requestedView.replace('statistics-', '')
  const tab = Object.hasOwn(pageModules, requestedTab) ? requestedTab as keyof typeof pageModules : 'overview'
  const modules: StatisticsModule[] = pageModules[tab]
  const queryKey = `${tab}:${filterKey(filter)}`
  const queries = useQueries({ queries: modules.map(module => queryOptions({
    queryKey: ['message-statistics', module, filter],
    queryFn: ({ signal }) => messageStatistics.create(module, filter, signal),
    retry: false,
    refetchInterval:
      storedDetail?.queryKey === queryKey || pendingDetail?.queryKey === queryKey ? false : 60000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  })) })
  const queryFor = (module: StatisticsModule) => queries.find((_, index) => modules[index] === module)
  const platforms = useQuery({
    queryKey: ['statistics-platforms'],
    queryFn: async () => {
      const out = []
      for (let p = 1; ; p++) {
        const r = await businessDirectory.platforms(p, 100)
        out.push(...r.items)
        if (!r.has_more) return out
      }
    },
    retry: false,
  })
  const units = useQuery({
    queryKey: ['statistics-units', filter.platform_id],
    enabled: !!filter.platform_id,
    queryFn: async () => {
      const out = []
      for (let p = 1; ; p++) {
        const r = await businessDirectory.units(filter.platform_id!, p, 100)
        out.push(...r.items)
        if (!r.has_more) return out
      }
    },
    retry: false,
  })
  function set(key: string, value: string | undefined) {
    setDetail(undefined)
    setPendingDetail(undefined)
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value) next.set(`stats_${key}`, value)
      else next.delete(`stats_${key}`)
      if (key === 'platform_id') {
        next.delete('stats_business_unit_id')
        next.delete('stats_route_id')
      }
      return next
    })
  }
  function range(start: string, end: string) {
    setDetail(undefined)
    setPendingDetail(undefined)
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      next.set('stats_start', start)
      next.set('stats_end', end)
      return next
    })
  }
  const channels = queryFor('sending-channels')
  const data = channels?.data
  const pendingMatches =
    !!pendingDetail &&
    pendingDetail.queryKey === queryKey &&
    !!data &&
    !channels.isFetching &&
    !channels.error &&
    data.id !== pendingDetail.previous &&
    filter.channel === pendingDetail.channel &&
    filter.client_kind === pendingDetail.client &&
    data.filter.channel === pendingDetail.channel &&
    data.filter.client_kind === pendingDetail.client
  const detail =
    (storedDetail?.queryKey === queryKey ? storedDetail : undefined) ??
    (pendingMatches && pendingDetail && data
      ? { snapshot: data.id, module: 'sending-channels' as const, filter: pendingDetail.filter }
      : undefined)
  function closeDetail() {
    setDetail(undefined)
    setPendingDetail(undefined)
  }
  function open(module: StatisticsModule, f: DetailFilter) {
    const query = queryFor(module)
    if (query?.data && !query.error && !query.isFetching) {
      setPendingDetail(undefined)
      setDetail({ snapshot: query.data.id, module, filter: f, queryKey })
    }
  }
  const download = useMutation({
    mutationFn: (snapshot: string) => messageStatistics.export(snapshot),
    onSuccess: (r) => {
      const url = URL.createObjectURL(new Blob([r.content], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = r.filename
      a.click()
      URL.revokeObjectURL(url)
    },
  })
  function selectTab(value: string) {
    closeDetail()
    setParams(previous => { const next = new URLSearchParams(previous); next.set('view', value === 'overview' ? 'statistics-overview' : `statistics-${value}`); next.delete('stats_tab'); return next })
  }
  function section<M extends StatisticsModule>(module: M, render: (data: StatisticsModules[M]) => ReactNode) {
    const query = queryFor(module)
    const snapshot = query?.data as StatisticsSnapshot<M> | undefined
    if (query?.error) return <Alert type="error" title={`${moduleTitles[module]}统计查询失败：${query.error.message}`} action={<Button autoInsertSpace={false} onClick={() => void query.refetch()}>重试</Button>} />
    if (!snapshot) return <Card size="small" title={moduleTitles[module]} loading aria-busy />
    return render(snapshot.data)
  }
  const received = () => section('receiving-trend', ({ trend }) => (
    <>
      <Typography.Paragraph>
        接收按唯一收件计数，重复投递不增加。时间桶起点采用北京时间。
      </Typography.Paragraph>
      <Trend buckets={trend} onSelect={(bucket) => open('receiving-trend', { object: 'message', bucket })} />
    </>
  ))
  function selectChannel(
    row: Breakdown,
    object: 'message' | 'target' | 'responsibility' = 'target',
    outcome?: Outcome,
  ) {
    const [channel, client] = row.id.split(':')
    if (
      (channel !== 'wecom' && channel !== 'mobile') ||
      (client !== 'wecom' && client !== 'wechat' && client !== 'unclassified')
    )
      return
    if (!['wecom:wecom', 'mobile:wecom', 'mobile:wechat', 'mobile:unclassified'].includes(row.id))
      return
    closeDetail()
    if (outcome) {
      if (filter.channel === channel && filter.client_kind === client) {
        open('sending-channels', { object, outcome })
        return
      }
      if (data)
        setPendingDetail({
          channel,
          client,
          previous: data.id,
          filter: { object, outcome },
          queryKey: `sending:${filterKey({ ...filter, channel, client_kind: client })}`,
        })
    }
    setParams((previous) => {
      const n = new URLSearchParams(previous)
      n.set('stats_channel', channel)
      n.set('stats_client_kind', client)
      n.set('view', 'statistics-sending')
      n.delete('stats_tab')
      return n
    })
  }
  function content() {
    switch (tab) {
      case 'receiving':
        return <Space orientation="vertical" style={{width:'100%'}}>
          {section('receiving-periods', ({ cards }) => <>
            <Row gutter={[12,12]}>{cards.map(c=><Col key={c.key} xs={12} xl={6}><Card size="small" title={`${titles[c.key]}接收（条）`}><Statistic value={c.count} formatter={()=>count(c.count)}/><Typography.Text type="secondary">前期同进度 {count(c.previous)} 条；变化 {change(c.count,c.previous)}</Typography.Text></Card></Col>)}</Row>
            <Typography.Text type="secondary">周期卡片不受通道、客户端及主图日期影响。</Typography.Text>
          </>)}
          <Card title="接收消息趋势（条）">{received()}</Card>
        </Space>
      case 'sending':
        return (
          <>
            {section('sending-channels', ({ channels, unclassified }) => <>
              {unclassified !== '0' && <Alert type="warning" title={`有 ${count(unclassified)} 项手机目标无法从冻结事实识别客户端类型，已单独列出。`} />}
              <GroupCharts data={channels} onSelect={selectChannel} />
            </>)}
            <Row gutter={[12,12]}>
              <Col xs={24} lg={12}>
                {section('sending-targets', ({ targets }) => <Card title="群目标结果（项）"><p>群目标 {count(targets.total)} 项；成功/全部目标 {ratio(targets)}，成功/明确结果 {ratio(targets, true)}</p><ResultChart title="群目标结果" value={targets} onSelect={outcome=>open('sending-targets',{object:'target',outcome})}/></Card>)}
              </Col>
              <Col xs={24} lg={12}>
                {section('sending-responsibilities', ({ responsibilities }) => <Card title="执行责任结果（项）"><p>应执行责任 {count(responsibilities.total)} 项</p><ResultChart title="执行责任结果" value={responsibilities} onSelect={outcome=>open('sending-responsibilities',{object:'responsibility',outcome})}/><Button onClick={() => open('sending-responsibilities', { object: 'responsibility' })}>查看独立执行责任</Button></Card>)}
              </Col>
            </Row>
            {section('sending-trend', ({ trend }) => <Card title="目标结果趋势（项）"><OutcomeTrend buckets={trend} onSelect={(bucket,outcome)=>open('sending-trend',{object:'target',bucket,outcome})}/></Card>)}
          </>
        )
      case 'units':
        return section('units', ({ units }) => (
          <GroupCharts
            units
            data={units}
            onSelect={(row, object, outcome) => open('units', { object, unit: row.id, outcome })}
          />
        ))
      case 'failures':
        return (
          <Space orientation="vertical" style={{ width: '100%' }}>
            {section('failure-summary', (d) => <Row gutter={[12, 12]}>
              {([
                { label: '未下发消息', value: d.not_dispatched, unit: '条', object: 'message', outcome: 'not_dispatched', color: token.colorText },
                { label: '最终失败', value: d.failed, unit: '项', object: 'target', outcome: 'failed', color: token.colorError },
                { label: '未知结果', value: d.unknown, unit: '项', object: 'target', outcome: 'unknown', color: token.colorWarningText },
              ] as const).map(({ label, value, unit, object, outcome, color }) => (
                <Col key={outcome} xs={24} md={8}>
                  <Card size="small" title={
                    <Space size="small">
                      <span>{label}</span>
                      {outcome === 'unknown' && (
                        <Popover
                          trigger="click"
                          title="失败与核对统计口径"
                          content={
                            <Space orientation="vertical" style={{ maxWidth: 320 }}>
                              <Typography.Text>历史未知风险涉及 {count(d.historical_risk)} 个目标，与当前结果桶有交集，不加入失败合计。</Typography.Text>
                              <Typography.Text>未下发、最终失败和失败尝试是不同计数单位；超时或尚无反馈不等于确定未发送。</Typography.Text>
                            </Space>
                          }
                        >
                          <Button type="text" size="small" aria-label="失败与核对统计口径说明" icon={<InfoCircleOutlined />} />
                        </Popover>
                      )}
                    </Space>
                  }>
                    <Flex align="center" justify="space-between" wrap gap="small">
                      <Statistic value={value} formatter={() => count(value)} styles={{ content: { color } }} suffix={<Typography.Text type="secondary">{unit}</Typography.Text>} />
                      <Button type="link" size="small" aria-label={`查看${label}明细`} onClick={() => open('failure-summary', { object, outcome })}>查看明细</Button>
                    </Flex>
                  </Card>
                </Col>
              ))}
            </Row>)}
            {section('failure-reasons', ({ failures }) => <>
            <FailureCharts failures={failures} onSelect={filter => open('failure-reasons', filter)} />
            <ClientPaginatedTable subject="统计结果"
              rowKey={(r) => `${r.object}:${r.reason_code}`}
              dataSource={failures}
              pagination={{ pageSize: 20 }}
              columns={[
                {
                  title: '统计对象',
                  render: (_, r) =>
                    r.object === 'message' ? '未下发消息（条）' : '失败/未知目标（项）',
                },
                {
                  title: '原因',
                  render: (_, r) => receiptReasonLabels[r.reason_code] ?? r.reason_code,
                },
                { title: '数量', dataIndex: 'count', render: count },
                {
                  title: '明细',
                  render: (_, r) => (
                    <Button
                      onClick={() =>
                        open('failure-reasons', {
                          object: r.object,
                          reason_code: r.reason_code,
                          issues: r.object === 'target',
                          ...(r.object === 'message' ? { outcome: 'not_dispatched' as const } : {}),
                        })
                      }
                    >
                      查看明细
                    </Button>
                  ),
                },
              ]}
            />
            </>)}
          </Space>
        )
      default:
        return <Space orientation="vertical" style={{width:'100%'}}>
          {section('overview', (d) => <>
            {d.incomplete !== '0' && <Alert type="warning" title="部分消息目标范围尚未完整，当前目标结果不代表整条消息全部成功" />}
            <Row gutter={[12,12]}>{[
              {label:'接收消息',value:d.received,unit:'条',filter:{object:'message'} as DetailFilter},
              {label:'已下发消息',value:d.dispatched,unit:'条'},
              {label:'最终失败目标',value:d.targets.failed,unit:'项',filter:{object:'target',outcome:'failed'} as DetailFilter},
              {label:'结果未知目标',value:d.targets.unknown,unit:'项',filter:{object:'target',outcome:'unknown'} as DetailFilter},
            ].map(item=><Col key={item.label} xs={12} xl={6}><Card size="small"><Typography.Text type="secondary">{item.label}（{item.unit}）</Typography.Text><Statistic value={item.value} formatter={()=>count(item.value)}/>{item.filter&&<Button type="link" onClick={()=>open('overview',item.filter!)}>查看明细</Button>}</Card></Col>)}</Row>
            <Card title="群目标结果（项）" extra={<Button type="link" onClick={()=>selectTab('sending')}>发送分析</Button>}><p>所选期间 · 共 {count(d.targets.total)} 项</p><Table size="small" rowKey="key" pagination={false} dataSource={(['sent','failed','unknown','pending'] as const).map(key=>({key,label:outcomeNames[key],value:d.targets[key]}))} columns={[{title:'状态',dataIndex:'label'},{title:'目标数',dataIndex:'value',render:count},{title:'明细',render:(_,row)=><Button type="link" onClick={()=>open('overview',{object:'target',outcome:row.key})}>查看</Button>}]} /></Card>
          </>)}
          <Card title="接收消息趋势（条）" extra={<Button type="link" onClick={()=>selectTab('receiving')}>接收分析</Button>}>{received()}</Card>
          {section('attention', ({ attention }) => <Card size="small" title="当前关注（不限所选日期）" extra={<Button onClick={()=>open('attention',{object:'target',attention:true})}>查看关注明细</Button>}>筛选范围内尚未结束的目标 · {count(attention.total)} 项</Card>)}
        </Space>
    }
  }
  const available = queries.flatMap(query => query.data && !query.error && !query.isFetching ? [query.data] : [])
  const metadata = queries.find(query => query.data)?.data
  return (
    <Space
      className="statistics-page"
      orientation="vertical"
      size="large"
      style={{ width: '100%', minWidth: 0 }}
    >
      <Card size="small" title={
        <Space size="small">
          <span>统计筛选</span>
          {metadata && (
            <Popover trigger="click" title="统计口径" content={<div style={{maxWidth:320}}>按接收或确认归属时间统计。指标版本：{metadata.metric_version}。各模块按各自的查询版本展示；结果不代表群成员已读。</div>}>
              <Button type="text" size="small" aria-label="统计口径说明" icon={<InfoCircleOutlined />} />
            </Popover>
          )}
        </Space>
      } extra={<Space wrap>
        <Button title="刷新" icon={<ReloadOutlined />} aria-label="刷新" autoInsertSpace={false} loading={queries.some(query => query.isRefetching)} onClick={() => { closeDetail(); for (const query of queries) void query.refetch() }} />
        <Dropdown menu={{ items: available.map(snapshot => ({ key: snapshot.id, label: moduleTitles[snapshot.module] })), onClick: ({ key }) => download.mutate(key) }} trigger={['click']}>
          <Button disabled={!available.length} loading={download.isPending}>导出模块 CSV</Button>
        </Dropdown>
      </Space>}>
        <Space wrap>
          <label>时间范围 <Select aria-label="时间范围" style={{minWidth:130}} value={customRange?'custom':(!filter.start&&!filter.end)||(filter.start===dateAt(-29)&&filter.end===dateAt())?'30':filter.start===dateAt()&&filter.end===dateAt()?'today':filter.start===dateAt(-6)&&filter.end===dateAt()?'7':filter.start===`${dateAt().slice(0,7)}-01`&&filter.end===dateAt()?'month':filter.start===`${dateAt().slice(0,4)}-01-01`&&filter.end===dateAt()?'year':'custom'} onChange={value=>{if(value==='today')range(dateAt(),dateAt());else if(value==='7')range(dateAt(-6),dateAt());else if(value==='30')range(dateAt(-29),dateAt());else if(value==='month')range(`${dateAt().slice(0,7)}-01`,dateAt());else if(value==='year')range(`${dateAt().slice(0,4)}-01-01`,dateAt());else setCustomRange(true);if(value!=='custom')setCustomRange(false)}} options={[{value:'today',label:'今日'},{value:'7',label:'近 7 天'},{value:'30',label:'近 30 天'},{value:'month',label:'本月'},{value:'year',label:'本年'},{value:'custom',label:'自定义'}]}/></label>
          <label>来源方式 <Select aria-label="来源方式" value={filter.source_kind??'all'} onChange={v=>set('source_kind',v)} options={[{value:'all',label:'全部来源'},{value:'source_route',label:'来源自动分发'},{value:'manual',label:'手动任务'}]}/></label>
          <label>来源平台 <Select aria-label="来源平台" allowClear placeholder="全部平台" style={{minWidth:160}} value={filter.platform_id} onChange={v=>set('platform_id',v)} options={platforms.data?.map(p=>({value:p.id,label:p.name}))}/></label>
          <Button onClick={()=>setAdvanced(!advanced)} aria-expanded={advanced} aria-controls="statistics-advanced">更多筛选</Button>
          <Button onClick={()=>{closeDetail();setCustomRange(false);setParams(previous=>{const next=new URLSearchParams(previous);for(const key of [...next.keys()])if(key.startsWith('stats_')&&key!=='stats_tab')next.delete(key);return next})}}>清空筛选</Button>
        </Space>
        {(advanced||customRange)&&<Space wrap id="statistics-advanced" style={{marginTop:12}}>
          <label>开始日期 <input aria-label="统计开始日期" type="date" max={dateAt()} value={filter.start??dateAt(-29)} onChange={e=>set('start',e.target.value)}/></label>
          <label>结束日期 <input aria-label="统计结束日期" type="date" max={dateAt()} value={filter.end??dateAt()} onChange={e=>set('end',e.target.value)}/></label>
          <Select aria-label="统计粒度" value={filter.grain??'day'} onChange={v=>set('grain',v)} options={Object.entries({hour:'小时',day:'日',week:'周',month:'月',year:'年'}).map(([value,label])=>({value,label}))}/>
          <Select aria-label="业务单位" allowClear disabled={!filter.platform_id} placeholder="全部业务单位" style={{minWidth:160}} value={filter.business_unit_id} onChange={v=>set('business_unit_id',v)} options={units.data?.map(u=>({value:u.id,label:u.name}))}/>
          <Input.Search aria-label="路由筛选" placeholder="路由标识（可选）" style={{width:180}} key={filter.route_id} defaultValue={filter.route_id} onSearch={v=>set('route_id',v)}/>
          <Select aria-label="发送通道" allowClear placeholder="所有通道" value={filter.channel} onChange={v=>set('channel',v)} options={[{value:'wecom',label:'企业微信官方'},{value:'mobile',label:'手机分发'}]}/>
          <Select aria-label="客户端类型" allowClear placeholder="所有客户端" value={filter.client_kind} onChange={v=>set('client_kind',v)} options={[{value:'wecom',label:'企业微信'},{value:'wechat',label:'个人微信'},{value:'unclassified',label:'未识别'}]}/>
        </Space>}
        {Object.keys(filter).length>0&&<Space wrap style={{marginTop:12}}>{Object.entries(filter).map(([key,value])=><Tag key={key} closable onClose={()=>set(key,undefined)}>{({start:'开始日期',end:'结束日期',grain:'粒度',platform_id:'来源平台',business_unit_id:'业务单位',route_id:'路由',source_kind:'来源方式',channel:'发送通道',client_kind:'客户端'} as Record<string,string>)[key]}：{key==='platform_id'?(platforms.data?.find(p=>p.id===value)?.name??value):key==='business_unit_id'?(units.data?.find(u=>u.id===value)?.name??value):(filterValueNames[value]??value)}</Tag>)}</Space>}
      </Card>
      {pendingDetail?.queryKey === queryKey && !detail && !channels?.error && (
        <p role="status">正在加载所选发送途径的统计明细…</p>
      )}

      {(platforms.error || units.error) && (
        <Alert
          type="warning"
          title="业务目录读取失败，统计仍可查询"
          description={(platforms.error ?? units.error)?.message}
        />
      )}
      {download.error && <Alert type="error" title={`导出失败：${download.error.message}`} />}
          <Tabs
            className="statistics-mobile-tabs"
            activeKey={tab}
            onChange={selectTab}
            items={[
              ['overview', '概览'],
              ['receiving', '接收趋势'],
              ['sending', '发送分析'],
              ['failures', '失败与核对'],
              ['units', '业务单位'],
            ].map(([key, label]) => ({ key, label }))}
          />
          <div key={queryKey}>{content()}</div>
      {detail && (
        <Details
          key={JSON.stringify(detail)}
          snapshot={detail.snapshot}
          filter={detail.filter}
          onClose={closeDetail}
          onRefresh={() => {
            closeDetail()
            void queryFor(detail.module)?.refetch()
          }}
        />
      )}
    </Space>
  )
}
