import test from 'node:test';
import assert from 'node:assert/strict';
import { getDiscordAvatarUrl } from './discordAvatar.js';

test('prefers Discord OAuth avatar_url metadata', () => {
  assert.equal(
    getDiscordAvatarUrl(null, {
      user_metadata: { avatar_url: 'https://cdn.discordapp.com/avatars/123/hash.png' },
    }),
    'https://cdn.discordapp.com/avatars/123/hash.png',
  );
});

test('supports Discord avatar hash and provider id metadata', () => {
  assert.equal(
    getDiscordAvatarUrl(null, { user_metadata: { provider_id: '123456789', avatar: 'a_hash' } }),
    'https://cdn.discordapp.com/avatars/123456789/a_hash.gif?size=128',
  );
});

test('falls back to the stored profile avatar URL', () => {
  assert.equal(
    getDiscordAvatarUrl({ avatar_url: 'https://example.com/avatar.webp' }),
    'https://example.com/avatar.webp',
  );
});

test('returns an empty string when no usable avatar is available', () => {
  assert.equal(getDiscordAvatarUrl({ avatar_url: 'javascript:alert(1)' }), '');
});
