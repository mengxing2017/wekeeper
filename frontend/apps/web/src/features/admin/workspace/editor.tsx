import dayjs from 'dayjs'
import { parseDate } from '../../../shared/format-date'
import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Alert, Button, ColorPicker, DatePicker, Form, Input, InputNumber, Select } from 'antd'

interface Field {
  name: string
  title: string
  ariaLabel?: string
  type?: string
  options?: { value: string; label: string }[]
  optional?: boolean
  readOnly?: boolean
  value?: string | number
}

export function Editor({
  fields,
  onSave,
  submit = '保存',
  footerTarget,
  onActivity,
}: {
  fields: Field[]
  onSave: (v: Record<string, string>) => Promise<unknown>
  submit?: string
  footerTarget?: HTMLElement | null
  onActivity?: (state: {dirty:boolean;busy:boolean}) => void
}) {
  const formName = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [dirty,setDirty] = useState(false)
  useEffect(()=>{onActivity?.({dirty,busy})},[onActivity,dirty,busy])
  async function save(values: Record<string, string>) {
    setBusy(true)
    setError('')
    setDone(false)
    try {
      await onSave(
        Object.fromEntries(fields.map((field) => [field.name, String(values[field.name] ?? '')])),
      )
      setDone(true)
      setDirty(false)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Form
      name={formName}
      layout="vertical"
      onFinish={save}
      onValuesChange={()=>setDirty(true)}
      className="business-form"
      disabled={busy}
      initialValues={Object.fromEntries(fields.map((field) => [field.name, field.value]))}
    >
      {fields.map((field) => (
        <Form.Item
          key={field.name}
          name={field.name}
          label={field.title}
          getValueProps={
            field.type === 'datetime'
              ? (value) => ({ value: parseDate(value) ? dayjs(parseDate(value)) : null })
              : undefined
          }
          getValueFromEvent={
            field.type === 'datetime'
              ? (date) => date?.toISOString() ?? ''
              : field.type === 'color'
                ? (color) => color.toHexString()
                : undefined
          }
          className={field.type === 'textarea' ? 'form-wide' : undefined}
          rules={[{ required: !field.optional, message: `请填写${field.title}` }]}
        >
          {field.options ? (
            <Select placeholder="请选择" options={field.options} aria-label={field.title} />
          ) : field.type === 'datetime' ? (
            <DatePicker showTime format="YYYY/M/D HH:mm:ss" className="full-width" />
          ) : field.type === 'color' ? (
            <ColorPicker showText disabledAlpha />
          ) : field.type === 'number' ? (
            <InputNumber className="full-width" />
          ) : field.type === 'textarea' ? (
            <Input.TextArea readOnly={field.readOnly} rows={4} />
          ) : field.type === 'password' ? (
            <Input.Password readOnly={field.readOnly} />
          ) : (
            <Input aria-label={field.ariaLabel} readOnly={field.readOnly} type={field.type ?? 'text'} />
          )}
        </Form.Item>
      ))}
      {footerTarget ? createPortal(<Button type="primary" htmlType="submit" form={formName} loading={busy}>{busy ? '正在保存…' : submit}</Button>, footerTarget) : <div className="form-actions"><Button type="primary" htmlType="submit" loading={busy}>{busy ? '正在保存…' : submit}</Button></div>}
      {error && <Alert type="error" title={error} showIcon />}
      {done && <Alert type="success" role="status" title="已保存" showIcon />}
    </Form>
  )
}
