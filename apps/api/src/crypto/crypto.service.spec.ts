import { randomBytes } from 'node:crypto';
import type { Env } from '../config/env.js';
import { CryptoService } from './crypto.service.js';

const make = () => new CryptoService({ CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64') } as Env);

describe('CryptoService', () => {
  it('round-trips JSON', () => {
    const c = make();
    const secret = { apiToken: 'abc-123-секрет' };
    const enc = c.encryptJson(secret);
    expect(enc).not.toContain('abc-123');
    expect(c.decryptJson(enc)).toEqual(secret);
  });

  it('uses a fresh IV each time', () => {
    const c = make();
    expect(c.encrypt('x')).not.toBe(c.encrypt('x'));
  });

  it('rejects tampered ciphertext', () => {
    const c = make();
    const parts = c.encrypt('hello').split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => c.decrypt(parts.join('.'))).toThrow();
  });

  it('rejects a different key', () => {
    expect(() => make().decrypt(make().encrypt('hello'))).toThrow();
  });
});
