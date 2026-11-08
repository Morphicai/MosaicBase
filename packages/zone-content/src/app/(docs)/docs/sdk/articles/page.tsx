import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('articles');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="articles" {...props} />;
}
