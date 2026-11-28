import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('auth');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="auth" {...props} />;
}
