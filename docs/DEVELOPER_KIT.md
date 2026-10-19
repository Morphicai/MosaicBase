# 仓库外开发制品

开发kit用于在Mosaic仓库之外创建独立应用与SDK扩展包。它包含实际SDK tarball、类型、启动胶水、browser/Node MF、生成器、许可与校验清单。当前是本地交付制品，不要求公共npm已有Mosaic包；第三方依赖安装需要访问npm registry。

## 构建和安装

维护者从已安装依赖的仓库根执行，输出必须是新目录：

```sh
node scripts/build-developer-kit.mjs --out /tmp/mosaic-developer-kit
```

manifest记录实际源码commit、相关源码是否未提交、构建是否执行、包版本与SHA256/SHA512，以及构建时依赖/许可来源。该来源清单不是消费者的锁文件。正式交付应从已提交源码构建；调试用`--skip-build`不产生可供生成器使用的kit。

开发者仅需要复制kit，在任何非pnpm工作区目录创建新项目：

```sh
node /tmp/mosaic-developer-kit/create-app.mjs --key my-journal --scope journal --out /tmp/my-journal
cd /tmp/my-journal
pnpm install
pnpm test
pnpm build
pnpm typecheck
pnpm pack:sdk
```

生成器不会读取环境秘密、登记服务或覆盖已有目标；包key最多33字符、scope最多44字符，使用小写slug。应用自己的`vendor/mosaic`保存内部tarball与完整性清单，根级pnpm overrides确保所有内部依赖取自同套制品，不借用平台node_modules。项目生成自己的pnpm-lock.yaml。不要删除overrides后假定这些版本已经公开发布。

手动组装项目时参考kit的install.json：直接依赖用相对tarball路径，内部传递依赖按父包限定覆盖，peer仍是版本要求。复制kit到项目子目录时同步调整这些相对路径；不要将所有包设为全局file覆盖，以免pnpm把绝对安装路径写进peer声明。构建用Webpack相关约束也包含在该配置中。

## 自有业务和第二消费者

模板提供自有SQLite表/事务迁移、公开发布记录与用户私有CRUD，是可以替换的业务起点。应用不连接平台数据库。`sdk/`是单独package，构建后包含工厂、声明与browser/Node MF，`pnpm pack:sdk`会在`artifacts/`输出实际tarball。

用上一步实际产出的tarball创建独立Next消费者：

```sh
node /tmp/mosaic-developer-kit/create-consumer.mjs --key my-reader --scope reader --sdk /tmp/my-journal/artifacts/mosaic-base-my-journal-sdk-0.1.0.tgz --business-scope journal --out /tmp/my-reader
cd /tmp/my-reader
pnpm install
pnpm typecheck
pnpm build
```

SDK package提供类型，运行时通过Shell选定MF取得`journal.records`能力，不静态创建默认业务实例。SSR按请求创建Shell、传入当前用户Cookie并dispose；浏览器主体变化时清理旧快照和请求结果。Next消费者固定自己的TypeScript工具链，保留严格声明检查；业务SDK使用kit中的SDK构建工具链，两者不要求使用同一个编译器版本。

消费者模板采用同一参考RecordsSdk契约。更换业务模型时同步自己的SDK声明、能力名和消费页面；它不自动推断任意npm包的业务接口。

选择`platform.storage`时，宿主需要传入storageArea适配器。浏览器模板使用localStorage，由Shell按app/realm/user隔离；Auth切换主体时仍需清理旧用户范围，不能省略适配器或绕过清理。Node模板未选择该能力，不依赖浏览器存储。

## 部署和登记

生成项目包含Dockerfile、排除私有文件的.dockerignore和registration.json。先生成自己的lock，再docker build。业务容器持久化`/data`；子应用原始端口仅放私网。Next使用自定义server验证Gateway签名，不与Next standalone输出混用；镜像保留生产MF运行依赖。实际安装、最终镜像、MF业务、保留卷重建和更新停用已验证，交付边界见[验收](../openspec/changes/archive/2026-10-19-external-application-delivery/verification.md)。

Next页面在渲染前为本次请求创建CSP nonce，同时设置请求与响应策略，让Next给水合脚本添加nonce；script-src不允许任意内联脚本。MF脚本沿可信脚本的strict-dynamic加载，manifest/API连接允许当前应用公开MF映射的来源。独立chunk/API来源有变化时调整应用自己的策略，不放宽Core的API策略。不能仅因SSR HTML包含记录就认定浏览器已完成水合和MF执行。

通过受保护环境配置生成README所列变量，包括`MOSAIC_<SCOPE>_API_URL`、SERVICE_KEY、IDENTITY_SECRET_FILE、AUTH_REALM；业务应用另有DATABASE_PATH，消费者另有BUSINESS_SCOPE。每个服务只接收自己的派生密钥，不接收平台主密钥。分发边界见[三方接入](THIRD_PARTY_ONBOARDING.md)。

部署操作者可在已持有主密钥的Core容器内使用现有交付命令，例如`node /app/deploy/runtime/export-identity.mjs my-journal /tmp/my-journal-identity`。它只创建新的0600文件，不打印值；经受保护文件交付或Secret Store交给该服务后删除一次性文件。Next消费者使用自己的service key另行交付，不复用业务服务身份。挂载身份文件时确保容器运行UID可读、其他用户不可读；不得将文件加入镜像或Git，也不要用cat回传到Agent日志。

将registration.json地址占位替换为真实私网地址，登记业务Zone和独立管理入口，再登记消费者Zone。后台MF管理为每个应用配置browser/Node Shell、HTTP、Auth和领域能力，设置服务owner并只授予必要grants。业务browser资产通过`/<scope>/mf/{shell,auth,content,records}/mf-manifest.json`访问；Node资产通过私网`/_mosaic/mf/node/{shell,auth,content,records}/mf-manifest.json`访问。Shell导出`./runtime`，HTTP导出`./http`，Auth/领域SDK导出`./sdk`，站点配置导出`./site`。消费者的领域MF来自业务服务，不要求消费者自行部署一份业务实现。

业务安装端点只接受原始私网服务请求，拒绝浏览器Origin和Gateway上下文；不能通过公开Zone绕过限制。平台拉取声明后在私网执行幂等安装。该简单协议没有新增远程安装身份，原始服务端口必须保持私网。

保存地址不等于实际加载成功。缺失manifest/export应明确失败；修改映射后完整刷新浏览器、重启Node宿主，再验证真实用户CRUD与双用户隔离。页面与API通配路由、opaque管理、续期和停用规则继续使用[应用接入指南](APPLICATIONS.md)。

完整制品/生成/独立安装/编译检查：`node scripts/developer-kit-acceptance.mjs`。该检查不需要体验环境或云凭据，不代替独立容器的运行验收。

## 交付矩阵

| 内容 | 当前范围 |
| --- | --- |
| 平台包 | Shell、AuthSDK/AuthUI、ClientSDK、ServerSDK、admin-embed及brand/site-contract/permission，共9包；platform-client另行构建 |
| 自有业务SDK | 独立package、真实tarball、类型补充、注入HTTP的工厂与browser/Node MF |
| 使用方 | 仓库外业务应用与独立Next消费者，拥有自己的安装、锁、生产构建和容器 |
| 运行 | Zone/API/受控管理、SSR/CSR与请求身份隔离、缺模块/导出失败及显式恢复 |
| 更新 | 自有镜像与MF构建、手动映射替换、浏览器刷新/Node重启、保留业务卷与停用隔离 |
| 已验环境 | 本地双HTTPS、Linux arm64、Node22、SQLite/Local、默认无Redis；消费者无持久业务数据 |
| 另行范围 | 公共npm/镜像发布、用户服务器/公网Zeabur、额外运行组合及真实云授权，不由本次本地验收代替 |

制品检查可执行`node scripts/developer-kit-acceptance.mjs`。维护者需要完整隔离验收时，先运行`node scripts/build-cms-images.mjs`，再将实际输出的项目目录和平台build-state传给`node scripts/external-application-images.mjs`，最后对生成的external build-state运行`node scripts/production-install-acceptance.mjs`。脚本只使用自己的临时环境和凭据，清理本轮容器/卷，保留脱敏报告。
