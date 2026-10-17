import express, { Express } from 'express';

/** Outside the /api proxy and public Gateway planes. Deploy only on the private Core network. */
export function mountNodeFederation(app: Express, directory: string) {
    app.use('/_mosaic/mf/node', (req, res, next) => {
        if (!['GET', 'HEAD'].includes(req.method) || !/^\/[a-z][a-z0-9-]*\/[A-Za-z0-9_.-]+\.(?:js|json)$/.test(req.path)) {
            res.status(404).end(); return;
        }
        next();
    }, express.static(directory, { dotfiles: 'deny', index: false, redirect: false, fallthrough: false, setHeaders: res => res.setHeader('Cache-Control', 'no-store') }));
}
