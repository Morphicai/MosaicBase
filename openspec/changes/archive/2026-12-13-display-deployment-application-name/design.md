# Design

`displayName` 是 `mosaic.app.yaml` 中可选的单行显示文本。Core 使用现有 manifest 快照存储它，Admin 和 MCP 读取它，并以原有的 `name` 作为默认显示值。应用权限与供应商资源继续使用原有标识。

营销应用通过已有 MCP 同步精确提交，随后检查当前健康部署与 Portal 审批。验证回滚沿用原单镜像 Compose 文件。如需回退使用旧解析器，先通过新版同步上一版营销声明。
