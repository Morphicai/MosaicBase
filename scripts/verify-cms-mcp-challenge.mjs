import { createRequire } from 'node:module';
const require = createRequire(new URL('../packages/core/package.json', import.meta.url));
const { solveChallenge } = require('altcha-lib');
const { deriveKey } = require('altcha-lib/algorithms/pbkdf2');

const admin = (process.env.MOSAIC_TEST_ADMIN_URL || 'http://127.0.0.1:18490').replace(/\/$/, '');
const account = process.env.MOSAIC_TEST_ACCOUNT || 'admin';
const password = process.env.MOSAIC_TEST_PASSWORD;
if (!password) throw new Error('Set MOSAIC_TEST_PASSWORD for the disposable administrator');

async function login(value, altcha) {
    const response = await fetch(`${admin}/api/session`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: admin },
        body: JSON.stringify({ account, password: value, ...(altcha ? { altcha } : {}) }),
    });
    return { status: response.status, body: await response.json() };
}

for (let attempt = 0; attempt < 3; attempt++) await login('definitely-wrong-test-password');
const blocked = await login(password);
if (blocked.body.error !== 'challengeRequired' && blocked.body.protection?.challengeRequired !== true) {
    throw new Error(`Expected login challenge: ${JSON.stringify(blocked)}`);
}
const challengeResponse = await fetch(`${admin}/api/login/challenge`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: admin }, body: JSON.stringify({ account }),
});
const challengeBody = await challengeResponse.json();
const challenge = challengeBody.data || challengeBody;
if (!challenge) throw new Error('ALTCHA challenge missing');
const solution = await solveChallenge({ challenge, deriveKey });
if (!solution) throw new Error('ALTCHA solution failed');
const payload = Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
const accepted = await login(password, payload);
if (!accepted.body.ok) throw new Error(`Challenge login failed: ${JSON.stringify(accepted)}`);
console.log('challengeRequired login recovery OK');
