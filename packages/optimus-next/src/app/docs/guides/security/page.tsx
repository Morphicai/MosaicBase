import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('security');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="security" {...props} />;
}
