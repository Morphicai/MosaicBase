import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('installation');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="installation" {...props} />;
}
