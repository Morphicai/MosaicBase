import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('concepts');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="concepts" {...props} />;
}
