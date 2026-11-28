import { blogMetadata, renderBlog, type Query } from '@/components/blog/BlogPage';
type Props = { params: Promise<{ categoryId: string }>; searchParams: Promise<Query> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params, searchParams }: Props) { return blogMetadata(await searchParams, undefined, undefined, 'article', (await params).categoryId); }
export default async function Page({ params, searchParams }: Props) { return renderBlog(await searchParams, undefined, undefined, 'article', (await params).categoryId); }
