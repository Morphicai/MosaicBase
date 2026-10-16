import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('server');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="server" {...props} />;
}
