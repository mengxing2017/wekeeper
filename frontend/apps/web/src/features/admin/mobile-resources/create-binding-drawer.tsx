import { DrawerFooter } from '../../../shared/drawer-footer'
import { useEffect, useRef, useState, type UIEvent } from 'react'
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Drawer, Input, Modal, Select, Space, Typography, theme, type RefSelectProps } from 'antd'
import { createIdempotencyKey } from '../../../shared/idempotency-key'
import { api, mobileClientLabels, type MobileTarget, type PlatformDevice, type SharedBindingInput, type TargetBinding } from './api'

const MAX_DEVICES = 100

function useBindingOptions<Item extends { id: string }>(
  resource: string,
  query: (page: number, keyword: string) => Promise<{ items: Item[]; page?: { has_more: boolean } }>,
  enabled: boolean,
  minimumVisible: number,
  selectable?: (item: Item) => boolean,
) {
  const [search, setSearch] = useState('')
  const [keyword, setKeyword] = useState('')
  const current = keyword === search.trim()
  useEffect(() => {
    if (current) return
    const timer = setTimeout(() => setKeyword(search.trim()), 250)
    return () => clearTimeout(timer)
  }, [current, search])

  const { data, isFetching, isError, error, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ['mobile-execution', resource, keyword],
    queryFn: ({ pageParam }) => query(pageParam, keyword),
    initialPageParam: 1,
    getNextPageParam: (lastPage, _pages, lastPageParam) => lastPage.page?.has_more ? lastPageParam + 1 : undefined,
    enabled: enabled && current,
  })
  const items = current ? [...new Map(data?.pages.flatMap(page => page.items).map(item => [item.id, item])).values()] : []
  const visible = selectable ? items.filter(selectable) : items
  const canLoad = enabled && current && hasNextPage && !isFetching && !isError
  const needsMore = canLoad && visible.length < minimumVisible
  useEffect(() => {
    if (needsMore) void fetchNextPage({ cancelRefetch: false })
  }, [fetchNextPage, needsMore])

  const loadMore = () => { if (canLoad) void fetchNextPage({ cancelRefetch: false }) }
  return {
    items: visible, search, setSearch, loadMore,
    busy: !current || isFetching || Boolean(needsMore),
    error: current ? error : null,
    retry: () => data && hasNextPage ? fetchNextPage({ cancelRefetch: false }) : refetch(),
    onScroll: (event: UIEvent<HTMLElement>) => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
      if (scrollHeight - scrollTop - clientHeight < 48) loadMore()
    },
  }
}

function eligibleTarget(target: MobileTarget) {
  return target.enabled && !target.archived_at
}

function targetLabel(target: MobileTarget) {
  return `${target.search_text} · ${mobileClientLabels[target.client_kind]} · ${target.id}`
}

function deviceLabel(device: PlatformDevice) {
  return `${device.name} · ${device.id}${device.enabled ? '' : '（已停用）'}`
}

export function CreateBindingDrawer({ open, initialTargetId, onClose, onClosed, onCreated }: {
  open: boolean
  initialTargetId?: string
  onClose: () => void
  onClosed: () => void
  onCreated: (bindings: TargetBinding[]) => void
}) {
  const { token } = theme.useToken()
  const targetInput = useRef<RefSelectProps>(null)
  const [targetOpen, setTargetOpen] = useState(false)
  const [selected, setSelected] = useState<MobileTarget | null>()
  const [devices, setDevices] = useState<PlatformDevice[]>([])
  const [discarding, setDiscarding] = useState(false)
  const [key, setKey] = useState(createIdempotencyKey)
  const initialTarget = useQuery({
    queryKey: ['mobile-execution', 'target', initialTargetId],
    queryFn: () => api.target(initialTargetId!),
    enabled: open && Boolean(initialTargetId) && selected === undefined,
  })
  const prefilled = initialTarget.data && eligibleTarget(initialTarget.data) && !initialTarget.isError ? initialTarget.data : undefined
  const target = selected === undefined ? prefilled : selected
  const targets = useBindingOptions('create-binding-targets', api.targets, open && targetOpen, 6, eligibleTarget)
  const phones = useBindingOptions('create-binding-devices', api.platformDevices, open, 5)
  const create = useMutation({
    mutationFn: (input: SharedBindingInput) => api.bind(input, key),
    onSuccess: result => onCreated(result.bindings),
  })
  const close = () => {
    if (create.isPending) return
    if (devices.length || (target?.id ?? null) !== (prefilled?.id ?? null)) setDiscarding(true)
    else onClose()
  }
  const changeDevice = (device: PlatformDevice, checked: boolean) => {
    setDevices(previous => checked ? [...previous, device] : previous.filter(phone => phone.id !== device.id))
    setKey(createIdempotencyKey())
    create.reset()
  }
  const submit = () => {
    if (target && devices.length && devices.length <= MAX_DEVICES && !create.isPending) {
      setTargetOpen(false)
      create.mutate({ target_id: target.id, device_ids: devices.map(device => device.id) })
    }
  }

  return <>
    <Drawer
      title={<span id="mobile-binding-create-title">新增候选绑定</span>}
      aria-labelledby="mobile-binding-create-title"
      open={open}
      size="min(520px, 100vw)"
      destroyOnHidden
      keyboard={!targetOpen && !create.isPending && !discarding}
      closable={!create.isPending}
      mask={{ closable: false }}
      focusable={{ focusTriggerAfterClose: false }}
      onClose={close}
      afterOpenChange={visible => { if (visible) targetInput.current?.focus(); else onClosed() }}
      footer={<DrawerFooter>
        <Button disabled={create.isPending} onClick={close}>取消</Button>
        <Button type="primary" loading={create.isPending} disabled={!target || !devices.length || devices.length > MAX_DEVICES} onClick={submit}>建立绑定</Button>
      </DrawerFooter>}
    >
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        <Typography.Text type="secondary">为一个目标群选择一台或多台候选手机。</Typography.Text>
        {create.error && <Alert type="error" title={create.error.message} />}
        <Space orientation="vertical" style={{ width: '100%' }}>
          <label htmlFor="create-binding-target"><strong>目标群</strong></label>
          <Select<string | undefined>
            id="create-binding-target"
            ref={targetInput}
            aria-label="目标群"
            style={{ width: '100%' }}
            placeholder="输入群名称搜索并选择"
            value={target?.id ?? null}
            labelRender={({ label }) => target ? targetLabel(target) : label}
            allowClear
            showSearch={{ searchValue: targets.search, onSearch: targets.setSearch, filterOption: false }}
            virtual={false}
            listHeight={160}
            open={open && targetOpen}
            onOpenChange={setTargetOpen}
            options={targets.items.map(item => ({ value: item.id, label: targetLabel(item) }))}
            onPopupScroll={targets.onScroll}
            onActive={optionId => { if (optionId === targets.items.at(-1)?.id) targets.loadMore() }}
            onChange={optionId => {
              const next = optionId ? targets.items.find(item => item.id === optionId) : null
              if (next !== undefined && next?.id !== target?.id) {
                setSelected(next)
                setKey(createIdempotencyKey())
                create.reset()
              }
              targets.setSearch('')
            }}
            loading={targets.busy || Boolean(initialTargetId && selected === undefined && initialTarget.isFetching)}
            disabled={create.isPending}
            notFoundContent={targets.busy ? '正在读取目标群…' : targets.error ? '目标群读取失败' : '没有匹配的可选目标群'}
          />
          {targets.error && <Alert type="error" title={targets.error.message} action={<Button onClick={() => { setTargetOpen(true); void targets.retry() }}>重试目标群</Button>} />}
          {initialTargetId && selected === undefined && !prefilled && (initialTarget.isError || initialTarget.data) && <Alert
            type="warning"
            title={initialTarget.isError ? `无法读取关联目标群：${initialTarget.error.message}` : '关联目标群已停用或归档，请选择其他目标群。'}
            action={initialTarget.isError && <Button onClick={() => void initialTarget.refetch()}>重试目标详情</Button>}
          />}
        </Space>
        <Space orientation="vertical" style={{ width: '100%' }}>
          <Space style={{ display: 'flex', justifyContent: 'space-between' }}>
            <strong id="create-binding-devices-label">候选手机</strong>
            <Typography.Text type="secondary" aria-live="polite">已选 {devices.length} 台，最多 {MAX_DEVICES} 台</Typography.Text>
          </Space>
          <Input aria-label="搜索候选手机" placeholder="输入手机名称搜索" allowClear disabled={create.isPending} value={phones.search} onChange={event => phones.setSearch(event.target.value)} />
          <div role="group" aria-labelledby="create-binding-devices-label" aria-busy={phones.busy} onScroll={phones.onScroll} style={{ maxHeight: 176, overflowY: 'auto', overscrollBehavior: 'contain', border: `1px solid ${token.colorBorderSecondary}`, borderRadius: token.borderRadius }}>
            {phones.items.map((device, index) => {
              const checked = devices.some(phone => phone.id === device.id)
              return <Checkbox key={device.id} checked={checked} disabled={create.isPending || !device.enabled || (!checked && devices.length >= MAX_DEVICES)}
                onChange={event => changeDevice(device, event.target.checked)}
                onFocus={() => { if (index === phones.items.length - 1) phones.loadMore() }}
                style={{ display: 'flex', minHeight: 44, padding: '8px 12px', marginInlineStart: 0, borderBottom: index === phones.items.length - 1 ? undefined : `1px solid ${token.colorBorderSecondary}`, overflowWrap: 'anywhere' }}
              >{deviceLabel(device)}</Checkbox>
            })}
            {phones.busy && <div role="status" style={{ padding: 8 }}>正在读取候选手机…</div>}
            {!phones.busy && !phones.error && !phones.items.length && <div role="status" style={{ padding: 8 }}>没有匹配的候选手机</div>}
            {phones.error && <Alert type="error" title={phones.error.message} action={<Button onClick={() => void phones.retry()}>重试候选手机</Button>} />}
          </div>
          {devices.length > 0 && <Typography.Text type="secondary" aria-live="polite" style={{ overflowWrap: 'anywhere' }}>已选：{devices.map(deviceLabel).join('、')}</Typography.Text>}
        </Space>
        <Alert type="info" title="新增不会启用已有停用关系。调用上限和有效期限可在建立后逐条编辑。" />
      </Space>
    </Drawer>
    <Modal title="放弃未保存的候选绑定？" open={discarding} okText="放弃" cancelText="继续编辑"
      onCancel={() => setDiscarding(false)} onOk={() => { setDiscarding(false); onClose() }}
    />
  </>
}
