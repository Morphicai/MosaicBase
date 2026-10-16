# Proposal

## Why

用户选择Zeabur托管Docker部署，现有Compose不能直接导入该平台，根Dockerfile默认只产出Admin。需要提供可明确选择的服务镜像入口与面板配置指南，让部署者通过仓库关联、变量、私网和数据卷完成部署准备。

## What Changes

- 从当前Docker构建定义生成Core/Portal/Admin三个独立Dockerfile入口，不升级依赖或改变应用边界。
- 为托管入口提供运行时配置校验、PORT绑定与空卷权限准备，Core应用进程以node用户运行。
- 提供Zeabur服务/私网/变量分工、Core持久卷、域名/HTTPS、Setup及重启验收指南，区分文件可用与云端实测。
- 增加生成一致性、缺配置/权限/启动入口的检查并接入CI；沿用Compose与当前SDK。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `cms-self-hosted-runtime`：新增托管Docker的明确服务选择、运行配置和卷权限契约；不宣称Zeabur云端已经验收。

## Impact

根Dockerfile派生入口、deploy/zeabur启动文件与公开变量模板、生成与测试脚本、文档及默认运行规范。只在本地准备和验证，不创建Zeabur项目、不发布镜像、不读取或写入本地真实秘密/业务数据；T11/T12公网与候选验收保留未完成事实。
