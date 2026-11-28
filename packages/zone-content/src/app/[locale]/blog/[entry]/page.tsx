import { blogMetadata, renderBlog } from '@/components/blog/BlogPage';
type Props = { params: Promise<{ locale: string; entry: string }>; searchParams: Promise<{ q?: string; page?: string }> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params, searchParams }: Props) { const { entry, locale } = await params; return blogMetadata(await searchParams, entry, locale); }
export default async function Page({ params, searchParams }: Props) { const { entry, locale } = await params; return renderBlog(await searchParams, entry, locale); }
