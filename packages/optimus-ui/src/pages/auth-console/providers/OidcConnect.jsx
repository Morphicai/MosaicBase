import { Alert } from 'antd';
import SourceFields from '../SourceFields';

export default function OidcConnect(props) {
  return <>
    <Alert type="info" showIcon message="接入已有认证应用" description="使用当前应用的连接信息。登录方式由适配器能力目录返回，允许回调和上游设置继续在供应商后台维护。" style={{ marginBottom: 20 }} />
    <SourceFields {...props} />
  </>;
}
