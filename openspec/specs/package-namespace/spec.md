# package-namespace Specification

## Purpose
统一Mosaic Base根项目与自有包的技术命名，使使用者通过当前包名安装、构建和消费平台能力；约束内部依赖、构建选择器和锁文件保持一致，并明确包身份与运行配置、持久化身份及冻结历史名称之间的边界。

## Requirements

### Requirement: 自有包统一命名

根项目 SHALL 使用mosaic-base，自有具名子包 SHALL 使用唯一的@mosaic-base scope包名；仅提供测试模块类型的无名元数据不要求成为发布包。

#### Scenario: 检查清单
- **WHEN** 检查根、workspace和嵌套admin-app的自有清单
- **THEN** 根名为mosaic-base，具名子包使用@mosaic-base/*且无重名，不存在旧scope委托包

### Requirement: 仓库调用与交付一致

依赖、导入、包选择器、构建/CI、锁文件和当前接入文档 SHALL 引用真实包名；目录路径与运行身份 SHALL 依据各自实际契约，不由包重命名自动改变。

#### Scenario: 构建并消费新scope
- **WHEN** 使用锁文件安装、构建SDK和受影响应用并通过新scope导入
- **THEN** 能解析真实导出，适用测试通过，不依赖旧scope别名；第三方依赖版本保持不变

#### Scenario: 错误本地依赖
- **WHEN** 本地workspace/file依赖仍指向旧包名或锁文件保留旧scope
- **THEN** 包命名检查失败并给出文件与命名问题

### Requirement: 品牌遗留分层处理

当前品牌指南 SHALL 区分已完成的包名迁移与CLI/导出/配置/协议/持久化身份的剩余范围，保留冻结历史的原始名称。

#### Scenario: 恢复后续迁移
- **WHEN** 开发者继续处理Optimus遗留标识
- **THEN** 可找到实际位置、目标名、影响与验收要求，不把包名迁移当作会话、数据或密码学域已迁移
