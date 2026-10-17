# capability-module-management Specification

## Purpose
定义首版MF登记、应用选择和默认替换的最小管理功能，使维护者保存当前地址/导出/端/启停并由消费者重新启动后使用；版本、兼容、发布快照及实例治理明确延期，不以保存成功声称运行已成功。

## Requirements

### Requirement: MF条目简单登记
管理端 SHALL 支持MF条目的key/名称/entry/expose/运行端/启停的读取和维护，保留普通表单校验。首版 SHALL 不建立模块版本仓库、契约兼容检查、依赖图或制品完整性验证。

#### Scenario: 保存MF
- **WHEN** 管理员提交有效基本字段
- **THEN** 当前配置保存并可回读，不执行额外版本/兼容判断，也不显示为已运行成功

### Requirement: 应用能力映射可以替换
管理员 SHALL 能为应用能力选择MF条目、增加/替换默认映射并保存。消费者在刷新或Node重启后读取当前配置；同一应用/能力/运行端只保留一个明确选择。

#### Scenario: 默认替换
- **WHEN** 管理员把应用A的文章能力改为自定义MF
- **THEN** A重新启动后通过原能力名称加载新配置；既有实例不承诺立即切换，兼容由开发者保证

### Requirement: 启停与结果不混同
条目停用在消费者读取新配置后 SHALL 阻止相应加载/获取，保存 SHALL 只表示配置已保存。当前Node启动配置和browser内存实例 SHALL 不被宣称已立即更新。首版不建立发布审批、不可变组合、集群实例反馈/对账或自动回退；已执行JS和业务API授权分别处理。

#### Scenario: 加载失败后恢复
- **WHEN** 保存的新地址加载失败
- **THEN** 消费端可见实际错误，维护者可手动改回映射并重启，不自动切换旧版本

#### Scenario: 停用后重新启动
- **WHEN** 管理员停用已绑定MF，browser刷新或Node宿主重启读取新配置
- **THEN** 该能力加载明确失败，后台不声称旧实例或全部业务API已同步停用

### Requirement: 后台权限和私有配置保留
管理读取/写入 SHALL 使用既有管理员权限；普通用户不能修改远程代码入口。browser配置 SHALL 不含服务端秘密、用户Cookie或内部私有凭据。

#### Scenario: 只读用户修改
- **WHEN** 只读管理员请求保存或停用MF
- **THEN** 后端拒绝，配置不变

### Requirement: 配置关联与持久化明确
模块key与应用appId SHALL 唯一；应用每个能力每运行端 SHALL 只有一个选择，所选模块运行端 SHALL 匹配。一次应用配置保存 SHALL 完整校验并原子生效，重启后可回读。被应用引用的MF SHALL 不被直接删除，先移除或替换引用后才可删除。

#### Scenario: 删除仍在使用的模块
- **WHEN** 管理员删除仍被Shell入口或应用能力引用的MF
- **THEN** 返回引用冲突，模块与应用配置不变

#### Scenario: 错误运行端的批量保存
- **WHEN** 一次映射修改中包含不存在或运行端不匹配的模块
- **THEN** 整次保存被拒绝，先前有效配置保持，不能部分写入

### Requirement: 分端启动配置按调用者投影
公开bootstrap SHALL 仅返回该应用所需的browser Shell/能力描述与允许公开信息，不返回其他应用、Node入口或私有上下文。Node启动配置 SHALL 要求当前有效服务身份、显式shell-config:read授权及应用owner匹配；该授权 SHALL 不因代码提供方信任级别自动授予。未知/停用应用或关联停用服务 SHALL 不提供可启动配置。

#### Scenario: 读取其他应用的Node配置
- **WHEN** 普通用户、无授权服务或其他owner服务请求某应用Node配置
- **THEN** 请求被拒绝，不返回其入口或私有描述；合法owner服务仍需显式授权

#### Scenario: 公开配置边界
- **WHEN** 匿名浏览器请求某个启用应用的bootstrap
- **THEN** 只获得其browser投影，不获得Node地址、Cookie、密钥或其他应用映射

#### Scenario: 首次默认配置与重启
- **WHEN** 管理员创建应用、选择默认MF并保存，随后重启Core和消费者
- **THEN** 映射仍可回读并按显式选择运行，不被每次启动的默认模板覆盖
