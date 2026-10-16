# Design

## Context

品牌约定已确定@mosaic-base命名方向；当前32个顶层自有清单及嵌套admin-app中仍有旧scope与无scope包名。项目未公开发布，不保留旧scope兼容包。当前数据与身份安全约束继续适用。

## Goals / Non-Goals

统一真实包名、依赖解析与执行入口，保留业务逻辑及第三方版本。此次不改源码目录、Git仓库路径、bin、SDK类/工厂名、服务登记key、环境变量、Cookie/storage key或签名salt/audience。

## Decisions

1. 共享包及业务包的@optimus scope映射为@mosaic-base，保留短名；nest-service映射为@mosaic-base/core，optimus-next为@mosaic-base/portal，optimus-ui为@mosaic-base/legacy-admin。现有@mosaic-base/admin和notes-example保持不变。根清单为mosaic-base；仅type=module的e2e元数据文件不强行变成一个发布包。
2. 源码目录仍使用现有实际路径。pnpm过滤器使用新包名，Docker COPY/WORKDIR、端口登记key和配置文件路径保持对应实际目录，不能对optimus-next/optimus-ui做无差别全局替换。
3. 同步pnpm与嵌套npm锁文件的自有包身份，不升级第三方依赖。安装前核对.pnpmfile中的旧分支，避免重命名使原本不匹配的Nest依赖改写规则意外生效。
4. 当前源码、调用示例、工具、CI、正式规范和当前指南使用真实新包名。历史/冻结验收、品牌探索与既有风险报告保留版本语义；不把历史记录改写成新名字的验收证据。
5. 增加自有包/本地依赖/锁文件检查与回归，用真实Node解析、SDK构建与受影响消费者验证namespace已接通，不通过保留旧node_modules链接伪造成功。

## Risks / Trade-offs

- 旧构建产物或软链掩盖漏改 → 重装当前锁定依赖，重建相关包并检查新scope解析；旧scope解析不视为迁移验收。
- 根/CI/Docker过滤器仍指旧名导致空构建 → 盘点并更新所有选择器，保留目录型路径。
- Cookie、issuer、audience、salt等名称影响现有身份 → 本轮只分析；下一阶段须按身份链和现有数据定义迁移或明确重建范围，不用文本替换改变密码学语义。
- npm scope发布权限未验 → 只声明仓库与制品内改名，不发布npm或宣称组织名可用。

## Migration Plan

先生成真实manifest映射，逐类修改并核对依赖版本；通过锁定安装重连workspace、构建与回归；同步命名指南和剩余迁移清单，验收后归档。回退使用Git提交恢复源码/锁文件并重新安装，不改本地数据库或秘密值。

构建检查发现原Mock适配器仍返回已删除的credential-request/challenge.credential描述，原始源码在本轮仅替换scope后同样无法编译。将示例对齐现有公开form契约，并验证begin表单可提交complete所需subject；不新增旧字段兼容分支。

共享包回归还发现RemoteCache构造ServerSDK未传serviceKey，并把调用方key传给现在表示audience的getServiceToken参数，导致签发失败被缓存降级路径吞掉。对齐当前SDK：构造时传调用方serviceKey，签发目标使用现有平台audience，并以实际请求载荷和缓存往返验证；不改变签名域或权限规则。
