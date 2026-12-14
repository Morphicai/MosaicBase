import assert from 'node:assert/strict';
import test from 'node:test';
import { safeConnectionDetailField, scanSetupReceipts } from './lib/onboarding-acceptance-receipts.mjs';

test('allows public connection details only at the root of the authorized detail response', () => {
    const tool = 'deploy_get_repository_connection';
    assert.equal(safeConnectionDetailField(tool, [], 'baseUrl', 'https://git.example.test/team'), true);
    assert.equal(safeConnectionDetailField(tool, [], 'operatorIds', ['1', '2']), true);
    for (const url of ['https://user:password@git.example.test/', 'https://git.example.test/?token=x', 'javascript:alert(1)'])
        assert.equal(safeConnectionDetailField(tool, [], 'baseUrl', url), false);
    assert.equal(safeConnectionDetailField(tool, [], 'operatorIds', ['']), false);
    assert.equal(safeConnectionDetailField(tool, ['nested'], 'operatorIds', ['1']), false);
    assert.equal(safeConnectionDetailField('other', [], 'baseUrl', 'https://git.example.test/'), false);
    assert.equal(safeConnectionDetailField(tool, [], 'secretRef', 'sensitive'), false);
});

test('allows only the bound opaque reference in the authorized enrollment receipt', () => {
    const flowId = '12345678-1234-1234-1234-123456789abc';
    const secretRef = 'onboarding/CREDENTIAL_12345678123412341234123456789ABC';
    const receipt = { kind: 'access-token', secretRef, state: 'stored', storedAt: '2026-12-11T00:00:00.000Z' };
    const response = { flowId, resourceType: 'target', credentials: [receipt] };
    const scan = (value, receiptRef) => {
        if (!receiptRef && JSON.stringify(value).includes(secretRef)) throw new Error('Unexpected reference location');
    };
    assert.doesNotThrow(() => scanSetupReceipts(response, scan));
    assert.throws(() => scanSetupReceipts({ ...response, reference: secretRef }, scan), /Unexpected reference location/);
    assert.throws(() => scanSetupReceipts({ ...response, credentials: [{ ...receipt, value: 'fixture-only' }] }, scan), /Invalid setup credential receipt/);
    assert.throws(() => scanSetupReceipts({ ...response, resourceType: 'repository' }, scan), /Invalid setup credential receipt/);
});
