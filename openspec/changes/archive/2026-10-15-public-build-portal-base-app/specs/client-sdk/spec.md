# Spec Delta

## ADDED Requirements

### Requirement: 公开内容读取校验业务成功信封
站点与文章SDK SHALL 验证业务成功code200及其数据契约。HTTP200但业务失败或信封缺失 SHALL 作为错误，不返回成功内容、空列表或表示未找到的null。只有文章详情HTTP404 SHALL 表示缺失。

#### Scenario: 伪成功响应
- **WHEN** HTTP200返回业务失败code或缺少成功code，即便data具有合法形状
- **THEN** SDK抛出错误，参考应用报告故障，不渲染成功内容

## MODIFIED Requirements

### Requirement: 站点配置客户端
SDK SHALL 提供匿名读取公开站点配置的客户端，可指定语言，返回按该语言解析后的公开配置，其中包含实际采用的语言、是否因缺失文案而回退以及站点启用的语言列表。返回值 SHALL 经过站点契约校验；服务端拒绝未启用语言时，SDK SHALL 以错误返回而不是静默改用默认语言。

#### Scenario: 按语言读取站点配置
- **WHEN** 调用方以 en-US 读取站点配置
- **THEN** 得到 en-US 的通用名称、描述、品牌与 SEO，以及启用语言列表；首页编排、固定导航和页脚由应用维护

#### Scenario: 文案缺失时回退可见
- **WHEN** 请求的语言已启用但站点没有该语言文案
- **THEN** 返回默认语言文案，并标明发生了回退

#### Scenario: 未启用的语言
- **WHEN** 调用方请求站点未启用的语言
- **THEN** SDK 返回错误，不返回默认语言文案充数

#### Scenario: 响应不符合契约
- **WHEN** 服务端返回的站点配置缺少必需字段
- **THEN** SDK 报告契约校验失败，不把残缺数据交给调用方
