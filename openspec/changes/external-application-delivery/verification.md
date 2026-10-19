# T17实施与实际验证范围

## 制品闭包盘点

基准`5f62100`，仅检查源码/已安装依赖/显式构建目录，没有读取体验库或私有环境文件。首批根包为Shell、AuthSDK/AuthUI、ClientSDK、ServerSDK、admin-embed，内部闭包另含brand/site-contract/permission，共9包；不把Core Entity、工作区node_modules或业务数据库交给消费者。

Shell提供types/bootstrap/node/react入口与分端MF构建脚本；领域SDK提供声明及browser/Node MF，业务运行仍经所选Shell获取。AuthSDK的d.ts引用Shell但仅在devDependencies声明，已增加真实peer；site-contract缺显式发布files，已收敛为dist。当前Notes构建借用了Shell工作区的Webpack开发依赖，外部模板需显式声明锁定的Webpack构建工具。

第一轮真实pnpm pack已在隔离新目录生成9个SDK tarball，列出179个当前已安装的第三方依赖/工具链，但尚未据此宣称完成独立安装或完整kit。Node22.22.1/pnpm9.15.4、Next16.3.8/React19.2.3、Webpack5.102.1、TypeScript5.8.3。打包只复制显式发布输入，排除测试、数据、env、source map及缓存，并核对包内main/types/内部导入与SHA256/SHA512。生成器/模板、独立安装及真实容器验收仍待完成。

打包盘点曾暴露pnpm物理存储的依赖查找问题：不能只查包内node_modules；Node内置同名依赖events仍可能是真实npm包。现在按Node普通package lookup路径查找，并保留完整许可证目录/README兜底，不将同名内置解析当作包不存在。


## 仓库外实际安装与声明/启动入口

`scripts/developer-kit-acceptance.mjs`已完成先build再pack9包，复制整个制品到仓库外新目录，真实pnpm安装且生成自己的pnpm-lock。逐包realpath均在该外部项目，锁不含workspace协议或仓库路径；内部依赖通过根级本地tarball覆盖解析，公共依赖由registry安装。实际TypeScript使用NodeNext/strict且skipLibCheck=false，包含Shell browser/Node启动入口、Auth/Client SDK、React/AuthUI、管理嵌入及ServerSDK声明；原生Node实际导入启动胶水与ServerSDK。四组通过，摘要见[安装证据](evidence/kit-install-verification.json)。

当前kit同时记录打包阶段实际依赖/工具链与原始许可证/通知文件、完整性、构建是否执行和选定源码是否有工作区修改；安装方生成自己的锁，不把构建端179个条目冒充消费者实际锁定结果。分发生成器/独立业务SDK/最终Next镜像与真实MF/业务闭环仍是后续任务，当前安装和类型检查不代替它们。

## 分发生成器和第二个Next项目

分发kit现在包含自包含生成器、业务模板与独立Next消费者模板，workspace Skill保留调用壳。外部模式拒绝已有目标、非法或过长key/scope、pnpm workspace祖先、未实际构建的kit及被篡改的tarball；失败不交付半个项目。7项保护与依赖声明测试通过。

完整runner在仓库外实际安装、执行应用自有SQLite模型测试、构建browser/Node SDK MF、严格类型检查并pnpm pack业务SDK；第二个独立Next项目安装该tarball后完成生产构建，无平台秘密或配置参与构建。合计8组通过。第二消费者显式声明Webpack开发依赖，并单独固定TypeScript6.0.3，以满足Next16.3.8声明引用的标准URLPattern DOM类型；SDK构建仍用5.8.3，没有用skipLibCheck或虚假全局类型绕过。

本节仅证明生成/真实安装/编译产物，不证明最终镜像、远程SDK执行、用户隔离或运行失败恢复。2.2、2.3和真实部署任务保持未勾。

## 首轮容器暴露的实际缺口

从冻结`6cea71d`重新生成并实际构建三个外部镜像。复用与B归档中不可变ID一致的`3493797`平台镜像，使用全新Compose项目与卷；首次安装、真实登录、内容/媒体、容器运行闭包与私网边界通过。完整C流程因服务声明的Internal Gateway请求403而停止，临时容器/卷已清理，未把首轮记为部署成功。

源码核对发现：manifest拉取改走Internal Plane后未携带平台内部身份；probe直接请求无scope后端时会携带平台内部凭据；Gateway也未移除入口内部凭据。新增真实HTTP和调用行为回归先复现3处失败。修复后Gateway只保留签名的服务限定上下文，manifest/probe仅向Gateway携带内部身份，并拒绝重定向。服务治理/Gateway相关19套件231项通过，生产镜像必须重建后重新验证。

另将内部包安装改为直接相对tarball与按父依赖边覆盖，避免全局overrides改写peer声明成安装机器绝对路径；锁定已安装Webpack的schema-utils构建依赖，并用与平台相同的frozen/offline生产依赖安装代替prune重新解析。Next模板补齐私网manifest/metrics入口。以上后续修订仍待重新冻结制品/镜像与真实业务验收，不沿用旧镜像作为修复证明。

`ce80bb5`开发kit重新生成后8组检查再次通过，相关源码无未提交修改，证据已更新。该版正式平台/外部镜像全部重建成功，但生产复验发现收紧直接探测凭据时遗漏Core自探测的鉴权要求；在平台状态检查停止，没有将其计作C业务完成。补充key和地址都必须匹配受保护部署配置的Core例外，且测试证明冒用key但地址不同不会取得内部凭据。新增断言先复现失败，再由19套件231项通过；仍需新镜像实际复验。

对同一探测边界的后续检查还发现Portal目录把内容根路径作为健康路径；该路径按语言307跳转，与基础设施拉取拒绝重定向的规则不符。已改用既有`/api/health`，新增真实HTTP用例覆盖根路径重定向而健康端点可用的行为，相关19套件共232项通过。中止了仅本轮尚未完成的旧候选构建，避免将缺少该修订的镜像误作最终候选。

## 外部实际业务的阶段结果

正式平台镜像`9254b18`及独立外部镜像已通过平台自探测、声明拉取与自有安装、真实受控管理创建/失败重试/发布/删除、真实只读账号读与写拒绝、browser自有领域MF的私有CRUD和双用户读写/删除隔离。第二Next容器的Node MF SSR也能读到持久化的实际记录，运行时锁未改写，Shell与宿主React为同一实例。

验收仍未完成：第二Next页面浏览器没有请求领域MF。抓取到React412（Connection closed）和仅有SSR/Loading的真实截图，继续等待没有解决问题；当前应用没有覆盖Core的API CSP，Next水合内联脚本不被允许。已按锁定Next随包CSP指南为应用生成逐请求nonce，并在handle前设置请求/响应策略；生产验收增加nonce/strict-dynamic及真实CSR行为检查。这一模板修订尚待新kit/镜像验证，不把此前SSR、截图或通过的单项当作完整C验收。

边界复核还发现参考安装端点只拒绝Origin，但先于Gateway验签处理，带Gateway上下文且无Origin仍返回200。新增真实子进程/HTTP测试先复现，再将模板来源Notes统一改为拒绝Origin或Gateway上下文/签名，仅原始私网安装可重复成功。自有SQLite模型与边界6项通过，后续最终kit和容器需携带该修订；生产runner增加通过已登记公开Zone的安装拒绝，并在启动时固定脚本哈希，避免验收过程中编辑导致结束时哈希与实际执行不符。

nonce修订的实际镜像已证明水合成功：React412不再出现，Next页面自己的chunk、Auth及Shell MF和认证会话请求都成功。接下来的错误发生在Auth从匿名主体切换到真实主体时：消费端选择了platform.storage但未提供storageArea，旧Shell按forgetUser清理时抛错，领域MF尚未启动。已对齐真实Notes调用方，在选择该能力时传入localStorage；不绕开主体清理、不静态回退领域SDK。完整CSR和后续生命周期继续验收。
