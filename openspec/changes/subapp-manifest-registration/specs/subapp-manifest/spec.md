## ADDED Requirements

### Requirement: 子应用用一份 manifest 自描述
子应用 SHALL 用单一 manifest 声明自己的接入信息：路由前缀、入口类型、
探测路径、菜单默认值，以及权限清单（资源 + 动作 + 用途）。
manifest SHALL 与实现同库同版本。

形态非法的 manifest SHALL 在声明时（而非运行期）被拒绝。

#### Scenario: 一次声明覆盖全部接入信息
- **WHEN** 子应用声明 manifest 并注册
- **THEN** 平台从中取得它的探测路径、入口类型、路由前缀与权限清单，
  管理员不必手填这些字段

#### Scenario: 权限声明产出带类型的码
- **WHEN** manifest 中声明 `{ partner: ["read", "write"] }`
- **THEN** 代码里可用 `P.partner.write === "partner-service:partner:write"`，
  拼错属性名在编译期报错

#### Scenario: 形态非法在启动期就失败
- **WHEN** manifest 中出现 `Partner`（大写）或空动作数组
- **THEN** 声明调用抛错，服务起不来——拼错的码表现为"莫名其妙 403"，很难反查

#### Scenario: 每个资源必须写明用途
- **WHEN** 声明一个新资源却没有给出用途描述
- **THEN** 校验失败——用途是授权界面向管理员解释这个资源的唯一来源

### Requirement: manifest 字段分为自声明与平台裁决两类
平台 SHALL 把 manifest 字段分为两类并分别处理：
自声明字段采信上报值；平台裁决字段 SHALL 忽略上报值。

平台裁决字段至少包括：服务标识、部署地址、启用开关、代码可信级别、
服务被授予的平台能力、菜单归组与排序。

#### Scenario: 自称可信级别被忽略
- **WHEN** 子应用在 manifest 里声明 `trustLevel: "first-party"`
- **THEN** 该值被忽略——可信级别是平台对代码提供方的评估，自称等于自我提权

#### Scenario: 自称服务能力被忽略
- **WHEN** 子应用在 manifest 里声明 `grants: ["platform:file:write"]`
- **THEN** 该值被忽略——`grants` 是平台授予服务的能力，自称就是自己发权限

#### Scenario: 路由前缀是申请而非生效
- **WHEN** 子应用声明 `pathPrefix: "/"`
- **THEN** 平台不直接采纳，而是作为申请进入裁决；前缀全域唯一，
  直接采纳等于允许劫持全站路由

#### Scenario: 忽略是显式的
- **WHEN** manifest 中包含平台裁决字段
- **THEN** 注册响应中说明哪些字段被忽略，而非静默丢弃

### Requirement: 协议版本必须被真正分支处理
manifest SHALL 携带协议版本号。平台 SHALL 按该版本选择解析路径，
SHALL NOT 只记录不使用。

平台 SHALL 至少保留对上一个协议版本的解析能力。

#### Scenario: 旧协议版本仍可注册
- **WHEN** 平台已升级到协议 v2，某三方子应用仍上报 v1 manifest
- **THEN** 注册成功，缺失的 v2 字段取默认值——三方团队无法被要求同步升级

#### Scenario: 未知协议版本被明确拒绝
- **WHEN** 子应用上报的协议版本高于平台支持的最高版本
- **THEN** 注册失败并指出平台支持的版本范围，而非按最新版硬解析

#### Scenario: 旧版本解析能力有测试覆盖
- **WHEN** CI 运行注册相关测试
- **THEN** 其中包含以上一个协议版本注册的用例——
  否则版本号会退化成装饰（`admin-embed` 的 `version: 1` 就从未被基座读取）

### Requirement: 内容修订由平台按指纹计算
平台 SHALL 按 manifest 的自声明内容计算指纹，并据此判断是否发生变更。
平台 SHALL NOT 采信子应用自报的修订号作为"变没变"的判据。

#### Scenario: 同内容重复上报不产生变更
- **WHEN** 子应用重启并上报与当前完全相同的 manifest
- **THEN** 指纹一致，不产生新的修订记录

#### Scenario: 改内容不改版本号仍被识别
- **WHEN** 子应用修改了权限清单但没有递增自报的修订号
- **THEN** 平台按指纹识别出变更——验证依据不能交给被验证方

#### Scenario: 每个生效修订留存历史
- **WHEN** manifest 变更生效
- **THEN** 记录指纹、生效时间与来源，可查"谁在什么时候改了路由前缀或权限清单"

### Requirement: manifest 变更按影响分档生效
平台 SHALL 按变更的影响面决定生效方式：
无影响的变更直接生效；扩大可授权范围的变更生效但需产生待决事项；
影响线上路由或既有访问的变更 MUST 经平台裁决后才生效。

#### Scenario: 展示性变更直接生效
- **WHEN** manifest 只改了菜单标题或图标
- **THEN** 直接生效，不需要任何确认

#### Scenario: 新增资源产生待决事项
- **WHEN** manifest 新增一个资源
- **THEN** 资源出现在授权界面，同时产生"哪些角色该获得它"的待决事项——
  新增可授权范围不该默认发生

#### Scenario: 改路由前缀必须裁决
- **WHEN** manifest 修改 `pathPrefix` 或 `apiPathPrefixes`
- **THEN** 变更进入裁决，确认前不影响线上分流

#### Scenario: 改入口要求码需确认
- **WHEN** manifest 修改入口的 `permCode`
- **THEN** 变更需确认——改了会让原本能进入的角色进不去

### Requirement: 平台校验 manifest 中权限码的命名空间归属
平台 SHALL 校验 manifest 权限清单里的每个码都属于该服务自己的 namespace。
任一码越界，整次上报 SHALL 被拒绝。

#### Scenario: 越界声明被拒绝
- **WHEN** `partner-service` 的 manifest 中包含 `platform:user:write`
- **THEN** 平台拒绝该次上报并说明越界的码——少了这道校验，
  "子应用声明自己所需权限"就等于"子应用自己发权限"

#### Scenario: 拒绝是整体的，不做部分接受
- **WHEN** 上报的 10 个码里有 1 个越界
- **THEN** 整份 manifest 被拒绝，而非静默丢弃越界那一个——
  部分接受会让上报方以为全部生效，少掉的那个要等线上 403 才被发现

### Requirement: 声明是权威，工具不得自动改写
manifest SHALL 是「这个应用有哪些权限」的唯一事实来源。
辅助工具 MAY 对账声明与代码实际用法并生成差异，
SHALL NOT 在无人过目的情况下改写 manifest。

#### Scenario: 对账不一致时 CI 失败
- **WHEN** 代码里出现了 manifest 中没有的动作
- **THEN** 对账检查失败，提示补声明——"新增一个动作"必须是有人过目的决定

#### Scenario: 本地可生成差异供人确认
- **WHEN** 开发者运行工具的写入模式
- **THEN** 差异被写进 manifest 并进入版本控制，评审对象是这段 diff

#### Scenario: 无后端代码的应用同样能声明
- **WHEN** 某子应用只有前端、没有可扫描的后端接口
- **THEN** 它的 manifest 照常有效——声明是权威而非代码的镜像，
  否则这类应用无法表达自己的权限

### Requirement: 服务下线不清除已授予的码
角色已持有的权限码 SHALL NOT 因对应服务停用、删除或 manifest 不再声明该资源
而被自动清除。

#### Scenario: 服务停用后码原样保留
- **WHEN** 某子服务被停用，而角色仍持有它的码
- **THEN** 这些码原样保留并单独提示——授权是已经做出的决定，
  不因服务当前是否在线而被静默改写

#### Scenario: manifest 删除资源后码原样保留
- **WHEN** 新 manifest 不再声明某个曾经存在的资源
- **THEN** 该资源从授权界面的可选项中移除，但已授予的码保留并提示
