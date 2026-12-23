# 来源接入 v2

每个下游对应一条调用方凭据，对外只配置 key_id 和 secret，不再提交 source_id。内部 source_id 仅用于已有密文、回执和幂等记录；机器认证元数据保留该字段，由下游后端自动读取，不展示或要求人工填写。

消息接收管理通过“调用方凭据”和“消息分发路由”分别维护凭据与路由，通过“收件与回执”查看源消息和处理结果。新增凭据时在同一事务生成内部调用方身份 source_id；新增路由时选择调用方凭据，路由状态自动控制接入关联，后端解析内部归属。单位名称、凭据备注、路由名称及路由备注分别保存。

WeKeeper 是上游，Linjian 是下游调用方。请求均由 Linjian 发起，WeKeeper 不回调、不检查下游在线状态，不保存可信网址或内容路径前缀。下游自行构造完整 content，WeKeeper 原样接收，不拼接标题或链接，不校验正文内 HTTPS URL，不抓取。title、detail_url、external_content_id、version、sequence 已从接入结构删除。source_callers 仅保留稳定身份和授权修订，以保留幂等身份、历史回执与审计。

持久数据库运行前配置 `WEKEEPER_SOURCE_MASTER_KEY_V1`：32 随机字节的无填充 base64url 编码，作为 AES-256-GCM 主密钥。通过部署 secret 管理，不写入版本库。主密钥必须稳定保留；替换主密钥前须迁移密文，不能直接更改环境变量使旧凭据不可解密。数据库保存密文、版本及与 key_id 绑定的 AAD，普通列表与详情不回显 secret，授权查看接口按需解密并返回同一密钥。`make dev-embedded` 在未设置或为空时自动生成仅供本次临时数据库使用的主密钥，不输出密钥值；已有非空配置保持不变。

凭据创建后，可在业务页面详情点击“查看密钥”，反复查看、复制或下载同一密钥，无需后台命令。POST `/api/v2/admin/source-credentials/{key}/secret-reveals` 使用 `source-credential-secret-reveals` 空属性 JSON:API 文档；沿用会话、CSRF 与凭据管理权限，返回 key_id、secret，并设置 `Cache-Control: no-store`。每次成功查看记录审计，不保存 secret 到日志、审计或前端查询缓存。查看不受 `delivery_pending` 限制，不修改凭据有效期、版本或绑定。

密钥查看与来源请求采用相同的来源身份共享锁顺序，并对凭据使用键共享锁：保留与凭据管理/删除的顺序，不排他锁住凭据的正常使用时间更新。过期 nonce 由 runtime 每 5 秒在独立短事务内清理，每批最多 1000 条并跳过已锁记录；鉴权和回执查询不承担垃圾清理。当前 nonce 仍在业务事务之前独立消费，失败请求也不能重用；签名有效窗口、速率记账和审计不变。

仍支持具有受控主机及数据库访问权限的运维人员执行文件交付：

```bash
cargo run --manifest-path backend/Cargo.toml --bin source-secret-delivery -- \
  --key-id <key_id> --operator <operator-reference> --output <new-private-file>
```

命令使用现有 WEKEEPER_DATABASE_* 配置，创建不可覆盖的 0600 文件并记录一次性交付。将文件内容通过组织认可的密钥交付渠道交给对应 Linjian 管理员，按密钥管理制度删除交付文件。命令重复交付被拒绝；页面查看不受此限制，可再次查看原密钥进行核对。数据库账号及密钥应仅授予有交付职责的人员。

机器路径为 POST `/api/v2/source-authentications`、POST `/api/v2/source-route-checks`、POST `/api/v2/source-events` 和 GET `/api/v2/source-receipts/{receipt_id}`。JSON:API、字节规范、限制及错误目录位于本项目 `api-contract/source-v2/`。认证没有 access_token，消息请求无需先单独认证，但每次都需新 nonce、当前时间和签名。GET 幂等头为原 event_id，不能使用 receipt_id 代替。

凭据列表支持 page、search（标识/名称）、key_id、status、valid_from、valid_until（时间上界）筛选；更新带 revision；路由接入状态由路由启停操作维护，路由关联详情可单独分页查询。不提供轮换接口；签发的凭据与下游绑定。`valid_until: null` 或省略截止时间表示长期有效，指定截止时间时必须晚于生效时间；鉴权仍检查状态及生效时间。删除在同一事务中物理删除凭据、关联路由、路由授权与 nonce；保留历史收件、inbox、任务及审计，历史路由标识不依赖现存路由外键。迁移清理既有软删除记录。

收件与 inbox 同事务持久，事件唯一键为 `(source_id,event_id)`，相同摘要返回原 receipt，不同摘要冲突。nonce 独立提交后不因正文无效回滚。来源共享锁与控制写锁使鉴权/删除形成确定顺序；同事件的独立 nonce 重投通过事件级锁收敛到同一回执，不串行阻塞其他路由。每 key 每分钟最多 600 个通过签名的请求，计数与 nonce 在共享数据库内；过期 nonce 分批清理，事件幂等身份不随之删除。

接收成功只表示持久受理。接入在同一事务保存消息和可靠交接记录；独立 message_orchestration 是唯一自动发送入口，按业务单位读取接收配置，先持久冻结目标、候选，再保存一次广告决定，通过同库事务幂等创建通道任务及委托。进程重启和响应丢失复用已有决定，不重复建任务或计数。

工作空间、配置版本、群独占、内容撤回、版本替换和授权撤销不参与即时消息流程。没有目标群的消息终结为未下发成功；配置变更只影响新消息。不接收 content.withdrawn，返回 unsupported_event_type，且不创建收件或任务。历史快照、签包、结果和审计继续保留；旧控制表以新的前向迁移归档并下线。

广告优先级为单位 > 平台 > 全局，同一有效范围内轮询广告，业务单位各自计数。每条消息零个或一个广告，单广告正文最多 140 个 Unicode 标量；不可用或组合超限直接使用原消息。通道只接收冻结的正文、目标、候选和授权，不读取来源路由或广告配置。

结果从通道持久账本投影到管理员消息与处理详情，固定周期按队列有界扫描。手机的候选换机、业务额度和单次执行许可保持有效；手动任务继续逐任务人工确认。仅系统管理员通过即时消息页面查询结果，无需工作空间成员身份。

机器回执仅含 event_id、status=received、received_at；新建 202，同字节重投与核对查询 200。接收提交不等待内部检查或发送，内部失败不改变机器回执，不要求下游轮询或重投。路由检查只体现接入授权，不读取通道执行配置。

管理员收件查询使用 POST `/api/v2/admin/source-routes/{route}/receipt-queries`，在请求体中按源消息字面内容或完整事件 ID 搜索，返回稳定游标。源正文搜索索引在收件事务中维护；未索引记录存在时返回明确错误，不隐瞒不完整结果。查询只读，不补发消息；正文和搜索词不写入审计。
