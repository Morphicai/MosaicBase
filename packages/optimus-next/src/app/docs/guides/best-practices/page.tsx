import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('best-practices');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="best-practices" {...props} />;
}
