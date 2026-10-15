import { safeReturnPath } from '../auth-return-path';

it.each([null, '', 'https://outside.test', '//outside.test', '/\\outside.test', '/\n/outside.test', '/\u0000outside.test'])('rejects a non-local or ambiguous return target %s', value => {
  expect(safeReturnPath(value)).toBe('/');
});
it('keeps internal path, query and hash while normalizing browser URL syntax', () => {
  expect(safeReturnPath('/blog?keyword=hello world#results')).toBe('/blog?keyword=hello%20world#results');
  expect(safeReturnPath('/profile')).toBe('/profile');
});
