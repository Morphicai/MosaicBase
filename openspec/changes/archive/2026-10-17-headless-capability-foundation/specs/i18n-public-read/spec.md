# I18n MF delivery delta

## MODIFIED Requirements

### Requirement: client-sdk 消费
词条运行SDK SHALL 通过Shell当前应用选择的MF提供，保留`load(namespace, locale)`返回扁平词条map、`t(namespace, key, locale)`与`clearCache()`契约及namespace/locale隔离的有期限内存缓存。内部类型/构建包 SHALL 不成为绕过应用映射的平行运行入口；后台增加或替换实现 SHALL 不要求修改业务能力名称。现有公开接口、源文回退、响应校验和应用内置提示行为保持。

#### Scenario: 缓存
- **WHEN** 同namespace/locale在缓存有效期内连续load两次
- **THEN** 第二次不发起HTTP请求，调用方仍得到该语言的词条map

#### Scenario: 真实平台更新
- **WHEN** 后台修改测试namespace的英文词条，后续SSR请求或CSR清缓存后读取
- **THEN** 所选MF SDK调用真实公开接口并显示新词条，不返回原型夹具或旧完成响应

#### Scenario: 替换词条实现
- **WHEN** 管理员替换该应用词条MF，消费者按刷新/重启规则启动
- **THEN** 原load(namespace, locale)调用执行新实现，缺失导出或加载错误如实返回，不改用本地SDK

## ADDED Requirements

### Requirement: MF读取保留缓存与语言正确性
词条MF SHALL 保留当前SDK的响应信封/namespace/locale校验、有期限缓存、在途请求处理和清缓存语义。加载失败与API读取失败 SHALL 分别反馈，不将错误缓存为成功空map；应用显示内置文案 SHALL 不被记录为远程读取成功。

#### Scenario: 快速切换与清理在途请求
- **WHEN** 中文请求较慢，用户切到英文并清缓存重新读取
- **THEN** 旧响应不覆盖当前语言或污染清理后的缓存，新请求实际执行
