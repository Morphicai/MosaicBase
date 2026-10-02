import { Alert, Form, Typography } from 'antd';
import SourceFields from '../SourceFields';

export default function SupabaseConnect(props) {
  return <>
    <Alert type="info" showIcon message="复用现有 Supabase 认证配置" description="公共 Key 是原项目已有的应用访问标识，用于读取公开认证开关和交换登录授权码。它不提供管理权限，不能使用 service_role 或 Secret Key。Google 等方式继续在 Supabase 后台维护，无需重复填写 Google 应用凭据。" style={{ marginBottom: 20 }} />
    <SourceFields {...props} />
    <Form.Item noStyle shouldUpdate={(a, b) => a.values?.redirectUri !== b.values?.redirectUri}>
      {({ getFieldValue }) => {
        const callback = getFieldValue(['values', 'redirectUri']);
        return callback ? <Alert type="info" showIcon message="Supabase 重定向白名单" description={<>
          <Typography.Paragraph>在 Supabase 的 Authentication → URL Configuration → Redirect URLs 添加以下规则。登录回调包含随机 state；只添加不带参数的地址可能无法匹配，导致回到原 Site URL。保留现有 Site URL，平台回调字段仍填写上方固定地址。</Typography.Paragraph>
          <Typography.Text copyable>{callback + '?state=*'}</Typography.Text>
        </>} style={{ marginBottom: 20 }} /> : null;
      }}
    </Form.Item>
  </>;
}
