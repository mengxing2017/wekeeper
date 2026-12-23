import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PaginationActions, PaginationControls } from './pagination-controls'
import { ClientPaginatedTable } from './client-paginated-table'

it('renders right-aligned icon controls with accessible names and disabled boundaries', () => {
  const previous = vi.fn(), next = vi.fn()
  const { container, rerender } = render(<PaginationActions subject="记录" canPrevious={false} canNext onPrevious={previous} onNext={next}/>)
  expect((screen.getByRole('button', {name:'上一页记录'}) as HTMLButtonElement).disabled).toBe(true)
  expect(container.querySelector('.pagination-actions')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', {name:'下一页记录'}))
  expect(next).toHaveBeenCalledOnce()
  rerender(<PaginationActions subject="记录" busy canPrevious canNext onPrevious={previous} onNext={next}/>)
  expect((screen.getByRole('button', {name:'下一页记录'}) as HTMLButtonElement).disabled).toBe(true)
})
it('adapts server pages without inventing a total', () => {
  const change=vi.fn()
  render(<PaginationControls page={2} more={false} subject="设备" change={change}/>)
  expect(screen.getByText('第 2 页')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'上一页设备'}))
  expect(change).toHaveBeenCalledWith(1)
  expect((screen.getByRole('button',{name:'下一页设备'}) as HTMLButtonElement).disabled).toBe(true)
})
it('paginates client data and clamps after rows are removed', () => {
  const rows=Array.from({length:12},(_,i)=>({id:i,name:`记录${i}`}))
  const view=render(<ClientPaginatedTable subject="测试" rowKey="id" dataSource={rows} pagination={{pageSize:10,hideOnSinglePage:true}} columns={[{title:'名称',dataIndex:'name'}]}/>)
  expect(screen.queryByText('记录11')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'下一页测试'}))
  expect(screen.getByText('记录11')).toBeTruthy()
  view.rerender(<ClientPaginatedTable subject="测试" rowKey="id" dataSource={rows.slice(0,3)} pagination={{pageSize:10,hideOnSinglePage:true}} columns={[{title:'名称',dataIndex:'name'}]}/>)
  expect(screen.getByText('记录0')).toBeTruthy()
  expect(screen.queryByRole('button',{name:'下一页测试'})).toBeNull()
  view.rerender(<ClientPaginatedTable subject="测试" rowKey="id" dataSource={rows} pagination={{pageSize:10,hideOnSinglePage:true}} columns={[{title:'名称',dataIndex:'name'}]}/>)
  expect(screen.getByText('记录0')).toBeTruthy()
  expect(screen.queryByText('记录11')).toBeNull()
  view.rerender(<ClientPaginatedTable subject="测试" rowKey="id" dataSource={rows} loading pagination={{pageSize:10,hideOnSinglePage:true}} columns={[{title:'名称',dataIndex:'name'}]}/>)
  expect((screen.getByRole('button',{name:'下一页测试'}) as HTMLButtonElement).disabled).toBe(true)
})
