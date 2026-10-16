import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('performance');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="performance" {...props} />;
}
