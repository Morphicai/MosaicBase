## MODIFIED Requirements

### Requirement: 默认品牌展示一致

平台默认页面 SHALL 使用 Morphix Platform 作为产品显示名，紧凑写法为 MorphixPlatform；不追加 CMS。平台 SHALL 直接使用现有 Morphix 设计系统的 M 与字标资产，并提供与之配套的浏览器图标。业务身份与账号标识 SHALL 独立于视觉品牌。部署者指定的站点名称与 Logo SHALL 优先于平台默认品牌，浏览器元信息与安装清单 SHALL 使用该站点品牌。

#### Scenario: 默认网站入口
- **WHEN** 访客打开未指定自定义品牌的网站
- **THEN** 顶部、页脚及默认元信息展示 Morphix Platform，使用 Mosaic Base 分层模块标识，登录和文档入口不再显示 Optimus CMS

#### Scenario: 部署者替换品牌
- **WHEN** 部署者保存自己的站点名称与 Logo
- **THEN** 网站顶部、页脚、浏览器图标与安装清单展示该站点品牌，不被平台显示名覆盖

#### Scenario: 小尺寸与深色背景
- **WHEN** 标识用于 16 像素浏览器图标或深色页脚
- **THEN** 图形仍可辨识，字标使用对应的浅色或深色版本，使用对应的浅色或深色字标
