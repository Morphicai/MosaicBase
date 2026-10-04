import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Spin, Tabs, Typography } from 'antd';
import { authConsoleApi } from '../../apis/auth';
import SourceManager from './SourceManager';
import ProjectLogin from './ProjectLogin';
import AdvancedSettings from './AdvancedSettings';
import './auth-console.css';

const { Title, Paragraph } = Typography;
const empty = { identityDomains: [], realms: [], connections: [], bindings: [] };
export default function AuthConsole() {
  const [summary, setSummary] = useState(empty);
  const [integrations, setIntegrations] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [archived, setArchived] = useState([]);
  const [tests, setTests] = useState([]);
  const [readiness, setReadiness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(null);
  const load = useCallback(async () => {
    try {
      const results = await Promise.all([authConsoleApi.summary(), authConsoleApi.onboardingIntegrations(), authConsoleApi.onboardingCatalog(), authConsoleApi.archivedConnections(), authConsoleApi.testConnections(), authConsoleApi.readiness()]);
      for (const result of results) if (!result?.success) throw new Error(result?.msg || '读取认证配置失败');
      setSummary({ ...empty, ...results[0].data }); setIntegrations(results[1].data || []); setCatalog(results[2].data || []);
      setArchived(results[3].data || []); setTests(results[4].data || []); setReadiness(results[5].data); setFailure(null);
    } catch (error) { setFailure(error.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return <div className="auth-console">
    <header className="auth-console-header"><Title level={2} style={{ marginBottom: 8 }}>身份认证</Title>
      <Paragraph type="secondary">接入认证来源，检查配置，再发布到项目。每个来源的连接配置只需维护一次。</Paragraph>
      <div className="auth-console-process"><span>01 接入来源</span><span aria-hidden="true">→</span><span>02 检查配置</span><span aria-hidden="true">→</span><span>03 项目发布</span></div>
    </header>
    {failure && <Alert type="error" showIcon message="读取配置失败" description={failure} action={<Button onClick={load}>重试</Button>} style={{ marginBottom: 24 }} />}
    <Spin spinning={loading}>
      <Tabs items={[
        { key: 'sources', label: '认证来源', children: <SourceManager integrations={integrations} summary={summary} catalog={catalog} onSaved={load} /> },
        { key: 'projects', label: '项目登录', children: <ProjectLogin summary={summary} integrations={integrations} onSaved={load} /> },
        { key: 'advanced', label: '高级设置', children: <AdvancedSettings catalog={catalog} summary={summary} archived={archived} tests={tests} readiness={readiness} onSaved={load} /> },
      ]} />
    </Spin>
  </div>;
}
