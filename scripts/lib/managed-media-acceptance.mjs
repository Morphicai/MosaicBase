import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export async function verifyManagedMedia({ api, token, account, password, admin, portal, browser, withProductionNodeShell, uploadImage }) {
    const modelKey = 'managed-media-check';
    const label = value => ({ 'en-US': value, 'zh-CN': value });
    const fields = [
        ['capacity', 'number'], ['launch', 'date'], ['enabled', 'boolean'],
        ['poster', 'image'], ['clip', 'video'], ['sound', 'audio'], ['guide', 'file'],
    ].map(([key, type]) => ({ key, type, label: label(key), public: true }));
    const management = '/manage/content/site/models';
    const definition = { modelKey, kind: 'singleton', label: label('Managed media'), fields };
    for (const retiredFlag of ['referenceable', 'allowReference']) {
        await api(management, { method: 'POST', token, status: 400, body: {
            ...definition, fields: [{ ...fields[0], [retiredFlag]: true }],
        } });
    }
    const model = await api(management, { method: 'POST', token, body: definition });
    const path = management + '/' + modelKey;
    const active = await api(path + '/activate', { method: 'POST', token, body: { expectedCandidateRevision: model.candidateRevision } });
    await api(path + '/access', { method: 'PUT', token, body: { isPublic: true } });
    const record = path + '/records/_singleton';
    await api(path + '/references?fieldKey=capacity', { token, status: 404 });
    const save = (values, status) => api(record, { method: 'PUT', token, status, body: { expectedDefinitionRevision: active.definitionRevision, values } });
    await save({ shared: {}, references: { capacity: { modelKey, recordKey: '_singleton', fieldKey: 'capacity' } } }, 400);

    const media = [
        { field: 'poster', name: 'poster.png', type: 'image/png', disposition: 'inline', bytes: uploadImage },
        { field: 'clip', name: 'clip.mp4', type: 'video/mp4', disposition: 'inline',
            bytes: await readFile(new URL('../fixtures/managed-content-example.mp4', import.meta.url)) },
        { field: 'sound', name: 'sound.wav', type: 'audio/wav', disposition: 'inline', bytes: wave() },
        { field: 'guide', name: 'guide.pdf', type: 'application/pdf', disposition: 'attachment', bytes: pdf() },
    ];
    async function upload(item, accessType = 'public') {
        const data = new FormData();
        data.set('file', new Blob([item.bytes], { type: item.type }), item.name);
        for (const [key, value] of Object.entries({ business: 'managed-media', purpose: 'media', accessType, uploadId: randomUUID() })) data.set(key, value);
        return (await api('/files/upload', { method: 'POST', token, body: data }))[0];
    }
    for (const item of media) item.asset = await upload(item);
    const privateFile = await upload({ ...media[0], name: 'private.png' }, 'private');
    await save({ shared: { poster: privateFile.fileKey } }, 400);
    await save({ shared: { poster: media[1].asset.fileKey } }, 400);
    const shared = { capacity: 75, launch: '2027-02-28', enabled: false, ...Object.fromEntries(media.map(item => [item.field, item.asset.fileKey])) };
    await save({ shared });
    await api('/files/' + media[0].asset.id, { method: 'DELETE', token, status: 409 });

    const expected = { capacity: 75, launch: '2027-02-28', enabled: false, ...Object.fromEntries(
        media.map(item => [item.field, { url: item.asset.url, mimeType: item.type, name: item.name }]),
    ) };
    async function read() {
        assert.deepEqual((await api('/public/content/site/' + modelKey)).data, expected);
        const managed = await api(record + '?locale=en-US', { token });
        assert.deepEqual(managed.record.values.shared, shared);
        assert.deepEqual(managed.resolved.data, expected);
        for (const item of media) {
            const response = await fetch(new URL(item.asset.url, portal));
            assert.equal(response.status, 200);
            assert.equal(response.headers.get('content-type'), item.type);
            assert.equal(response.headers.get('content-disposition').split(';')[0], item.disposition);
            assert.deepEqual(Buffer.from(await response.arrayBuffer()), item.bytes);
        }
    }
    await read();
    await withProductionNodeShell(async (shell, model, expectedJson) => {
        const content = await shell.getSdk('content.entries');
        assert.deepEqual((await content.getSingleton({ model })).data, JSON.parse(expectedJson));
    }, modelKey, JSON.stringify(expected));

    if (browser) {
        const { chromium } = await import('playwright');
        const { expect } = await import('playwright/test');
        const client = await chromium.launch(process.env.MOSAIC_EDGE_CHANNEL ? { channel: 'msedge' } : {});
        try {
            const page = await client.newPage({ locale: 'en-US' });
            await page.context().addCookies([{ name: 'mosaic_admin_locale', url: admin, value: 'en-US' }]);
            await page.goto(admin + '/login');
            await page.locator('input[name="account"]').fill(account);
            await page.locator('input[name="password"]').fill(password);
            await page.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
            await page.waitForURL(admin + '/');
            await page.goto(admin + '/content-models/records/site/' + modelKey);
            await expect(page.getByRole('spinbutton', { name: 'capacity' })).toHaveValue('75');
            await expect(page.getByRole('link', { name: 'poster.png', exact: true })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Choose media', exact: true })).toHaveCount(4);
            await expect(page.getByRole('button', { name: /Choose a source|Change source/ })).toHaveCount(0);
            const attachment = await page.request.get(new URL(expected.guide.url, admin).href);
            assert.equal(attachment.status(), 200);
            assert.equal(attachment.headers()['content-disposition'].split(';')[0], 'attachment');
        } finally {
            await client.close();
        }
    }
    console.log('PASS retired field binding routes and flags, direct media and dates, permissions and public projections');
    return read;
}

function wave() {
    const buffer = Buffer.alloc(44 + 1600);
    buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(8000, 24);
    buffer.writeUInt32LE(16000, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36); buffer.writeUInt32LE(1600, 40);
    return buffer;
}

function pdf() {
    const objects = [
        '<</Type /Catalog /Pages 2 0 R>>', '<</Type /Pages /Kids [3 0 R] /Count 1>>',
        '<</Type /Page /Parent 2 0 R /MediaBox [0 0 72 72]>>',
    ];
    let body = '%PDF-1.4\n';
    const offsets = [];
    for (const [index, object] of objects.entries()) {
        offsets.push(body.length);
        body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xref = body.length;
    body += 'xref\n0 4\n0000000000 65535 f \n' + offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    return Buffer.from(body + `trailer\n<</Size 4 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
}

