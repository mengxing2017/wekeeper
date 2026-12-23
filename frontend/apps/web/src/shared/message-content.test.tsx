import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MessageContent } from './message-content'

afterEach(cleanup)

it('preserves the exact frozen text and makes long messages fully available', async () => {
  const message = `  首行\n${'内容🙂'.repeat(200)}\n末行  `
  render(<MessageContent value={message} />)
  const preview = screen.getByLabelText('消息正文')
  expect(preview.textContent).toBe(message)
  expect(preview.tabIndex).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: '查看完整正文' }))
  const drawer = await screen.findByRole('dialog')
  expect(within(drawer).getByText(/首行/).textContent).toBe(message)
  const close = within(drawer).getByRole('button', {name: /^关\s*闭$/})
  expect(close.closest('.ant-drawer-footer')).toBeTruthy()
  fireEvent.click(close)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('does not add an unnecessary full-text action to short messages', () => {
  render(<MessageContent value="测试" />)
  expect(screen.getByLabelText('消息正文').textContent).toBe('测试')
  expect(screen.queryByRole('button', { name: '查看完整正文' })).toBeNull()
})
