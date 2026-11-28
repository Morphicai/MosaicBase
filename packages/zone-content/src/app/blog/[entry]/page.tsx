import { blogMetadata, renderBlog } from '@/components/blog/BlogPage';
type Props = { params: Promise<{ entry: string }>; searchParams: Promise<{ q?: string; page?: string }> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params, searchParams }: Props) { return blogMetadata(await searchParams, (await params).entry); }
export default async function Page({ params, searchParams }: Props) { return renderBlog(await searchParams, (await params).entry); }
