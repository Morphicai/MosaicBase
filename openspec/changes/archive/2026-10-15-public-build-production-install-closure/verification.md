# Verification

2026-10-15，production Docker空卷安装与保留卷重建。受控Git快照基准113bae0及验收JSON中逐文件SHA256补丁，不复制本机node_modules、环境文件、现有数据库、日志或Next缓存；不纳入并行未提交品牌资产。

- 最终15项真实容器/浏览器检查通过：`mosaic-container-qkQCSc/install-d7NGbl/verification.json`。三镜像`mosaic-acceptance-161fb0e2-{core,portal,admin}:local`，Linux arm64、Node22.22.1-alpine、SQLite/local/Redis7.4.2。不是旧测试镜像或预置安装状态。
- frozen-lockfile构建/生产安装通过；镜像均非root，真实必需模块可加载，无合成环境/数据/日志哨兵与孤立Jest工具。Next使用官方standalone，Core只复制实际生产/已安装peer依赖；实际发布/媒体/认证请求进一步证明依赖可用。
- Compose缺必要秘密时仅报告key、拒绝创建；新建project和空命名卷后Core真实迁移、database connected且未安装。Setup自设管理员/站点，姓名和邮箱可空，重复写409。production/TEST_MODE=false/BYPASS_CAPTCHA=false；错误验证码拒绝，读取页面真实随机图片输入后实际登录，HttpOnly会话正常。
- Core/Portal/Admin使用正确容器地址及内部认证完成真实服务探测；默认local健康可见为true。单测实测目录消失后健康false、恢复目录后true，不换存储实例。
- 真实上传公私PNG及256×256 JPEG缩略图；公开原图SHA256一致，私有原图/缩略图匿名403，管理员内容通道可读。创建分类/文章并发布，Portal原始HTML、真实媒体与管理词条可见。
- 当前后台镜像按运行时随机访客地址打开授权预览，先保存草稿并从实际BFF回读；预览正文包含当前草稿，window.opener为空，匿名仍读取原发布正文。不是镜像构建期localhost常量。
- 真实后台创建原生认证来源并发布default-client，实际AuthSDK注册/登录成功。生产Secure Cookie使用模板的localhost本机入口；未为HTTP IP测试而关闭Secure标记。
- 保留卷和同一秘密force-recreate四个容器，ID实际改变，管理员/站点/词条/认证来源与客户端身份仍可读；发布v1不被草稿替换，原图字节SHA256一致，私有保护仍生效。最终只清理此验收project与卷，没有写体验库。
- BFF30项、Portal21套件219项、Core存储3套件19项及运行打包器真实依赖/循环/peer/原生相邻路径测试通过；Core/后台/Portal生产构建、后台类型、中英组件检查通过。当前规范与文档随归档检查。

## 排查与处置去向

| 现象 | 原因与处置 |
| --- | --- |
| 干净构建缺sqlite-primary-key-fixup源码 | 过宽sqlite临时文件glob误排.ts，改精确-wal/-shm/-journal并在构建加入合成私有状态哨兵 |
| pnpm9 deploy离线重新解析失败 | 其源码强制关闭冻结锁文件；改frozen生产安装，Core按实际安装图打包，前端采用官方standalone |
| 生产镜像缺site-contract/express | 工作区间接/hoist掩盖应用直接依赖，补准确声明；Core生产编译移除集成测试/测试帮助文件，编译JS裸包依赖检查无遗漏 |
| Next运行时尝试安装TypeScript | next start读取TS配置触发依赖安装；standalone产物内置已编译配置，无运行时安装 |
| local默认适配器健康一直false | 健康switch只识别minio/aliyun；补实际目录读写检查与失效/恢复测试 |
| sharp能找到node二进制但缩略图失败 | 原生RPATH依赖pnpm相邻目录；打包保留原依赖链接位置，新增原生相邻路径回归，容器实际生成/读取缩略图 |
| 预览接口200但断言正文超时 | Playwright fill富文本后把原DOM内容留下；改真实选择/删除/键盘输入，保留精确正文与发布隔离断言，不改产品渲染 |
| production HTTP IP下SDK登录后无身份 | Playwright安全Cookie仅为localhost提供本机例外；按公开模板使用localhost，保留Secure Cookie及正式HTTPS要求 |

上述复盘结论落在共享构建/依赖与运行修复、真实回归和当前部署指南；没有向外发送issue或反馈。未把工具输入/测试调用错误扩展成平台兼容代码。

限制：公网域名/HTTPS、其它CPU/数据库、真实云供应商/投递及整版同提交候选另验；本轮无完整跨实例备份恢复。源代码许可元数据随后由独立T10变更更新，T12需重新构建最终同版分发资产。
