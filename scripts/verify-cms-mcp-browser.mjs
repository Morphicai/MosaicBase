const portal = (process.env.MOSAIC_TEST_BASE_URL || 'http://127.0.0.1:18486').replace(/\/$/, '');
const admin = (process.env.MOSAIC_TEST_ADMIN_URL || 'http://127.0.0.1:18490').replace(/\/$/, '');
const authorizationUrl = process.argv[2];
const password = process.env.MOSAIC_TEST_PASSWORD;
if (!authorizationUrl) throw new Error('Pass the OAuth authorization URL as argv[2]');
if (!password) throw new Error('Set MOSAIC_TEST_PASSWORD for the disposable administrator');
const account = process.env.MOSAIC_TEST_ACCOUNT || 'admin';
let adminCookie = '';
const protocolCookies = new Map();

async function request(url, init = {}, withAdminCookie = false) {
    const headers = new Headers(init.headers);
    const cookies = [withAdminCookie && adminCookie, ...[...protocolCookies].map(([key, value]) => `${key}=${value}`)].filter(Boolean);
    if (cookies.length) headers.set('cookie', cookies.join('; '));
    const response = await fetch(url, { ...init, headers, redirect: 'manual' });
    for (const value of response.headers.getSetCookie()) {
        const [pair] = value.split(';');
        const index = pair.indexOf('=');
        protocolCookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return response;
}

async function loginAdmin() {
    const response = await request(`${admin}/api/session`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: admin },
        body: JSON.stringify({ account, password }),
    });
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(`Admin login failed: ${response.status}`);
    adminCookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    if (!adminCookie.includes('mosaic_admin_session=')) throw new Error('Admin session cookie missing');
}

function absolute(location) { return new URL(location, portal).toString(); }

async function main() {
    await loginAdmin();
    let response = await request(authorizationUrl);
    if (response.status !== 303) throw new Error(`authorize expected 303, got ${response.status}: ${await response.text()}`);
    const interaction = absolute(response.headers.get('location'));
    response = await request(interaction);
    let consentInteraction;
    if (response.status === 200) {
        consentInteraction = interaction;
    } else {
        if (response.status !== 303) throw new Error(`interaction expected Admin handoff, got ${response.status}`);
        const adminHandoff = new URL(response.headers.get('location'), admin);
        response = await request(adminHandoff, {}, true);
        if (response.status !== 303) throw new Error(`Admin handoff expected 303, got ${response.status}`);
        response = await request(absolute(response.headers.get('location')));
        if (response.status !== 303) throw new Error(`consent interaction expected 303, got ${response.status}`);
        consentInteraction = absolute(response.headers.get('location'));
    }
    response = await request(consentInteraction);
    if (response.status !== 200) throw new Error(`consent page expected 200, got ${response.status}`);
    await response.text();
    response = await request(`${consentInteraction}/consent`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=accept',
    });
    if (response.status !== 303) throw new Error(`consent submit expected 303, got ${response.status}`);
    response = await request(absolute(response.headers.get('location')));
    if (response.status !== 303) throw new Error(`client callback expected 303, got ${response.status}`);
    const target = new URL(response.headers.get('location'));
    if (!target.searchParams.get('code')) throw new Error('OAuth callback did not contain a code');
    const delivered = await request(target);
    if (!delivered.ok) throw new Error(`OAuth loopback delivery failed: ${delivered.status}`);
    console.log('Browser OAuth consent completed');
}

await main();
