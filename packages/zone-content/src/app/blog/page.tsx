import { blogMetadata, renderBlog } from '@/components/blog/BlogPage';
type Props = { searchParams: Promise<{ q?: string; page?: string }> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ searchParams }: Props) { return blogMetadata(await searchParams); }
export default async function Page({ searchParams }: Props) { return renderBlog(await searchParams); }
