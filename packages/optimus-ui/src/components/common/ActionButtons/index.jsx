import React from 'react';
import { Button, Space } from 'antd';
import { EditOutlined, DeleteOutlined, EyeOutlined } from '@ant-design/icons';
import PermButton from '../../../shared/components/PermButton';

/**
 * 通用操作按钮组件
 * @param {Object} record - 当前行数据
 * @param {Function} onEdit - 编辑回调
 * @param {Function} onDelete - 删除回调
 * @param {Function} onView - 查看回调
 * @param {Boolean} showEdit - 是否显示编辑按钮
 * @param {Boolean} showDelete - 是否显示删除按钮
 * @param {Boolean} showView - 是否显示查看按钮
 * @param {Array} extraButtons - 额外的按钮配置
 * @param {string} writeCode - 编辑/删除需要的权限码。**共享组件不能写死码**，
 *   由调用方给自己那一份。`check-perm-codes.mjs` 会校验每处 `<ActionButtons>`
 *   都就地给了字符串字面量——漏给就等于那两颗按钮悄悄没门
 * @param {string} writeWhat - 权限文案里的业务说明，如「增删改用户」
 *
 * 「查看」不设门：能进这个页面就说明已经有 read 码了，再拦一次没有意义。
 */
const ActionButtons = ({
  record,
  onEdit,
  onDelete,
  onView,
  showEdit = true,
  showDelete = true,
  showView = false,
  extraButtons = [],
  writeCode,
  writeWhat,
}) => {
  return (
    <Space size="small">
      {showView && (
        <Button
          type="link"
          size="small"
          icon={<EyeOutlined />}
          onClick={() => onView?.(record)}
        >
          查看
        </Button>
      )}
      {showEdit && (
        <PermButton
          code={writeCode}
          what={writeWhat}
          type="link"
          size="small"
          icon={<EditOutlined />}
          onClick={() => onEdit?.(record)}
        >
          编辑
        </PermButton>
      )}
      {showDelete && (
        <PermButton
          code={writeCode}
          what={writeWhat}
          type="link"
          size="small"
          danger
          icon={<DeleteOutlined />}
          confirm={{
            title: '确定要删除这条记录吗？',
            onConfirm: () => onDelete?.(record),
            okText: '确定',
            cancelText: '取消',
          }}
        >
          删除
        </PermButton>
      )}
      {extraButtons.map((button, index) => (
        <Button
          key={index}
          type="link"
          size="small"
          icon={button.icon}
          onClick={() => button.onClick?.(record)}
          {...button.props}
        >
          {button.text}
        </Button>
      ))}
    </Space>
  );
};

export default ActionButtons;