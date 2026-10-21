# public-build-distribution Specification

## Purpose

定义Mosaic Base自有源码对外分发时的许可、第三方归属、开发与安全报告和版本状态要求，使使用者能按实际可用资料部署和扩展，且未发布或未验证能力不会被描述成已完成的公开交付。

## Requirements

### Requirement: 自有许可与第三方归属一致

仓库自有源码 SHALL 使用以Morphix为版权主体的根MIT LICENSE，自有包许可元数据 SHALL 与其一致。第三方代码、资产和运行组件 SHALL 保留原版权及许可，根许可 SHALL 不被描述为对所有第三方组件重新授权。

#### Scenario: 阅读源码许可
- **WHEN** 使用者从根或自有包查看许可
- **THEN** 可定位一致的MIT许可与Morphix主体，并能找到第三方归属说明

### Requirement: 分发资料反映实际状态

交付资料 SHALL 提供当前部署/SDK/应用扩展入口、贡献与安全报告方式、版本和已知限制。源码与历史秘密检查、生产依赖风险 SHALL 以脱敏证据记录；未完成公开仓库/公网演示/同版验收 SHALL 不标为已发布。

#### Scenario: 当前未发布版本
- **WHEN** 只有模块和本地部署验收而尚无统一公开发布
- **THEN** 版本资料标明未发布和适用限制，不提供伪造的发布/演示声称
