import type { ReactNode } from 'react'
import { Button, Flex, Space, Typography } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'

type PaginationActionsProps = {
  canPrevious: boolean
  canNext: boolean
  onPrevious: () => void
  onNext: () => void
  busy?: boolean
  subject?: string
  description?: ReactNode
}

export function PaginationActions({ canPrevious, canNext, onPrevious, onNext, busy = false, subject = '', description }: PaginationActionsProps) {
  return <Flex className="pagination-controls" align="center" wrap gap="small">
    {description && <Typography.Text type="secondary">{description}</Typography.Text>}
    <Space className="pagination-actions">
      <Button icon={<LeftOutlined />} aria-label={`上一页${subject}`} title="上一页" disabled={busy || !canPrevious} onClick={onPrevious} />
      <Button icon={<RightOutlined />} aria-label={`下一页${subject}`} title="下一页" disabled={busy || !canNext} onClick={onNext} />
    </Space>
  </Flex>
}

type PaginationControlsProps = {
  page: number
  more?: boolean
  busy?: boolean
  subject?: string
  change: (page: number) => void
}

export function PaginationControls({ page, more, busy = false, subject = '', change }: PaginationControlsProps) {
  return <PaginationActions canPrevious={page > 1} canNext={!!more} busy={busy} subject={subject} description={`第 ${page} 页`} onPrevious={() => change(page - 1)} onNext={() => change(page + 1)} />
}
