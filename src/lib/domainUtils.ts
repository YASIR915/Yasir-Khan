export const CUSTOM_DOMAIN_MAX_LENGTH = 120;
export const CUSTOM_DOMAIN_MIN_LENGTH = 4;
export const CUSTOM_DOMAIN_PATTERN = '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,24}$';

const CUSTOM_DOMAIN_REGEX = new RegExp(CUSTOM_DOMAIN_PATTERN);

/**
 * Strips protocol, path, query, hash, port, and surrounding whitespace to yield a bare lowercase hostname.
 */
export function normalizeDomainInput(raw?: string | null): string {
  if (!raw) return '';
  let value = String(raw).trim().toLowerCase();
  if (!value) return '';

  // Remove scheme (http://, https://, etc.)
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  // Remove path, query, hash
  value = value.split(/[/?#]/)[0] || '';
  // Remove optional port
  value = value.replace(/:\d+$/, '');
  // Remove trailing dot (FQDN form)
  value = value.replace(/\.+$/, '');

  return value.trim();
}

/**
 * Returns true if the normalized value is a valid public-style domain hostname (e.g. erp.alharram.com).
 */
export function isValidDomain(raw?: string | null): boolean {
  const normalized = normalizeDomainInput(raw);
  if (
    !normalized ||
    normalized.length < CUSTOM_DOMAIN_MIN_LENGTH ||
    normalized.length > CUSTOM_DOMAIN_MAX_LENGTH
  ) {
    return false;
  }
  if (normalized === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(normalized)) {
    return false;
  }
  return CUSTOM_DOMAIN_REGEX.test(normalized);
}

/**
 * Builds canonical HTTPS origin URL for a valid domain.
 */
export function buildDomainOrigin(raw?: string | null): string {
  const normalized = normalizeDomainInput(raw);
  return isValidDomain(normalized) ? `https://${normalized}` : '';
}

/**
 * Returns allowed CORS origins derived from a configured custom domain (including www toggle for apex domains).
 */
export function getCustomDomainOrigins(raw?: string | null): string[] {
  const normalized = normalizeDomainInput(raw);
  if (!isValidDomain(normalized)) return [];
  const origins = [`https://${normalized}`];
  const labels = normalized.split('.');
  if (labels.length === 2) {
    origins.push(`https://www.${normalized}`);
  } else if (labels.length === 3 && labels[0] === 'www') {
    origins.push(`https://${labels.slice(1).join('.')}`);
  }
  return origins;
}
