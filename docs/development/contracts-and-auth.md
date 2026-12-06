# 接口契约、身份与全局管理员权限

适合同时修改后端和客户端的开发者。共享 DTO/client 只定义在 `api-contract/`，业务 JSON:API 与 Rust 序列化使用共享 fixture 核对。

## 一次接口修改的步骤

1. 明确资源类型、字段、状态、错误码及授权范围。
2. 修改 Rust 请求/响应模型、用例和端口实现；HTTP 层不写 SQL。
3. 修改 `api-contract/` 对应模块类型与 client，同步 fixture。
4. 仅在对应 feature 的 `api/index.ts` 引用 contract，由页面使用该入口；不在 shared 重写 DTO 或绕过 client 请求。
5. 同时执行 TypeScript 契约测试与 Rust 序列化契约测试。TS 编译不能证明 Rust wire 格式一致。

## 凭据与边界

| 调用者 | 凭据与检查 |
| --- | --- |
| Web 后台 | Cookie session、Origin、CSRF 及用例权限 |
| 手机设备 | 专用设备凭据与代次/会话，不接受浏览器身份冒充 |
| 全局分发资源 | 全局系统管理员权限；真实通道执行身份分别校验 |

Web 分发业务统一检查全局系统管理员权限及账号启用状态。模板、群、设备和任务继续核对真实资源、资格、候选及当前有效状态，不能只凭前端可见跳过服务端授权。

## 发送接口

创建、确认、调度签发、认证 WSS 直接交付和结果上报必须保持当前幂等及 fencing 语义。人工确认、单次调用授权、unknown 人工核对不因新增通道或页面拆分而放宽。不接入千寻、Hook 或 Binlog 发送。

手机仅保留当前直接交付链路，不增加领取、申请执行许可或兼容回退。当前手机流程见[手机手动发送与自动任务](../guide/operator/mobile-execution-tasks.md)，历史解释不得覆盖现行架构约束。

### 手机人工任务分页查询

- `GET /api/v1/mobile-execution/shared-v2-task-list`：固定读取 `authorization_kind=manual`，不会混入来源自动任务。
- `GET /api/v1/mobile-execution/shared-v2-draft-list`：读取尚未确认、可恢复的人工草稿；自动来源执行中间对象不可作为人工草稿恢复。
- 两者返回 JSON:API resource，类型分别为 `mobile-manual-task-pages`、`mobile-manual-draft-pages`；attributes 包含 `id`、`items`、`has_more`、`next_cursor|null`、`observed_at`。

查询参数：`page_size`（默认 30，范围 1–100）、`cursor`（上次返回的不透明游标）、`client_kind`（`wecom|wechat`）、`business_unit_id`、`without_unit=true`、`search`（正文或 ID 子串，最多 200 字符）、`from` / `until`（包含边界的 ISO 时间）。任务查询另支持 `status`；草稿查询可用 `draft_id` 精确定位。单位与无单位筛选不能同时指定，起点不得晚于终点。未知字段、无效枚举、游标或时间拒绝，不静默忽略。

任务状态沿用现有领域投影：`dispatching|completed|stopped|dispatch_failed|confirmation_expired|needs_review`。筛选在服务端完成后再形成页面，按 `created_at DESC, id DESC` 稳定遍历，可查超过 100 条。页面是实时观察，不承诺跨多次翻页的数据库快照；任务状态变化后应刷新列表。

人工行包括真实来源、客户端、单位、正文摘要、创建时间、任务状态、目标数量、已完成数量及历史未知风险。正文摘要最多 80 字符，不能用来替代最终确认的完整正文。共享序列化夹具是 `api-contract/fixtures/manual-mobile-task.json`。任务详情另返回 `authorization`（完整正文、真实服务执行身份及配置/消息/回执关联）与原有 `authorization_kind`、`confirmed_by`，客户端不得通过有无单位猜来源。

以上均是读模型变化，不修改手机执行包、控制协议或候选调度；读取继续核验身份、账号启用和全局系统管理员权限，不引入工作空间或单位权限分区。

## 广告素材与投放列表

两个管理对象使用独立页面和原资源接口，不增加工作空间或审批：

| 接口 | 查询 | 响应属性 |
| --- | --- | --- |
| `GET /api/v2/admin/ad-materials` | `page[number]`、`page[size]`、`q`、`archived` | `items`、`has_more`；行包括素材原字段和 `placement_count` |
| `GET /api/v2/admin/ad-placements` | 分页及 `material_id`、`scope_kind`、`platform_id`、`unit_id`、`enabled`、`eligibility` | `items`、`has_more`、`observed_at`；行包括配置原字段和 `material_summary`、`scope_label`、`eligibility` |

分页默认 30、最大 100，页码范围 1～100000；服务端先筛选再分页，按 ID 确定排序。`q` 最多 200 个 Unicode 标量，去掉首尾空白后按名称或正文进行不区分大小写的字面子串匹配，不解释 SQL 通配符。`placement_count` 包含所有关联配置（包括停用与到期），不是实际投放或发送数。单条素材读取仍返回原素材视图；版本历史继续独立分页。

范围类型为 `unit|platform|global`；查询单位必须同时提供其所属平台，后端拒绝跨平台组合。`material_summary` 为当前素材名称、归档状态与 `content_version`，不依赖前端素材列表页；范围名称来自既有目录，平台没有可用名称时保留 ID，不丢历史配置。

`eligibility` 按优先顺序为 `material_archived|disabled|scheduled|expired|eligible`，分别表示素材归档、开关停用、尚未生效、已到期、满足时间与素材条件。以单次捕获的 `observed_at` 执行投影与筛选：`valid_from <= observed_at` 且 `valid_until == null || observed_at < valid_until`。`eligible` 不代表被选中、发送或送达。页面每 30 秒及重新聚焦时刷新。

查询继续校验身份、账号启用与系统管理员权限。新建、发布新版本、归档、创建配置和修订启停沿用原写接口。共享列表夹具 `api-contract/fixtures/advertising-management.json` 由 Rust 序列化测试和 TS client 测试共同验证；广告选择、轮询及最终正文冻结不变。

## 业务预览、发布及范围办理

模板、官方成员范围和限额使用短期预览及一次确认；摘要绑定操作者、动作与依赖，确认重验真实权限和修订，响应丢失重试复用结果。业务申请与支持答复留在产品内；安装凭据、检查外部权限、交付和发布仍使用开发/运维工具。

共享输入夹具为 `api-contract/fixtures/product-workflows.json`，Rust 的 `http_contract` 与 TS client 测试共同核对 JSON:API 类型和未知字段。

无法监听数据库 socket 的环境可先运行以下离线检查：

```bash
python tools/check_product_workflows_sql.py --postgres-bin /path/to/postgresql/bin
```

脚本使用临时 PostgreSQL 单用户模式执行前向迁移、准备仓储中的字面量 SQL，并核对旧兼容结构已移除、确认结果、申请唯一性和事件不可改写。它不读取 `DATABASE_URL`，不替代显式 `WEKEEPER_TEST_DATABASE_URL` 下的 SQLx 事务、并发和权限测试。真实官方接口、部署仍按对应运行手册验收。

当前首次部署不提供人工分享和 v8 历史任务 HTTP 入口、旧草稿转换或人工采样收尾。正式手机发送遵守当前业务授权、有效执行配置、手机现场条件和单次许可；不读取研发交付或验收记录作为门禁；断线结果恢复、单次许可与审计仍属于当前任务协议。

系统管理员可管理和确认任务；普通账号不能访问分发管理接口。

手机本机托管意愿不属于平台授权模型；可选环境观测与版本 2 控制帧见[设备环境与控制协议](./device-environment-protocol.md)。环境缺失或过期不影响任务签发。
