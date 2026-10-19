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
