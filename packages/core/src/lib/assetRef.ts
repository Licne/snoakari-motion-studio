export type ParsedAssetRef =
  | { scope: 'common'; id: string }
  | { scope: 'project'; projectId: string; id: string };

/**
 * Builds canonical resource URI:
 * - Common/global resource: `asset://common/<id>`
 * - Project-local resource: `asset://project/<projectId>/<id>`
 */
export function buildAssetRef(id: string, projectId?: string | null): string {
  const cleanId = String(id || '').trim();
  const cleanProj = typeof projectId === 'string' ? projectId.trim() : '';
  if (cleanProj && cleanProj !== 'common') {
    return `asset://project/${cleanProj}/${cleanId}`;
  }
  return `asset://common/${cleanId}`;
}

/**
 * Parses both v1.3 scoped refs (`asset://common/<id>`, `asset://project/<projectId>/<id>`)
 * and legacy flat refs (`asset://<id>` -> treated as common).
 */
export function parseAssetRef(ref: string): ParsedAssetRef | null {
  if (!ref || typeof ref !== 'string' || !ref.startsWith('asset://')) return null;
  const body = ref.slice('asset://'.length).trim();
  if (!body) return null;

  const parts = body.split('/').filter(Boolean);
  if (parts.length === 1) {
    return { scope: 'common', id: parts[0] };
  }
  if (parts.length === 2 && parts[0] === 'common') {
    return { scope: 'common', id: parts[1] };
  }
  if (parts.length >= 3 && parts[0] === 'project') {
    return { scope: 'project', projectId: parts[1], id: parts.slice(2).join('/') };
  }
  return null;
}

/**
 * Resolves an `asset://...` ref into a local HTTP server streaming endpoint URL.
 * Non-asset URLs (http/https/blob/data/relative) pass through unchanged.
 */
export function resolveAssetApiUrl(apiBase: string, refOrSrc: string): string {
  if (!refOrSrc || typeof refOrSrc !== 'string') return '';
  const parsed = parseAssetRef(refOrSrc);
  if (!parsed) return refOrSrc;
  const base = apiBase.replace(/\/$/, '');
  if (parsed.scope === 'project') {
    return `${base}/assets/project/${encodeURIComponent(parsed.projectId)}/${encodeURIComponent(parsed.id)}/raw`;
  }
  return `${base}/assets/common/${encodeURIComponent(parsed.id)}/raw`;
}
