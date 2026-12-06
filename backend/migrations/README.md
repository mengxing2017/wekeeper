# 数据库初始化与领域边界

项目尚未上线，没有历史业务数据。经明确授权，2026-12-06 将原 201–226 演进序列合并为当前模型的空库初始化基线。新基线不创建已退场对象，也不执行旧业务数据转换。

## 按业务识别文件

完整版本前缀为 `202612060`，文件按下表递增执行。领域文件保存当前函数、表、主键、索引和本地约束；不将全部业务表塞入一个大 SQL。

| 版本后缀 | 文件领域 | 内容 |
| --- | --- | --- |
| 101 | identity | 账号、会话、系统审计、应用元数据和媒体资产 |
| 102 | wecom_resources | 企业微信通讯录、群资源、同步、发送资格和渠道健康 |
| 103 | broadcast | 群发任务、快照、批次、目标和操作记录 |
| 104 | device_control | 设备注册、凭据、认证 WSS、心跳和控制命令 |
| 105 | mobile_resources | 手机目标、候选绑定、闭集环境观测和资源事件 |
| 106 | mobile_usage | 当前手机业务方案及不可变版本 |
| 107 | mobile_tasks | 草稿、预览、确认、任务目标、候选计划、尝试和调度状态 |
| 108 | mobile_execution | 单次执行授权、持久交付出站、结果和资源计费 |
| 109 | source_access | 来源调用方、凭据、nonce、查询用量和访问审计 |
| 110 | source_routing | 业务单位、来源路由、凭据关联、收件和消息交接 |
| 111 | keyword_filter | 敏感词规则头、不可变版本和过滤总开关 |
| 112 | advertising | 素材版本、投放和单位计数 |
| 113 | orchestration | 来源、资源策略、消息快照、编排、委托和渠道执行证据 |
| 114 | product_requests | 业务请求、预览、决策回放和事件 |
| 115 | mobile_dispatch_records | 任务受理、候选核对、传输及调度操作记录 |
| 116 | receiving_dispatch | 目标投递、候选投递和调度决策 |
| 117 | message_statistics | 管理统计查询快照 |
| 118 | relationships | 跨领域外键及相关函数，所有基础表创建后收尾 |
| 119 | device_and_directory_projections | 设备在线状态和企业微信群目录投影 |
| 120 | mobile_dispatch_projections | 手机传输、任务进度和责任记录投影 |
| 121 | receiving_dispatch_projections | 目标投递结果与跨渠道编排进度投影 |
| 122 | message_statistics_projections | 统计消息和目标事实投影 |
| 123 | business_triggers | 当前不可变证据、真实执行观察、调度审计和进度触发器 |
| 124 | initial_configuration | 当前默认配置及唯一初始全局敏感词版本 |

视图按依赖顺序直接创建最终定义，不使用占位视图再替换。保留当前签名执行包、授权、结果、快照和审计模型；不创建手机验收、交付激活、平台 UI flow、远程托管、工作空间或独立旧广告决定表。

## 迁移与开发库

SQLx 启动时按版本递增迁移，重复启动跳过已经成功的版本。**此次替换仅适用于未发布、无历史业务数据的基线重建；此后结构变化仍新增递增、forward-only migration。**

已应用旧序列的开发库必须人工完整重建，不能直接在旧 `_sqlx_migrations` 账本上启动新基线。启动器不自动清库、不忽略校验和、不改写账本，也不提供旧数据迁移或兼容回退。

- 可丢弃的 Compose 开发库使用根目录 `make reset-dev-database`，执行前确认没有需要保留的数据。
- 嵌入式开发使用 `devbox run -- make dev-embedded`，每次创建独立临时库。
- 数据库测试只接受显式的 `WEKEEPER_TEST_DATABASE_URL`，不得回退生产地址。

`backend/tests/database.rs` 验证空库、重复迁移、默认配置、退场对象缺失和当前设备约束，并防止基线恢复旧对象或中间投影；业务集成测试继续验证外键、不可变证据、真实授权与调度行为。
