import { Dropdown, Modal } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import PermButton from '../../shared/components/PermButton';
import { hasPerm } from '../../utils/PermissionManager';

/** Secondary Auth actions share the same permission gate and scoped confirmations. */
export default function AuthActionMenu({ label = '更多', items, loading = false, size = 'small', ariaLabel }) {
  const allowed = hasPerm('platform:auth:write');
  const select = ({ key }) => {
    const action = items.find(item => item.key === key);
    if (!allowed || loading || !action || action.disabled) return;
    if (action.confirm) Modal.confirm({ ...action.confirm, onOk: action.onClick, okButtonProps: { danger: !!action.danger } });
    else void action.onClick();
  };
  return <Dropdown trigger={['click']} disabled={!allowed || loading} menu={{
    items: items.map(({ onClick, confirm, ...item }) => item), onClick: select,
  }}>
    <span style={{ display: 'inline-flex' }}><PermButton code="platform:auth:write" what="管理认证操作" size={size} loading={loading} disabled={!allowed} aria-label={ariaLabel}>
      {label} <DownOutlined />
    </PermButton></span>
  </Dropdown>;
}
