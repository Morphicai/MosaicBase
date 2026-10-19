# 管理员会话撤销与临时口令恢复设计

## Context

UserService已使用credentialVersion撤销改密/重置/停用后的旧身份；BFF退出只清Cookie，JWT没有独立登录会话标识。现有数据库/Redis可选AtomicAuthState有TTL和原子操作，适合持有管理会话，不需要新增强制Redis或独立Auth服务。

## Goals / Non-Goals

当前退出能真实撤销本次身份，全部退出能撤销其他设备；恢复口令限时且仅能改密。C端Realm/Session不变，不新增短信、邮件、MFA或Auth Core拆分。

## Decisions

### 1. 独立sid与服务端状态

每次正常管理员登录创建随机UUID sid，管理JWT携带`sid/id/credentialVersion/purpose`，其中purpose区分normal与password-change。Token仍只通过HttpOnly Cookie交给Admin，旧无sid格式不做兼容；上线前部署需重新登录。两次同秒登录也必须有不同sid。

`AdminSessionService`复用AtomicAuthState的独立namespace保存`sid -> {userId,credentialVersion,purpose,createdAt,expiresAt}`，绝对过期不因刷新无限延长。会话最长期限由当前refresh lifetime推导，access exp不超过该期限；刷新仅延长到剩余允许时间，保持同sid，服务端状态缺失/过期/用户状态不符即拒绝。状态默认持久DB，Redis可选，普通memory缓存不能承载撤销事实。

授权链集中经UserService.verifyToken/会话验证入口，旧JwtAuthGuard、UnifiedAuthGuard、自省、WS都必须覆盖。子应用短期embed凭据携带parentSid并校验父会话/credentialVersion与现有audience/限定权限；不能用子应用委托令牌当主会话退出/改密。

### 2. 退出语义

- 当前会话：核心自助logout接口验证正常或受限会话，删除同sid状态，操作幂等；之前刷新出的同sid token一并失效，另一设备sid保持。
- 全部退出：在自助权限下原子推进自身credentialVersion并清当前Cookie，所有旧管理/委托身份因版本不符失效；不要求扫描全库枚举sid。
- Admin BFF发出Origin受保护的退出请求。远端确认后才显示“已撤销”；Core不可达时可清本地Cookie，但明确服务器撤销未确认，不冒称全部设备已退出。过期/已撤销身份仍允许幂等本地退出。
- 客户端标签页通过既有刷新/导航进入登录，不借通知通道传递JWT或秘密。服务端认证状态不可用503，不降级成只验JWT签名。

### 3. 临时口令只建立受限会话

UserEntity增加`mustChangePassword boolean`及`temporaryPasswordExpiresAt`期限字段，默认正常账号false/null；通过现有迁移升级，不改写已有口令。新重置/受控恢复生成随机口令并设置默认60分钟期限，同时credentialVersion++撤销旧身份；结果仅本次授权操作显示一次，不写日志。开发者重置CLI使用相同字段与约束。

临时口令认证成功只签发最长15分钟的password-change会话，不能访问工作区、服务注册、媒体、管理自省授权或WS。允许的独立入口仅为恢复会话状态、提交新密码和退出，使用明确专用认证而非通过普通AllowNoPerm绕过全局守卫。Admin SSR/BFF将其引导到双语改密页。

临时口令在首次成功改密时消费；改密前可重新进入受限流程，不承诺只允许一次认证。这避免响应丢失即永久锁死。新密码不能与临时口令相同；同一短DB事务条件校验当前credentialVersion/期限/标记，更新密码、清恢复状态并再次推进版本。两条受限会话同时改密仅一条成功。随后建立正常会话；若建立失败，不回滚或伪报密码未改，明确要求使用新密码重新登录。

### 4. 控制面与调用方

保留Admin现有Cookie形状，JSON返回安全的session state/期限，不回传JWT。currentUser普通投影不把credentialVersion/密码标记变成任意可修改字段。重置返回`{temporaryPassword, expiresAt, requiresPasswordChange:true}`，仅有用户管理写权限的操作者和允许目标可获取；自重置与普通账号管理超管的保护保持。

新增自助当前/全部退出、恢复状态和完成改密端点，与原始服务令牌/客户端Auth接口分离；BFF路由精确白名单，写Origin校验，密码/Token/派生身份不进入通用操作日志或开发采集。限时逻辑以服务端时钟为准，重启后仍有效。

## Risks / Trade-offs

- 新sid要求每次管理授权读取认证状态，当前单Core/SQLite可接受但需测量；不能为省查询缓存“仍有效”并破坏即时撤销。
- 删除sid与并发刷新需由同一状态准入策略协调，刷新不能重新创建已被删sid；使用比较/存在状态刷新，不做无条件set复活。
- 原子改密发生在DB，签发/状态建立随后进行；失败出口明确，禁止以跨Redis/DB假事务宣称一切原子。
- 所有实际校验调用方必须盘点；只让菜单退出失效而WS/自省/embed继续有效不算闭环。C端原有Realm会话需要回归证明不受影响。
