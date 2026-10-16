## MODIFIED Requirements

### Requirement: 子应用侧 SDK

`@mosaic-base/admin-embed` SHALL 提供有超时的 init、requestToken、onTokenRefresh、getContext 和 onContextChange。SDK SHALL 拒绝非父窗口消息；身份刷新失败 SHALL 及时拒绝等待者。直接打开子应用 SHALL 超时降级且不得获得管理身份。仓库内服务交付的 UMD 资产 SHALL 同步自同一 SDK 源文件。

#### Scenario: 伪造父窗口
- **WHEN** 同源 sibling window 伪造握手或身份消息
- **THEN** SDK 忽略该消息

#### Scenario: 直接打开降级
- **WHEN** 子应用不在管理基座 iframe 中
- **THEN** init 超时拒绝且不获得主会话或嵌入身份
