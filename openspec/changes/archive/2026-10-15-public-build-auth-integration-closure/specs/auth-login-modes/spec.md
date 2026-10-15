# Spec Delta

## ADDED Requirements

### Requirement: 应用内浏览器回跳保持同源
C端应用 SHALL 将浏览器本地保存的回跳意图限定为应用内路径，拒绝绝对外部URL、协议相对地址、反斜杠和控制字符。语言入口代理 SHALL 保留实际请求origin，避免主机别名转换导致Cookie离开原作用域。

#### Scenario: 歧义外部回跳
- **WHEN** 浏览器本地回跳意图为 `/\outside.test`
- **THEN** 登录完成后留在当前应用的安全首页，不导航外部主机

#### Scenario: 本地请求主机
- **WHEN** 在127.0.0.1完成登录并返回语言首页
- **THEN** 重定向仍保留该请求origin，不自动改为localhost或其它站点
