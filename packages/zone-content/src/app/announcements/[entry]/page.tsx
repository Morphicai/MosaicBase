import { blogMetadata, renderBlog, type Query } from '@/components/blog/BlogPage';
type Props = { params: Promise<{ entry: string }>; searchParams: Promise<Query> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params, searchParams }: Props) { return blogMetadata(await searchParams, (await params).entry, undefined, 'announcements'); }
export default async function Page({ params, searchParams }: Props) { return renderBlog(await searchParams, (await params).entry, undefined, 'announcements'); }
