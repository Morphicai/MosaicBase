import { blogMetadata, renderBlog } from '@/components/blog/BlogPage';
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ q?: string; page?: string }> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params, searchParams }: Props) { return blogMetadata(await searchParams, undefined, (await params).locale); }
export default async function Page({ params, searchParams }: Props) { return renderBlog(await searchParams, undefined, (await params).locale); }
