import { DrawerFooter } from '../../../shared/drawer-footer'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Drawer, Input, Select, Space, Switch, Tag } from 'antd'
import { PaginationControls } from '../../../shared/pagination-controls'
import { candidateMaintenanceHref } from '../../../shared/maintenance-return'
import { shortResourceId } from '../../../shared/short-resource-id'
import { mobileCatalog, type MobileReceivingRule, type ReceivingConfiguration, type ReceivingConfigurationInput, type ReceivingResources } from './api'
import { resourceDiagnostics } from './resource-diagnostics'
import './mobile-drawer.css'

type Kind = MobileReceivingRule['client_kind']
type Resource = { id: string; name: string; enabled: boolean; archived_at?: string | null }
const kinds = { wechat: '个人微信', wecom: '企业微信' }
const modes = [{ value: 'round_robin', label: '轮询首选并自动换机' }, { value: 'all', label: '全部手机分别执行' }]
const emptyRule = (client_kind: Kind): MobileReceivingRule => ({ client_kind, target_ids: [], device_ids: [], device_dispatch_mode: 'round_robin' })
const pageSize = 12

export function mobileDraft(row?: ReceivingConfiguration): ReceivingConfigurationInput {
  const rules = row?.client_rules ?? (row?.client_kind ? [{ client_kind: row.client_kind, target_ids: row.target_ids, device_ids: row.device_ids, device_dispatch_mode: row.device_dispatch_mode ?? 'round_robin' }] : [])
  return { name: row?.name ?? '', enabled: row?.enabled ?? false, expected_revision: row?.revision, client_rules: rules,
    target_ids: row?.target_ids ?? [], target_selection_mode: row?.target_selection_mode ?? 'all', device_ids: [], device_dispatch_mode: null, sender_ids: [] }
}

export function MobileReceivingDrawer({ draft, change, configuration, selected, quickCreate, preserve, close, backToUnits, save, error, busy, unitName, lockClient, hasPendingInput }: {
  draft: ReceivingConfigurationInput; change: (draft: ReceivingConfigurationInput) => void; configuration?: ReceivingConfiguration;
  selected?: ReceivingResources; quickCreate: (kind: Kind) => ReactNode; preserve: () => void; close: () => void;
  backToUnits: () => void; save: () => void; error?: string; busy: boolean; unitName: string; lockClient: boolean; hasPendingInput?: boolean;
}) {
  const initialDraft = useRef(JSON.stringify(draft))
  const safeClose = () => { if (busy || lockClient) return; if ((hasPendingInput || JSON.stringify(draft) !== initialDraft.current) && !window.confirm('放弃未保存的接收配置？')) return; close() }
  const rules = draft.client_rules ?? []
  const [orderPage, setOrderPage] = useState(1)
  const [openedKind, setOpenedKind] = useState<Kind>()
  const [activeKind, setActiveKind] = useState<Kind>(() => rules[0]?.client_kind ?? 'wechat')
  const [resource, setResource] = useState<'targets' | 'devices'>('targets')
  const [review, setReview] = useState(false)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const activeRule = rules.find(rule => rule.client_kind === activeKind) ?? rules[0]
  const targetName = (id: string) => selected?.targets.find(target => target.id === id)?.name ?? id
  const updateRule = (rule: MobileReceivingRule) => {
    const next = [...rules.filter(current => current.client_kind !== rule.client_kind), rule]
    const targetIds = new Set(next.flatMap(current => current.target_ids))
    const order = [...draft.target_ids.filter(id => targetIds.delete(id)), ...targetIds]
    change({ ...draft, client_rules: next, target_ids: order })
  }
  const move = (from: number, to: number) => {
    if (!Number.isInteger(to) || to < 0 || to >= draft.target_ids.length || from === to) return
    const order = [...draft.target_ids]
    const [target] = order.splice(from, 1)
    order.splice(to, 0, target)
    change({ ...draft, target_ids: order })
  }
  const valid = draft.name.trim().length > 0 && rules.length > 0 && (!draft.enabled || rules.every(rule => rule.target_ids.length && rule.device_ids.length))
  const activePage = Math.min(orderPage, Math.max(1, Math.ceil(draft.target_ids.length / pageSize)))
  return <Drawer className="efficient-page mobile-receiving-drawer" title={<>{draft.expected_revision ? '编辑手机接收配置' : '新增手机接收配置'}<div className="mobile-receiving-caption">{unitName}</div></>} size="min(736px, 100vw)" open onClose={safeClose} closable={!busy && !lockClient} mask={{ closable: false }}
    footer={<div className="mobile-receiving-footer"><small>{rules.length} 个客户端 · {draft.target_ids.length} 个接收群</small><DrawerFooter>
      <Button disabled={busy || lockClient} onClick={safeClose}>取消</Button>
      <Button disabled={busy || lockClient} onClick={review ? () => setReview(false) : backToUnits}>上一步</Button>
      {review ? <Button type="primary" loading={busy} disabled={!valid || lockClient} onClick={save}>保存</Button>
        : <Button type="primary" disabled={lockClient} onClick={() => setReview(true)}>下一步</Button>}
    </DrawerFooter></div>}>
    <div className="page-stack">
      <Space wrap aria-label="配置步骤"><Tag>1. 选择单位</Tag><Tag color={!review ? 'blue' : 'default'}>2. 设置分发范围</Tag><Tag color={review ? 'blue' : 'default'}>3. 核对并保存</Tag></Space>
      {error && <Alert type="error" title={error} />}
      {review ? <>
        <strong>{draft.name || '未填写配置名称'}</strong>
        <div>{draft.target_selection_mode === 'round_robin' ? '轮询一个群' : '全部群'}</div>
        {rules.map(rule => <div key={rule.client_kind}>{kinds[rule.client_kind]} · {rule.target_ids.length} 个接收群 · {rule.device_ids.length} 台候选手机</div>)}
        <Space><Switch aria-label="授权自动发送新消息" checked={draft.enabled} onChange={enabled => change({ ...draft, enabled })} />授权自动发送新消息</Space>
        <Alert type="info" title="启用后，系统按本配置自动处理该单位之后的新消息。" />
        {!valid && <Alert type="warning" title={!draft.name.trim() || !rules.length ? '请返回填写名称并启用至少一个客户端。' : '启用自动发送前，请为每个已启用客户端选择接收群和候选手机。'} />}
      </> : <>
      <div className="mobile-receiving-fields">
      <label>名称<Input aria-label="名称" value={draft.name} maxLength={120} onChange={event => change({ ...draft, name: event.target.value })} /></label>
      <label>群接收方式<Select aria-label="群接收方式" style={{ width: '100%' }} value={draft.target_selection_mode} options={[{ value: 'all', label: '全部群' }, { value: 'round_robin', label: '轮询一个群' }]} onChange={target_selection_mode => change({ ...draft, target_selection_mode })} /></label>
      </div>
      <Alert type="info" title={draft.target_selection_mode === 'round_robin' ? '两类客户端共用群顺序，每条新消息最多分配一个群。' : '每条新消息发往两类客户端范围内的全部已选群。'} />
      <Space wrap>
      {(Object.entries(kinds) as [Kind, string][]).map(([kind, label]) => {
        const rule = rules.find(current => current.client_kind === kind)
        return <Space key={kind}><Switch aria-label={`启用${label}`} checked={!!rule} disabled={lockClient} onChange={enabled => {
            if (enabled) { updateRule(emptyRule(kind)); setActiveKind(kind) }
            else change({ ...draft, client_rules: rules.filter(current => current.client_kind !== kind), target_ids: draft.target_ids.filter(id => !rule?.target_ids.includes(id)) })
          }} />{label}</Space>
      })}
      </Space>
      {activeRule && <section className="page-stack mobile-receiving-panel" aria-label={kinds[activeRule.client_kind]}>
        <div className="mobile-receiving-footer"><Space wrap>
          {rules.map(rule => <Button key={rule.client_kind} size="small" aria-pressed={rule.client_kind === activeRule.client_kind} disabled={lockClient} onClick={() => setActiveKind(rule.client_kind)}>{kinds[rule.client_kind]} · {rule.target_ids.length} 群</Button>)}
        </Space><Select aria-label={`${kinds[activeRule.client_kind]}手机下发方式`} value={activeRule.device_dispatch_mode} options={modes} onChange={device_dispatch_mode => updateRule({ ...activeRule, device_dispatch_mode })} /></div>
        {activeRule.device_dispatch_mode === 'all' && <Alert type="warning" title="每台已选手机分别执行，同一群可能收到多条消息。" />}
        <Space wrap>
          <Button size="small" aria-pressed={resource === 'targets'} onClick={() => setResource('targets')}>接收群 {activeRule.target_ids.length}</Button>
          <Button size="small" disabled={lockClient} aria-pressed={resource === 'devices'} onClick={() => setResource('devices')}>候选手机 {activeRule.device_ids.length}</Button>
        </Space>
        {resource === 'targets' ? <>
          <CatalogPicker key={`${activeRule.client_kind}:targets`} kind={activeRule.client_kind} resource="targets" ids={activeRule.target_ids} selected={selected?.targets} change={target_ids => updateRule({ ...activeRule, target_ids })} preserve={preserve} limitReached={draft.target_ids.length >= 1000} locked={lockClient} />
          <Button type="link" disabled={(lockClient && openedKind !== activeRule.client_kind) || (draft.target_ids.length >= 1000 && openedKind !== activeRule.client_kind)} onClick={() => setOpenedKind(openedKind === activeRule.client_kind ? undefined : activeRule.client_kind)}>{openedKind === activeRule.client_kind ? '收起新增接收群' : `新增${kinds[activeRule.client_kind]}接收群`}</Button>
          {openedKind === activeRule.client_kind && draft.target_ids.length < 1000 && quickCreate(activeRule.client_kind)}
        </> : <>
          <CatalogPicker key={`${activeRule.client_kind}:devices`} kind={activeRule.client_kind} resource="devices" ids={activeRule.device_ids} selected={selected?.devices} change={device_ids => updateRule({ ...activeRule, device_ids })} locked={lockClient} />
          {activeRule.device_dispatch_mode === 'round_robin' && configuration && <small>手机轮询起点 {selected?.devices.find(device => device.id === (configuration.client_device_cursors?.[activeRule.client_kind] ?? configuration.next_device_id))?.name ?? '列表首项'}</small>}
        </>}
      </section>}
      {draft.target_selection_mode === 'round_robin' && <details className="evidence-disclosure">
        <summary>跨客户端轮询顺序</summary>
        <div className="page-stack">
        <span>读取时的起点 {configuration?.next_target_id ? targetName(configuration.next_target_id) : '列表首项'}</span>
        {draft.target_ids.slice((activePage - 1) * pageSize, activePage * pageSize).map((id, offset) => {
          const index = (activePage - 1) * pageSize + offset
          const owner = rules.find(rule => rule.target_ids.includes(id))
          return <Space key={id} wrap><Tag>{owner && kinds[owner.client_kind]}</Tag><span>{targetName(id)}</span>
            <Input type="number" aria-label={`${targetName(id)}的目标位次`} key={`${id}:${index}`} min={1} max={draft.target_ids.length} defaultValue={index + 1} onKeyDown={event => {
              if (event.key === 'Enter') { event.preventDefault(); move(index, event.currentTarget.valueAsNumber - 1) }
            }} />
            <Button size="small" disabled={index === 0} onClick={() => move(index, index - 1)}>上移</Button>
            <Button size="small" disabled={index === draft.target_ids.length - 1} onClick={() => move(index, index + 1)}>下移</Button>
          </Space>
        })}
        {draft.target_ids.length > pageSize && <PaginationControls subject="接收群排序" page={activePage} more={activePage * pageSize < draft.target_ids.length} change={setOrderPage} />}
        <small>输入位次后按回车可跨页调整。</small>
        </div>
      </details>}
      <details className="evidence-disclosure" onToggle={event => setDiagnosticsOpen(event.currentTarget.open)}><summary>候选绑定维护与资源关联检查</summary>
        {diagnosticsOpen && <>
        <p>选择接收范围不会建立候选绑定。可从「仅看已选」打开绑定维护。</p>
        <Alert type="info" title={selected ? resourceDiagnostics(draft, selected).join('；') || '所选范围内的候选关系均已启用。' : '资源尚未成功同步，暂不能判断绑定关系'} />
        </>}
      </details>
      </>}
    </div>
  </Drawer>
}

function CatalogPicker({ kind, resource, ids, selected, change, preserve, limitReached = ids.length >= 1000, locked = false }: {
  kind: Kind; resource: 'targets' | 'devices'; ids: string[]; selected?: Resource[]; change: (ids: string[]) => void; preserve?: () => void; limitReached?: boolean; locked?: boolean;
}) {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [onlySelected, setOnlySelected] = useState(false)
  const title = `${kinds[kind]}${resource === 'targets' ? '接收群' : '候选手机'}`
  const catalog = useQuery({
    queryKey: ['mobile-execution', 'receiving-catalog', kind, resource, page, search],
    enabled: !onlySelected,
    queryFn: async () => {
      if (resource === 'devices') return mobileCatalog.platformDevices(page, search)
      const result = await mobileCatalog.targets(page, search, undefined, kind)
      return { ...result, items: result.items.map(target => ({ ...target, name: target.search_text })) }
    },
  })
  const selectedById = useMemo(() => new Map(selected?.map(row => [row.id, row])), [selected])
  const catalogById = useMemo(() => new Map(catalog.data?.items.map(row => [row.id, row])), [catalog.data])
  const selectedIds = useMemo(() => new Set(ids), [ids])
  const chosen = ids.map(id => selectedById.get(id) ?? catalogById.get(id) ?? { id, name: id, enabled: true, unresolved: true })
    .filter(row => `${row.name} ${row.id}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const activePage = onlySelected ? Math.min(page, Math.max(1, Math.ceil(chosen.length / pageSize))) : page
  const rows: Resource[] = onlySelected ? chosen.slice((activePage - 1) * pageSize, activePage * pageSize) : catalog.data?.items ?? []
  const move = (id: string, offset: number) => {
    const items = [...ids]
    const index = items.indexOf(id)
    ;[items[index], items[index + offset]] = [items[index + offset], items[index]]
    change(items)
  }
  return <section aria-label={title}>
    <div className="page-stack">
      <Space wrap><Input.Search aria-label={`搜索${title}`} placeholder="搜索名称或编号" allowClear onSearch={value => { setSearch(value.trim()); setPage(1) }} />
        <Checkbox checked={onlySelected} onChange={event => { setOnlySelected(event.target.checked); setPage(1) }}>仅看已选</Checkbox></Space>
      {!onlySelected && catalog.error && <Alert type="error" title="目录读取失败" description={catalog.error.message} action={<Button onClick={() => void catalog.refetch()}>重试</Button>} />}
      {limitReached && <Alert type="info" title={resource === 'targets' ? '接收群已达 1000 个上限，可先取消已选群。' : '当前客户端候选手机已达 1000 台上限，可先取消已选手机。'} />}
      {rows.length > 0 && <div className="mobile-receiving-list" role="list" aria-label={`${title}列表`} tabIndex={0}>{rows.map(row => {
        const checked = selectedIds.has(row.id)
        const name = `${row.name} · ${shortResourceId(row.id, [...ids, ...rows.map(item => item.id)])}`
        return <div key={row.id} role="listitem" className="mobile-receiving-resource">
          <Checkbox checked={checked} disabled={locked || (!checked && (limitReached || !row.enabled || !!row.archived_at))} onChange={event => change(event.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))}>{name}{'unresolved' in row ? '（信息待同步）' : row.archived_at ? '（已归档）' : !row.enabled ? '（不可用）' : ''}</Checkbox>
          {checked && resource === 'targets' && <Button type="link" aria-label={`维护候选绑定：${kinds[kind]} · ${name}`} href={candidateMaintenanceHref(row.id)} onClick={preserve}>维护候选绑定</Button>}
          {onlySelected && resource === 'devices' && <><Button size="small" disabled={locked || ids.indexOf(row.id) === 0} onClick={() => move(row.id, -1)}>上移</Button><Button size="small" disabled={locked || ids.indexOf(row.id) === ids.length - 1} onClick={() => move(row.id, 1)}>下移</Button></>}
        </div>
      })}</div>}
      {rows.length === 0 && (onlySelected || !catalog.error) && <span>{!onlySelected && catalog.isPending ? '正在读取目录…' : '没有匹配的资源'}</span>}
      {onlySelected ? chosen.length > pageSize ? <PaginationControls subject={title} page={activePage} more={activePage * pageSize < chosen.length} change={setPage} /> : null : <PaginationControls page={page} more={catalog.data?.page?.has_more} busy={catalog.isFetching} change={setPage} subject={title} />}
    </div>
  </section>
}
