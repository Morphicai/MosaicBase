import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('sdk');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="sdk" {...props} />;
}
