import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('getting-started');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="getting-started" {...props} />;
}
