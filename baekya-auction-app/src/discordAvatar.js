export function getDiscordAvatarUrl(profile = null, authUser = null) {
  const metadata = authUser?.user_metadata || {};
  const identity =
    authUser?.identities?.find(item => item.provider === 'discord')?.identity_data || {};
  const candidates = [
    metadata.avatar_url,
    metadata.picture,
    metadata.avatarUrl,
    metadata.image,
    identity.avatar_url,
    identity.picture,
    identity.avatarUrl,
    profile?.avatar_url,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    const value = candidate.trim();
    try {
      const url = new URL(value.startsWith('//') ? 'https:' + value : value);
      if (url.protocol === 'https:') return url.toString();
    } catch {
      if (/^(cdn\.discordapp\.com|media\.discordapp\.net)\//i.test(value)) {
        return 'https://' + value;
      }
    }
  }

  const discordId = metadata.provider_id || metadata.sub || identity.provider_id || identity.sub;
  const avatarHash =
    metadata.avatar || metadata.avatar_hash || identity.avatar || identity.avatar_hash;
  if (discordId && avatarHash) {
    const extension = String(avatarHash).startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${discordId}/${avatarHash}.${extension}?size=128`;
  }

  return '';
}
