import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('integrations');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="integrations" {...props} />;
}
