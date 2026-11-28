# Proposal

## Why

可选内容应用已经展示博客并支持同址切换语言。希望同一应用也能发布新闻、公告和通用文章目录，统一登记入口。

## What Changes

- 在原有博客安装器增加显式的 sections 操作，一次登记博客、新闻、公告和文章目录。
- 新入口复用发布内容、同源媒体及同址语言机制。文章目录的范围由部署配置选择。

## Capabilities

### Modified Capabilities

- optional-content-blog: 增加共享内容应用的路由登记和分类浏览。

## Impact

可选内容镜像、Compose 配置和 Portal 服务目录。标准安装保持不变。本次不改文章存储、后台分类界面或现有文章链接。
