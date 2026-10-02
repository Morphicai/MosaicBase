import { Alert } from 'antd';
import SourceFields from '../SourceFields';

export default function OidcConnect(props) {
  return <>
    <Alert type="info" showIcon message="接入已有认证应用" description="使用当前应用的连接信息。协议检查不包含全部内部登录方式；允许回调和实际登录通过试登录确认，其它设置在供应商后台维护。" style={{ marginBottom: 20 }} />
    <SourceFields {...props} />
  </>;
}
