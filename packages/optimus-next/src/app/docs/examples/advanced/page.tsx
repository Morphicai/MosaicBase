import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('advanced');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="advanced" {...props} />;
}
