/** Presets and form conversion helpers for Canva, Zoho, Notion, and custom MCP connectors. */

export const MCP_PRESETS = [
  {
    id: 'canva',
    label: 'Canva MCP',
    defaultName: 'Canva MCP',
    defaultUrl: 'https://mcp.canva.com/mcp',
    transport: 'streamable_http',
    urlPlaceholder: 'https://mcp.canva.com/mcp',
    authHint: 'Uses Canva browser OAuth 2.1 login — click "Connect with OAuth" after saving.',
    defaultHeaderKey: 'Authorization',
    authMode: 'oauth',
  },
  {
    id: 'zoho',
    label: 'Zoho MCP',
    defaultName: 'Zoho MCP',
    defaultUrl: '',
    transport: 'streamable_http',
    urlPlaceholder: 'https://mcp.zoho.com/mcp/<your-server-key>/...',
    authHint: 'Use Bearer token, OAuth 2.1, or Zoho MCP header key.',
    defaultHeaderKey: 'Authorization',
    authMode: 'bearer',
  },
  {
    id: 'notion',
    label: 'Notion MCP',
    defaultName: 'Notion MCP',
    defaultUrl: 'https://mcp.notion.com/mcp',
    transport: 'streamable_http',
    urlPlaceholder: 'https://mcp.notion.com/mcp',
    authHint: 'Supports OAuth 2.1 browser login or your Notion integration Bearer token.',
    defaultHeaderKey: 'Authorization',
    authMode: 'oauth',
  },
  {
    id: 'airtable',
    label: 'Airtable MCP',
    defaultName: 'Airtable MCP',
    defaultUrl: 'https://mcp.airtable.com/mcp',
    transport: 'streamable_http',
    urlPlaceholder: 'https://mcp.airtable.com/mcp (or your Airtable MCP URL)',
    authHint: 'Uses Airtable OAuth 2.1 login — click "Connect with OAuth" after saving, or use Bearer PAT.',
    defaultHeaderKey: 'Authorization',
    authMode: 'oauth',
  },
  {
    id: 'custom',
    label: 'Custom MCP',
    defaultName: '',
    defaultUrl: '',
    transport: 'auto',
    urlPlaceholder: 'https://your-mcp-server.example.com/mcp',
    authHint: 'Supports Streamable HTTP and SSE remote MCP servers with Bearer, Headers, or OAuth 2.1.',
    defaultHeaderKey: 'Authorization',
    authMode: 'bearer',
  },
];

export const TRANSPORTS = [
  { id: 'streamable_http', label: 'Streamable HTTP (Recommended)' },
  { id: 'sse', label: 'SSE (Server-Sent Events)' },
  { id: 'auto', label: 'Auto (Streamable HTTP -> SSE)' },
];

export function blankConnectorForm(presetId = 'canva') {
  const p = MCP_PRESETS.find((x) => x.id === presetId) || MCP_PRESETS[0];
  return {
    id: null,
    name: p.defaultName,
    provider: p.id,
    transport: p.transport,
    url: p.defaultUrl || '',
    authMode: p.authMode,
    bearerToken: '',
    headerKey: p.defaultHeaderKey,
    headerVal: '',
    oauth_connected: false,
    oauth_scope: '',
    enabled: true,
    allowed_tools: [],
    cached_tools: [],
    last_error: '',
  };
}

export function connectorToForm(c) {
  const headers = c?.headers || {};
  const entries = Object.entries(headers);
  const authEntry = entries.find(([k]) => k.toLowerCase() === 'authorization');
  let authMode = c?.auth_mode || 'none';
  let bearerToken = '';
  let headerKey = 'X-API-Key';
  let headerVal = '';

  if (authMode === 'oauth' || c?.oauth_connected) {
    authMode = 'oauth';
  } else if (authEntry) {
    const raw = String(authEntry[1] || '');
    if (/^bearer\s+/i.test(raw)) {
      authMode = 'bearer';
      bearerToken = raw.replace(/^bearer\s+/i, '');
    } else {
      authMode = 'header';
      headerKey = authEntry[0];
      headerVal = raw;
    }
  } else if (entries.length > 0) {
    authMode = 'header';
    headerKey = entries[0][0];
    headerVal = String(entries[0][1] || '');
  } else if (!c?.auth_mode) {
    authMode = 'none';
  }

  return {
    id: c.id,
    name: c.name || '',
    provider: c.provider || 'custom',
    transport: c.transport || 'streamable_http',
    url: c.url || '',
    authMode,
    bearerToken,
    headerKey,
    headerVal,
    oauth_connected: !!c.oauth_connected,
    oauth_scope: c.oauth_scope || '',
    enabled: c.enabled !== false,
    allowed_tools: Array.isArray(c.allowed_tools) ? c.allowed_tools : [],
    cached_tools: Array.isArray(c.cached_tools) ? c.cached_tools : [],
    last_error: c.last_error || '',
  };
}

export function formToHeaders(f) {
  if (f.authMode === 'oauth') return {};
  if (f.authMode === 'bearer') {
    const tok = String(f.bearerToken || '').trim();
    return tok ? { Authorization: `Bearer ${tok}` } : {};
  }
  if (f.authMode === 'header') {
    const k = String(f.headerKey || '').trim();
    const v = String(f.headerVal || '').trim();
    return k && v ? { [k]: v } : {};
  }
  return {};
}
