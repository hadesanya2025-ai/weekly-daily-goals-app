import { describe, expect, it } from 'vitest';
import { checkSignInLink } from './link';

const PROJECT = 'https://abcd.supabase.co';
const good = 'https://abcd.supabase.co/auth/v1/verify?token=pkce_123&type=magiclink&redirect_to=https://goals.netlify.app';

describe('checkSignInLink', () => {
  it('accepts the verify link from this project, with surrounding spaces', () => {
    expect(checkSignInLink(`  ${good}\n`, PROJECT)).toEqual({ url: good });
  });
  it('rejects text that is not a link', () => {
    expect(checkSignInLink('123456', PROJECT)).toHaveProperty('error');
  });
  it('rejects links to other sites or other projects', () => {
    expect(checkSignInLink('https://evil.example/auth/v1/verify?token=x', PROJECT)).toHaveProperty('error');
    expect(checkSignInLink('https://other.supabase.co/auth/v1/verify?token=x', PROJECT)).toHaveProperty('error');
  });
  it('rejects other paths and plain http', () => {
    expect(checkSignInLink('https://abcd.supabase.co/rest/v1/tasks', PROJECT)).toHaveProperty('error');
    expect(checkSignInLink('http://abcd.supabase.co/auth/v1/verify?token=x', PROJECT)).toHaveProperty('error');
  });
});
