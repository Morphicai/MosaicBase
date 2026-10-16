# Design

## Context

Zeabur官方Dockerfile文档支持按服务名/显式Dockerfile路径部署，不支持Compose。服务内网hostname由控制台提供，Git Docker服务只暴露一个端口，持久卷按服务隔离。当前根Dockerfile含三个应用target，默认最后为Admin；数据库与媒体均在Core。

## Goals / Non-Goals

提供三个可直接选择的Dockerfile和可复制的按服务配置，保持默认SQLite/local/Redis与业务接口。准备文件和本地运行检查不等于云端Git构建、域名/TLS/回调或AMD64支持实测。不做云端账号接入、付费资源创建、npm/镜像发布和全量品牌改名。

## Decisions

1. 根Dockerfile继续作为唯一构建定义，以零依赖脚本生成Dockerfile.core/portal/admin，保留依赖层、builder、runtime-base及所选应用stage。选择已公开记录的ZBPACK_DOCKERFILE_PATH；不假设存在未文档化的build-target变量，不将构建根设为应用子目录。
2. Zeabur部署三个Git服务，Redis由数据库模板配置在同一项目；Core与Redis不绑定公网域名。服务URL使用面板显示的私网地址，不推断服务改名会改变hostname。公开HTTPS分别绑定Portal/Admin，由Zeabur处理入口，无额外Caddy。
3. 托管入口在启动前校验必要key和地址，仅报告字段名；不在builder声明秘密ARG。Core从平台PORT设置APP_PORT，绑定0.0.0.0；Portal/Admin采用Next standalone已有PORT契约。
4. Core仅挂载/data，固定子目录/data/sqlite和/data/media。为无预置权限的空卷初始化目录，短暂root初始化后通过su-exec切换node运行应用；不递归改写已有文件、不重建数据、不改变Compose原本的非root运行。Portal/Admin不需要数据卷。
5. Core保持单实例与Recreate重启，Redis使用其独立卷。HTTPS规范origin与预览共享秘密由面板对齐；引导不输出真实密码或签名URL，不将部署者自己的文章/图片随Git分发。

## Risks / Trade-offs

- 三个Dockerfile复制构建定义可能漂移 → 生成器和CI校验精确一致，修改根定义后重新生成。
- 挂载覆盖镜像目录或无写权限 → 固定独立/data子目录，以root-owned空卷做实际重启/权限测试，业务进程仍非root。
- Zeabur默认端口/变量/探测有平台行为 → 用已文档化接口并说明实际面板复核；本地验证不扩称云端通过。
- 三个服务各自构建全workspace应用有成本 → 首版复用已验证构建链，不为优化部署成本重写分层；之后可按测量改造构建闭包。

## Validation

本地检查生成文件、env模板、缺失配置不泄密、单端口和运行用户；构建Docker入口并以隔离临时Redis/Core/前端运行验证实际HTTP、空卷权限及重启。云端项目连接、域名、TLS与最终部署由后续实际目标验收；必要限制保留在当前指南。
