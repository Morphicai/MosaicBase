import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('overview');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="overview" {...props} />;
}
