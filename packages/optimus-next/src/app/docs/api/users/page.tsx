import { DocumentationPage, docMetadata, type DocPageProps } from '@/components/docs/DocumentationPage';

export const generateMetadata = docMetadata('users');
export default function Page(props: DocPageProps) {
  return <DocumentationPage id="users" {...props} />;
}
