# subapp-manifest Specification

## Purpose
定义子应用通过版本化 manifest 自描述接入信息与权限目录，并由平台拉取、校验、存储、
审批和汇总，作为服务目录、动态菜单、权限授权和 embed 接入的共同事实来源。
## Requirements
### Requirement: 子应用用一份 manifest 自描述
子应用 SHALL 用单一 manifest 声明自己的接入信息：路由前缀、入口类型、
探测路径、菜单默认值，以及权限清单（资源 + 动作 + 用途）。
manifest SHALL 与实现同库同版本。

形态非法的 manifest SHALL 在声明时（而非运行期）被拒绝。

#### Scenario: 一次声明覆盖全部接入信息
- **WHEN** 平台取得子应用的 manifest
- **THEN** 从中得到它的探测路径、入口类型、路由前缀与权限清单，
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

### Requirement: 平台按约定路径拉取 manifest
子应用 SHALL 在约定的固定路径上暴露只读的 manifest 端点。
平台 SHALL 主动拉取，SHALL NOT 依赖子应用推送。

登记服务是**管理员的动作**；manifest 只描述"这个服务自称有什么能力"，
不构成接入本身。

#### Scenario: 未被登记的服务无法接入
- **WHEN** 某服务暴露了合法 manifest，但管理员未在服务目录登记它
- **THEN** 平台不拉取、不接入——注册制的含义是管理员决定谁能进来，
  自描述不等于自行接入

#### Scenario: 子应用无需平台凭据
- **WHEN** 三方团队交付一个子应用
- **THEN** 它只需暴露 manifest 端点，不需要平台地址或平台颁发的凭据——
  少发一把钥匙就是少一个泄露面

#### Scenario: 平台可随时重新拉取
- **WHEN** 管理员在服务目录点击刷新，或到达定期拉取时机
- **THEN** 平台重新取 manifest，无需子应用重启

### Requirement: 拉取状态必须可见
平台 SHALL 记录每个服务 manifest 的拉取状态：上次成功时间、当前生效的内容指纹、
最近一次失败的原因。该状态 SHALL 对管理员可见。

拉取失败 SHALL NOT 清除已生效的 manifest。

#### Scenario: 拉取失败保留上一个生效版本
- **WHEN** 子应用离线或 manifest 端点超时
- **THEN** 上一个生效的 manifest 继续有效，状态标记为拉取失败并显示原因

#### Scenario: 长期拉取失败可被发现
- **WHEN** 某服务的 manifest 连续多次拉取失败
- **THEN** 管理员在服务状态页能看到"上次成功时间"已过期——
  否则一份半年前的 manifest 会被当成现状

#### Scenario: 平台不可达时不误判为服务下线
- **WHEN** manifest 拉取失败但探测（health）正常
- **THEN** 两者状态分开展示，不因 manifest 拉不到就判定服务不可用

### Requirement: manifest 字段分为自声明与平台裁决两类
平台 SHALL 把 manifest 字段分为两类并分别处理：
自声明字段采信 manifest 中的值；平台裁决字段 SHALL 忽略 manifest 中的值。

平台裁决字段至少包括：服务标识、部署地址、启用开关、代码可信级别、
服务被授予的平台能力、菜单归组与排序。

#### Scenario: 自称可信级别被忽略
- **WHEN** manifest 里声明 `trustLevel: "first-party"`
- **THEN** 该值被忽略——可信级别是平台对代码提供方的评估，自称等于自我提权

#### Scenario: 自称服务能力被忽略
- **WHEN** manifest 里声明 `grants: ["platform:file:write"]`
- **THEN** 该值被忽略——`grants` 是平台授予服务的能力，自称就是自己发权限

#### Scenario: 路由前缀是申请而非生效
- **WHEN** manifest 声明 `pathPrefix: "/"`
- **THEN** 平台不直接采纳，而是作为申请进入裁决；前缀全域唯一，
  直接采纳等于允许劫持全站路由

#### Scenario: 被忽略的字段对管理员可见
- **WHEN** manifest 中包含平台裁决字段
- **THEN** 平台在服务详情里列出被忽略的字段与忽略原因。
  拉取模式下没有回给子应用的响应通道，**披露对象是管理员**——
  否则"我声明了却没生效"这件事没有任何人会知道

### Requirement: 协议版本必须被真正分支处理
manifest SHALL 携带协议版本号。平台 SHALL 按该版本选择解析路径，
SHALL NOT 只记录不使用。

平台 SHALL 至少保留对上一个协议版本的解析能力。

#### Scenario: 旧协议版本仍可生效
- **WHEN** 平台已升级到协议 v2，某三方子应用的 manifest 仍是 v1
- **THEN** 正常解析并生效，缺失的 v2 字段取默认值——
  三方团队无法被要求同步升级

#### Scenario: 未知协议版本不生效且状态可见
- **WHEN** manifest 的协议版本高于平台支持的最高版本
- **THEN** 该 manifest 不生效、保留上一个生效版本，
  状态标记为"协议版本不支持"并给出支持范围。
  **不能按最新版硬解析**——字段含义可能已经变了

#### Scenario: 旧版本解析能力有测试覆盖
- **WHEN** CI 运行 manifest 相关测试
- **THEN** 其中包含解析上一个协议版本的用例——
  否则版本号会退化成装饰（`admin-embed` 的 `version: 1` 就从未被基座读取）

### Requirement: 内容修订由平台按指纹计算
平台 SHALL 按 manifest 的自声明内容计算指纹，并据此判断是否发生变更。
平台 SHALL NOT 采信 manifest 自报的修订号作为"变没变"的判据。

#### Scenario: 内容未变的拉取不产生修订
- **WHEN** 平台重新拉取，内容与当前生效版本完全相同
- **THEN** 指纹一致，不产生新的修订记录

#### Scenario: 改内容不改版本号仍被识别
- **WHEN** 子应用修改了权限清单但没有递增自报的修订号
- **THEN** 平台按指纹识别出变更——验证依据不能交给被验证方

#### Scenario: 字段顺序不影响指纹
- **WHEN** 两次拉取的 manifest 内容相同但字段顺序不同
- **THEN** 指纹一致——否则每次拉取都产生假变更，修订历史立刻失去意义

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

#### Scenario: 待决期间生效的仍是旧版本
- **WHEN** 某变更在等待裁决
- **THEN** 线上生效的仍是上一个已裁决版本，而非新拉到的那份

### Requirement: 平台校验 manifest 中权限码的命名空间归属
平台 SHALL 校验 manifest 权限清单里的每个码都属于该服务自己的 namespace。
任一码越界，整份 manifest SHALL 不生效。

#### Scenario: 越界声明整份不生效
- **WHEN** `partner-service` 的 manifest 中包含 `platform:user:write`
- **THEN** 整份 manifest 不生效，状态标记越界的码。少了这道校验，
  "子应用声明自己所需权限"就等于"子应用自己发权限"

#### Scenario: 拒绝是整体的，不做部分接受
- **WHEN** manifest 的 10 个码里有 1 个越界
- **THEN** 另外 9 个也不生效——部分接受会让子应用作者以为全部生效，
  少掉的那个要等线上 403 才被发现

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
角色已持有的权限码 SHALL NOT 因对应服务停用、删除、manifest 拉取失败
或 manifest 不再声明该资源而被自动清除。

#### Scenario: 服务停用后码原样保留
- **WHEN** 某子服务被停用，而角色仍持有它的码
- **THEN** 这些码原样保留并单独提示——授权是已经做出的决定，
  不因服务当前是否在线而被静默改写

#### Scenario: manifest 删除资源后码原样保留
- **WHEN** 新 manifest 不再声明某个曾经存在的资源
- **THEN** 该资源从授权界面的可选项中移除，但已授予的码保留并提示

#### Scenario: 拉取失败不影响已授予的码
- **WHEN** manifest 连续拉取失败
- **THEN** 已授予的码继续有效——判定看的是数据库里的授权，
  不看 manifest 当前拉不拉得到
