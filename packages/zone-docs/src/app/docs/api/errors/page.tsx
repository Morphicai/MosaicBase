import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('errors');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="errors" {...props} />;
}
