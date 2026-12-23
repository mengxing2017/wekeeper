import { DrawerFooter } from '../../../shared/drawer-footer'
import {useState} from 'react'
import {Alert,Button,Input,Popconfirm,Popover} from 'antd'
import {InfoCircleOutlined} from '@ant-design/icons'
import './placement-editor.css'
import {scopedMaterials,type ScopedMaterial,type AdContent} from './api'
import {useUnsavedChanges} from './location'

export function MaterialEditor({initial,onSaved,onClose}:{initial:ScopedMaterial|null;onSaved:()=>Promise<void>;onClose:()=>void}) {
  const original=initial?.content??{name:'',body:'',link:null}
  const [content,setContent]=useState<AdContent>(original),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const dirty=JSON.stringify(content)!==JSON.stringify(original)
  useUnsavedChanges(dirty)
  async function save() {
    setError('')
    if(!content.name.trim()||Array.from(content.name).length>120){setError('素材名称不能为空且最多 120 个 Unicode 标量');return}
    if(!content.body.trim()||Array.from(content.body).length>140){setError('单个广告正文不能为空且最多 140 个 Unicode 标量');return}
    if(content.link){try{const url=new URL(content.link);const invalidCharacter=Array.from(content.link).some(character=>/\s/.test(character)||character.charCodeAt(0)<32||(character.charCodeAt(0)>=127&&character.charCodeAt(0)<=159));if(url.protocol!=='https:'||!url.hostname||url.username||url.password||invalidCharacter||new TextEncoder().encode(content.link).length>2048)throw new Error()}catch{setError('请填写不含空白、账号密码的有效 HTTPS 链接');return}}
    setBusy(true)
    try{if(initial)await scopedMaterials.publish(initial.id,{expected_revision:initial.revision,content});else await scopedMaterials.create({content});await onSaved()}catch(cause){setError((cause as Error).message)}finally{setBusy(false)}
  }
  async function archive() {
    if(!initial)return
    setBusy(true);setError('')
    try{await scopedMaterials.archive(initial.id,{expected_revision:initial.revision});await onSaved()}catch(cause){setError((cause as Error).message)}finally{setBusy(false)}
  }
  return <div className="placement-editor">
    <div className="placement-editor-body">
      {error&&<div className="placement-error"><Alert type="error" title={error} description={initial?'内容已保留；记录冲突时请重新读取最新版本，勿覆盖他人修改。':undefined}/></div>}
      <section className="placement-section"><h3>素材内容 <Popover trigger="click" content="保存素材不会自动创建投放。修改用于后续尚未形成广告决定的消息，已冻结正文不变。"><Button type="text" size="small" aria-label="素材保存说明" icon={<InfoCircleOutlined/>}/></Popover></h3>
        <div className="placement-field"><label htmlFor="ad-name">素材名称</label><Input id="ad-name" value={content.name} onChange={event=>setContent({...content,name:event.target.value})}/></div>
        <div className="placement-field"><label htmlFor="ad-body">广告正文</label><Input.TextArea id="ad-body" rows={5} count={{show:true,max:140,strategy:value=>Array.from(value).length}} value={content.body} onChange={event=>setContent({...content,body:event.target.value})}/></div>
        <div className="placement-field"><label htmlFor="ad-link">HTTPS 链接（可选）</label><Input id="ad-link" value={content.link??''} onChange={event=>setContent({...content,link:event.target.value||null})}/></div>
      </section>
      <section className="placement-section"><h3>广告片段预览</h3><div className="placement-preview"><p>{content.body||'请输入广告正文'}{content.link&&`\n${content.link}`}</p></div></section>
    </div>
    <div className="placement-footer"><DrawerFooter>{initial&&<Popconfirm title="归档素材？" description="不再用于后续新消息；关联配置和历史正文保留，不能通过重新启用投放恢复此素材。" onConfirm={()=>void archive()}><Button danger disabled={busy} >归档素材</Button></Popconfirm>}<Button disabled={busy} onClick={()=>{if(!dirty||window.confirm('放弃尚未保存的内容？'))onClose()}}>取消</Button><Button type="primary" loading={busy} onClick={()=>void save()}>{initial?'保存新版本':'保存素材'}</Button></DrawerFooter></div>
  </div>
}
