export const contentServiceKey = 'zone-content';
export const contentAssets = ['zone-content-blog-assets', '/content-static/:group/*', '/content-static'];
export const contentBlog = ['zone-content-blog-plain', '/blog/*', '/blog', 'Blog'];

export function contentPage(baseUrl, [key, pathPattern, basePath, title]) {
    return {
        key, name: title || key, pathPattern, baseUrl, entryType: 'zone', enabled: true,
        trustLevel: 'first-party', scope: key, grants: [], parentKey: contentServiceKey, healthPath: '/api/health',
        gatewayTargets: { page: { serviceKey: contentServiceKey, basePath } },
        ...(title ? { menuTitle: title } : {}),
    };
}
