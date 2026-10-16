import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('i18n');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="i18n" {...props} />;
}
