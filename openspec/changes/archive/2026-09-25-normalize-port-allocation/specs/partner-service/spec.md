# Spec Delta

## MODIFIED Requirements

### Requirement: 独立进程承载合伙人/积分/外部任务三域
partner-service SHALL 作为独立于 optimus-api 的 Nest 进程运行,承载合伙人档案与层级、渠道管理、积分账本(事件溯源)、外部任务提交与审核发放四类能力,通过服务目录接入平台,数据库连接可指向与 optimus-api 相同的 MySQL 实例。

#### Scenario: 独立启动
- **WHEN** 执行 partner-service 的 dev 启动命令
- **THEN** 服务在独立端口(8100)监听,不依赖 optimus-api 进程存活即可启动成功；8101 保留给本地 admin-app 开发，不是生产浏览器入口

#### Scenario: 与主服务共库不冲突
- **WHEN** partner-service 和 optimus-api 同时运行并各自对合伙人相关表发起读写
- **THEN** 两边的操作互不产生连接层面的异常,数据一致可见
