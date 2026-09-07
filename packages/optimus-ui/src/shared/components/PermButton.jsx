/**
 * 按权限码置灰的按钮 —— 按钮级权限的统一件。
 *
 * ## 为什么不是「没权限就不渲染」
 *
 * 一行里按钮全没了，看起来像数据坏了。置灰 + 说明「缺哪个权限」，用户能自己
 * 去找人开通；隐藏只会得到一句"你那边怎么有这个按钮我这没有"。
 *
 * ## 它真正解决的是 Popconfirm 那个坑
 *
 * **antd 的 `disabled` 按钮不触发 Popconfirm 的 onConfirm，但 Popconfirm 仍会
 * 接管 hover——于是 Tooltip 弹不出来，用户看到一颗灰按钮、点不动、也没有任何
 * 解释。** 每一颗「删除」都会踩到，角色页当初就是手写了一段
 * `canWrite ? <Popconfirm>…</Popconfirm> : <Tooltip>…</Tooltip>` 的分支绕开的。
 * 这个组件把那段分支收进来：给了 `confirm` 且无权限时，直接不套 Popconfirm。
 *
 * ## 这不是安全边界
 *
 * 门一直在后端 `@Perm`。`routes.js` 和这里的码都编译进 bundle，本来就是公开的。
 * 铺按钮级只是省用户白点一次——**所以任何"后端还没设门、靠前端藏"的用法都是错的**。
 *
 * ## 码必须是目录里真实存在的动作
 *
 * `scripts/check-perm-codes.mjs` 会扫本文件之外所有 `hasPerm("…")` 字面量，
 * 校验形态 + **该动作在权限目录里真的存在**。这条不是洁癖：库里 42 个授权码
 * 目前全是资源级通配，`platform:activity:*` 能匹配上 `platform:activity:write`,
 * 所以挂在不存在的码上的按钮**今天是亮的**，等缺口 ① 把通配展开成具体码之后
 * 才永久置灰——那时症状离原因隔着一次迁移。
 *
 * @example
 * <PermButton code="platform:content:write" what="增删改文章" onClick={onEdit}>编辑</PermButton>
 *
 * <PermButton
 *   code="platform:content:write" what="增删改文章" danger
 *   confirm={{ title: '确定删除？', onConfirm: () => del(id) }}
 * >删除</PermButton>
 */
import React from 'react';
import { Button, Tooltip, Popconfirm } from 'antd';
import { hasPerm } from '../../utils/PermissionManager';

/**
 * @param {string} code    需要的权限码，必须是具体三段码（不要写通配）
 * @param {string} what    这个权限允许做什么，用于文案：「你没有「{what}」的权限」。
 *                         写业务语言，不要把码抄进来——用户看不懂 `platform:content:write`
 * @param {object} [confirm] 传了就套 Popconfirm（`{title, onConfirm, okText…}`）。
 *                         无权限时自动不套，见上
 * @param {boolean} [disabled] 业务自己的禁用条件，与权限判定取或
 */
export default function PermButton({ code, what, confirm, disabled, children, ...rest }) {
  const allowed = hasPerm(code);
  const tip = allowed ? '' : `你没有「${what}」的权限`;

  // 业务禁用与权限禁用都要生效。分开算是为了让 tooltip 只在"因为权限"时出现——
  // 业务原因导致的禁用有它自己的说明，套上权限文案会误导
  const btn = (
    <Button {...rest} disabled={!allowed || disabled}>
      {children}
    </Button>
  );

  if (!allowed) return <Tooltip title={tip}>{btn}</Tooltip>;
  if (confirm) return <Popconfirm {...confirm}>{btn}</Popconfirm>;
  return btn;
}
