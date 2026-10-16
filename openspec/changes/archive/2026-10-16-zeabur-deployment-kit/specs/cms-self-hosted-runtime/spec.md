## ADDED Requirements

### Requirement: 托管Docker可明确选择服务
系统 SHALL 提供Core、Portal、Admin的独立Docker构建入口及按服务配置说明，部署者 SHALL 能从相同仓库根构建正确服务，并区分私网地址、公开HTTPS、持久卷和共享秘密；不依赖托管平台自动执行Compose。

#### Scenario: 同仓库部署三个应用服务
- **WHEN** 部署者分别选择Core、Portal和Admin的构建入口
- **THEN** 每个镜像只运行对应应用并声明自己的端口，配置说明明确内部连接和公开域名的归属

### Requirement: 托管启动校验及持久卷权限
托管Docker入口 SHALL 在启动前检查必要配置，只报告字段名且不输出秘密值；服务 SHALL 监听平台PORT。Core SHALL 支持独立空持久卷，初始化必要目录权限后以非root身份运行，普通重启 SHALL 不重置已有数据。

#### Scenario: 面板缺少共享秘密
- **WHEN** 服务缺少其必需的签名或加密配置
- **THEN** 启动被拒绝，输出缺失key名称，不输出其它秘密或使用共享开发值

#### Scenario: 空卷和重启
- **WHEN** Core首次挂载无预置应用写权限的空/data卷，并在写入数据后保留卷重启
- **THEN** 必要数据目录可写，应用以非root运行，重启保留已写数据

#### Scenario: 托管部署的验收范围
- **WHEN** 交付托管Docker文件与部署说明
- **THEN** 区分本地构建/容器验证与平台实际部署，不把未执行的公网、TLS或跨架构检查标记为通过
