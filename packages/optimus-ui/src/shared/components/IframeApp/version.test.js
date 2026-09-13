import { isSupportedEmbedProtocolVersion, SUPPORTED_EMBED_PROTOCOL_VERSIONS } from './index';

test('保留当前协议版本，旧 v1 子应用可以继续握手', () => {
  expect(SUPPORTED_EMBED_PROTOCOL_VERSIONS).toContain(1);
  expect(isSupportedEmbedProtocolVersion(1)).toBe(true);
});

test('未知协议版本被拒绝', () => {
  expect(isSupportedEmbedProtocolVersion(2)).toBe(false);
  expect(isSupportedEmbedProtocolVersion(undefined)).toBe(false);
});
