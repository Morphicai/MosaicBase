import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('media');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="media" {...props} />;
}
