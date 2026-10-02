import React, { Suspense } from 'react';
import { Alert, Spin } from 'antd';
import SourceFields from '../SourceFields';
import { providerPanels } from './panel-registry';

export class ConnectionBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Alert type="error" message="供应商接入界面加载失败" description="请刷新重试；其它来源仍可使用。" /> : this.props.children; }
}
export default function ProviderConnectionFields(props) {
  const { manifest } = props;
  const Component = providerPanels.get(manifest?.providerKind, manifest?.admin?.panelKey);
  if (!manifest?.admin) return <SourceFields {...props} />;
  if (!Component) return <Alert type="warning" message="当前部署缺少供应商接入组件" description="请安装对应插件后继续；检查结果和已有登录路径仍可查看。" />;
  return <ConnectionBoundary><Suspense fallback={<Spin />}><Component {...props} /></Suspense></ConnectionBoundary>;
}
