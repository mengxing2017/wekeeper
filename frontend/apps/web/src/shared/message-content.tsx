import { DrawerFooter } from './drawer-footer'
import { useState } from 'react'
import { Button, Drawer } from 'antd'

export function MessageContent({
  value,
  label = '消息正文',
}: {
  value: string | null | undefined
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const text = value ?? ''
  const long = Array.from(text).length > 140 || text.split('\n').length > 8
  return (
    <div className="page-stack">
      <pre className="message-preview" tabIndex={long ? 0 : undefined} aria-label={label}>
        {text}
      </pre>
      {long && (
        <div className="page-actions">
          <Button onClick={() => setOpen(true)}>查看完整正文</Button>
        </div>
      )}
      <Drawer title={`完整${label}`} open={open} onClose={() => setOpen(false)} size="large" footer={<DrawerFooter><Button onClick={() => setOpen(false)}>关闭</Button></DrawerFooter>}>
        <pre className="text-content">{text}</pre>
      </Drawer>
    </div>
  )
}
