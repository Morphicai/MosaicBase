import { blogMetadata, renderBlog, type Query } from '@/components/blog/BlogPage';
type Props = { searchParams: Promise<Query> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ searchParams }: Props) { return blogMetadata(await searchParams, undefined, undefined, 'announcements'); }
export default async function Page({ searchParams }: Props) { return renderBlog(await searchParams, undefined, undefined, 'announcements'); }
