import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('deployment');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="deployment" {...props} />;
}
