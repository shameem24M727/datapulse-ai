import type {
  BackendDatasetDetail,
  BackendOverviewSummary,
  CopilotQueryResponse,
  CopilotSuggestionsResponse,
  CopilotMessage,
  BackendPipelineSummary,
  BackendPipelineDetail,
  PipelineMetricSnapshot,
  PipelineAlert,
  SimulatorStatus,
  UserProfile,
  Organization,
  OrganizationMember,
  ApiKeyItem,
  ApiKeyCreatedItem,
  AuthTokens,
  IngestedAnomaly,
  BackendReportResponse,
  DetailedHealthResponse,
  UserPreferences,
  SampleDatasetMeta,
  BackendDatasetSummary,
} from '../types';

const BACKEND_URL = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? 'https://datapulse-ai-backend.onrender.com' : '')
).replace(/\/+$/, '');

const API_BASE = BACKEND_URL ? `${BACKEND_URL}/api/v1` : '/api/v1';

export function getBackendBaseUrl(): string {
  return BACKEND_URL;
}

export function getWebSocketUrl(path: string): string {
  const token = getAccessToken();
  const tokenQuery = token ? `?token=${encodeURIComponent(token)}` : '';
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (BACKEND_URL) {
    const wsBase = BACKEND_URL.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
    return `${wsBase}${cleanPath}${tokenQuery}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${cleanPath}${tokenQuery}`;
}

// ── Safe Storage & Timeout Fetch Helpers ─────────────────────────────────────

const AUTH_REQUEST_TIMEOUT_MS = 90000;
const DEFAULT_REQUEST_TIMEOUT_MS = 90000;

function safeGetStorage(key: string): string | null {
  try {
    const val = localStorage.getItem(key);
    if (!val || val === 'null' || val === 'undefined') {
      return null;
    }
    return val;
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage write errors (e.g. private browsing restrictions)
  }
}

function safeRemoveStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage removal errors
  }
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  // Respect any caller-provided abort signal as well
  if (init?.signal) {
    if (init.signal.aborted) {
      controller.abort();
    } else {
      init.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(
        'Request timed out. The backend server may be starting up or temporarily unavailable. Please try again.'
      );
    }
    throw new Error(
      err?.message || 'Unable to reach the server. Please check your connection and try again.'
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

// ── Token Storage & Authenticated Fetch Wrapper ──────────────────────────────

let inMemoryAccessToken: string | null = safeGetStorage('datapulse_access_token');
let inMemoryRefreshToken: string | null = safeGetStorage('datapulse_refresh_token');

export function getAccessToken(): string | null {
  return inMemoryAccessToken || safeGetStorage('datapulse_access_token');
}

export function getRefreshToken(): string | null {
  return inMemoryRefreshToken || safeGetStorage('datapulse_refresh_token');
}

export function setTokens(accessToken: string, refreshToken?: string | null) {
  inMemoryAccessToken = accessToken;
  safeSetStorage('datapulse_access_token', accessToken);
  if (refreshToken) {
    inMemoryRefreshToken = refreshToken;
    safeSetStorage('datapulse_refresh_token', refreshToken);
  }
}

export function clearTokens() {
  inMemoryAccessToken = null;
  inMemoryRefreshToken = null;
  safeRemoveStorage('datapulse_access_token');
  safeRemoveStorage('datapulse_refresh_token');
}

let refreshPromise: Promise<string | null> | null = null;

async function doRefreshToken(): Promise<string | null> {
  const rt = getRefreshToken();
  if (!rt) {
    clearTokens();
    return null;
  }
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/auth/refresh`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: rt }),
      },
      AUTH_REQUEST_TIMEOUT_MS
    );
    if (!res.ok) {
      clearTokens();
      return null;
    }
    const data: AuthTokens = await res.json();
    setTokens(data.access_token, data.refresh_token);
    return data.access_token;
  } catch {
    clearTokens();
    return null;
  } finally {
    refreshPromise = null;
  }
}

export async function authenticatedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = AUTH_REQUEST_TIMEOUT_MS
): Promise<Response> {
  let token = getAccessToken();
  const headers = new Headers(init?.headers || {});

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res = await fetchWithTimeout(
    input,
    {
      ...init,
      headers,
    },
    timeoutMs
  );

  // If 401 Unauthorized, attempt a single refresh
  if (res.status === 401) {
    const rt = getRefreshToken();
    if (rt) {
      if (!refreshPromise) {
        refreshPromise = doRefreshToken();
      }
      const newToken = await refreshPromise;
      if (newToken) {
        const retryHeaders = new Headers(init?.headers || {});
        retryHeaders.set('Authorization', `Bearer ${newToken}`);
        return await fetchWithTimeout(
          input,
          {
            ...init,
            headers: retryHeaders,
          },
          timeoutMs
        );
      }
    }
    // Refresh failed or no refresh token exists: session is invalid
    clearTokens();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('datapulse:auth_unauthorized'));
    }
  }

  return res;
}

// ── Authentication & Organization APIs ───────────────────────────────────────

export async function loginUser(email: string, password: string): Promise<AuthTokens> {
  const res = await fetchWithTimeout(
    `${API_BASE}/auth/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    },
    AUTH_REQUEST_TIMEOUT_MS
  );
  console.debug('[API] POST /auth/login status:', res.status);

  if (!res.ok) {
    let errMessage = 'Invalid credentials. Please try again.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }

  const data: AuthTokens = await res.json();
  setTokens(data.access_token, data.refresh_token);
  console.debug('[API] Tokens stored after login:', {
    hasAccessToken: Boolean(getAccessToken()),
    hasRefreshToken: Boolean(getRefreshToken()),
  });
  return data;
}

export async function registerUser(payload: {
  email: string;
  password: string;
  full_name?: string;
  role?: string;
  organization_name?: string;
}): Promise<AuthTokens> {
  const res = await fetchWithTimeout(
    `${API_BASE}/auth/register`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    AUTH_REQUEST_TIMEOUT_MS
  );

  if (!res.ok) {
    let errMessage = 'Registration failed.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }

  const data: AuthTokens = await res.json();
  setTokens(data.access_token, data.refresh_token);
  return data;
}

export async function logoutUser(): Promise<void> {
  const rt = getRefreshToken();
  try {
    await authenticatedFetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: rt }),
    });
  } catch {
    // Continue cleanup even if server call fails
  } finally {
    clearTokens();
  }
}

export async function fetchCurrentUser(): Promise<UserProfile> {
  const res = await authenticatedFetch(`${API_BASE}/auth/me`);
  console.debug('[API] GET /auth/me status:', res.status);
  if (!res.ok) {
    const err: any = new Error(`Failed to fetch current user (${res.status}): ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function fetchUserOrganizations(): Promise<Organization[]> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/`);
  console.debug('[API] GET /organizations/ status:', res.status);
  if (!res.ok) {
    const err: any = new Error(`Failed to fetch organizations (${res.status}): ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function switchOrganization(orgId: string): Promise<AuthTokens> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/switch/${orgId}`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to switch organization: ${res.statusText}`);
  }
  const data: AuthTokens = await res.json();
  setTokens(data.access_token, data.refresh_token);
  return data;
}

export async function createOrganization(name: string, description?: string): Promise<Organization> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description }),
  });
  if (!res.ok) {
    let errMessage = 'Failed to create organization.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
  return res.json();
}

export async function fetchOrgMembers(orgId: string): Promise<OrganizationMember[]> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/${orgId}/members`);
  if (!res.ok) {
    let errMessage = 'Failed to fetch organization members.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
  return res.json();
}

export async function addOrgMember(orgId: string, payload: { email: string; role: string }): Promise<OrganizationMember> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/${orgId}/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let errMessage = 'Failed to add member.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
  return res.json();
}

export async function updateOrgMemberRole(orgId: string, userId: string, role: string): Promise<OrganizationMember> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/${orgId}/members/${userId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  if (!res.ok) {
    let errMessage = 'Failed to update member role.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
  return res.json();
}

export async function removeOrgMember(orgId: string, userId: string): Promise<void> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/${orgId}/members/${userId}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    let errMessage = 'Failed to remove member.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
}

export async function fetchWorkspaceApiKeys(orgId: string): Promise<ApiKeyItem[]> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/${orgId}/api-keys`);
  if (!res.ok) {
    let errMessage = 'Failed to fetch API keys.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
  return res.json();
}

export async function createWorkspaceApiKey(
  orgId: string,
  payload: { name: string; scopes?: string[]; expires_in_days?: number }
): Promise<ApiKeyCreatedItem> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/${orgId}/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let errMessage = 'Failed to generate API key.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
  return res.json();
}

export async function revokeWorkspaceApiKey(orgId: string, keyId: string): Promise<void> {
  const res = await authenticatedFetch(`${API_BASE}/organizations/${orgId}/api-keys/${keyId}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    let errMessage = 'Failed to revoke API key.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
}

// ── Dataset APIs ─────────────────────────────────────────────────────────────

export async function uploadDatasetFile(file: File): Promise<BackendDatasetDetail> {
  const formData = new FormData();
  formData.append('file', file);

  const res = await authenticatedFetch(`${API_BASE}/datasets/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    let errMessage = 'Failed to upload dataset.';
    try {
      const errData = await res.json();
      errMessage = errData.detail || errMessage;
    } catch {
      errMessage = `Server error (${res.status} ${res.statusText})`;
    }
    throw new Error(errMessage);
  }

  return res.json();
}

export async function fetchIngestedDatasets(): Promise<BackendDatasetDetail[]> {
  const res = await authenticatedFetch(`${API_BASE}/datasets/`);
  if (!res.ok) {
    throw new Error(`Failed to fetch datasets: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchDatasetDetail(id: string): Promise<BackendDatasetDetail> {
  const res = await authenticatedFetch(`${API_BASE}/datasets/${id}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch dataset details for ID ${id}`);
  }
  return res.json();
}

export async function deleteIngestedDataset(id: string): Promise<{ message: string; id: string }> {
  const res = await authenticatedFetch(`${API_BASE}/datasets/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to delete dataset: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchDatasetAnomalies(
  datasetId: string,
  severity?: string
): Promise<IngestedAnomaly[]> {
  const url = new URL(`${API_BASE}/datasets/${datasetId}/anomalies`);
  if (severity) url.searchParams.set('severity', severity);
  const res = await authenticatedFetch(url.toString());
  if (!res.ok) {
    throw new Error(`Failed to fetch anomalies for dataset ${datasetId}`);
  }
  return res.json();
}

export async function fetchAllAnomalies(params?: {
  severity?: string;
  datasetId?: string;
  anomalyType?: string;
}): Promise<IngestedAnomaly[]> {
  const url = new URL(`${API_BASE}/anomalies/all`);
  if (params?.severity && params.severity !== 'all') {
    url.searchParams.set('severity', params.severity);
  }
  if (params?.datasetId) {
    url.searchParams.set('dataset_id', params.datasetId);
  }
  if (params?.anomalyType) {
    url.searchParams.set('anomaly_type', params.anomalyType);
  }
  const res = await authenticatedFetch(url.toString());
  if (!res.ok) {
    throw new Error(`Failed to fetch anomalies: ${res.statusText}`);
  }
  return res.json();
}

// ── Reports APIs ─────────────────────────────────────────────────────────────

export async function fetchReports(): Promise<BackendReportResponse[]> {
  const res = await authenticatedFetch(`${API_BASE}/reports/`);
  if (!res.ok) {
    throw new Error(`Failed to fetch reports: ${res.statusText}`);
  }
  return res.json();
}

export async function generateReport(payload: {
  name: string;
  report_type: string;
  format: string;
  dataset_id?: string;
}): Promise<BackendReportResponse> {
  const res = await authenticatedFetch(`${API_BASE}/reports/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Failed to generate report: ${res.statusText}`);
  }
  return res.json();
}

export async function downloadReportFile(reportId: string, filename: string): Promise<void> {
  const token = getAccessToken();
  const res = await fetch(`${API_BASE}/reports/${reportId}/download`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error(`Failed to download report file: ${res.statusText}`);
  }
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

// ── Detailed Health & Telemetry ──────────────────────────────────────────────

export async function fetchDetailedHealth(): Promise<DetailedHealthResponse> {
  const res = await fetch(`${API_BASE}/health/detailed`);
  if (!res.ok) {
    throw new Error(`Failed to fetch health status: ${res.statusText}`);
  }
  return res.json();
}

// ── Overview APIs ────────────────────────────────────────────────────────────

export async function fetchOverviewSummary(): Promise<BackendOverviewSummary> {
  const res = await authenticatedFetch(`${API_BASE}/overview/summary`);
  if (!res.ok) {
    throw new Error(`Failed to fetch overview summary: ${res.statusText}`);
  }
  return res.json();
}

// ── Copilot APIs ─────────────────────────────────────────────────────────────

export async function queryCopilot(datasetId: string, question: string): Promise<CopilotQueryResponse> {
  const res = await authenticatedFetch(`${API_BASE}/copilot/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataset_id: datasetId, question }),
  });

  if (!res.ok) {
    let errMessage = 'Copilot query failed.';
    try {
      const errData = await res.json();
      errMessage = errData.detail || errMessage;
    } catch {
      errMessage = `Server error (${res.status} ${res.statusText})`;
    }
    throw new Error(errMessage);
  }

  return res.json();
}

export async function fetchCopilotSuggestions(datasetId: string): Promise<CopilotSuggestionsResponse> {
  const res = await authenticatedFetch(`${API_BASE}/copilot/suggestions/${datasetId}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch suggestions: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchCopilotHistory(datasetId: string): Promise<CopilotMessage[]> {
  const res = await authenticatedFetch(`${API_BASE}/copilot/history/${datasetId}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch chat history: ${res.statusText}`);
  }
  return res.json();
}

export async function clearCopilotHistory(datasetId: string): Promise<{ message: string; deleted_count: number }> {
  const res = await authenticatedFetch(`${API_BASE}/copilot/history/${datasetId}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to clear history: ${res.statusText}`);
  }
  return res.json();
}

// ── Pipeline & Streaming Telemetry APIs ──────────────────────────────────────

export async function fetchPipelines(statusFilter?: string): Promise<BackendPipelineSummary[]> {
  const url = statusFilter
    ? `${API_BASE}/pipelines/?status=${encodeURIComponent(statusFilter)}`
    : `${API_BASE}/pipelines/`;
  const res = await authenticatedFetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch pipelines: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchPipelineDetail(pipelineId: string): Promise<BackendPipelineDetail> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch pipeline detail: ${res.statusText}`);
  }
  return res.json();
}

export async function createPipeline(payload: any): Promise<BackendPipelineSummary> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let errMessage = 'Failed to create pipeline.';
    try {
      const err = await res.json();
      errMessage = err.detail || errMessage;
    } catch {}
    throw new Error(errMessage);
  }
  return res.json();
}

export async function startPipeline(pipelineId: string): Promise<BackendPipelineSummary> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/start`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to start pipeline: ${res.statusText}`);
  }
  return res.json();
}

export async function stopPipeline(pipelineId: string): Promise<BackendPipelineSummary> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/stop`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to stop pipeline: ${res.statusText}`);
  }
  return res.json();
}

export async function deletePipeline(pipelineId: string): Promise<{ message: string; id: string }> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to delete pipeline: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchPipelineMetrics(pipelineId: string, limit: number = 30): Promise<PipelineMetricSnapshot[]> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/metrics?limit=${limit}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch pipeline metrics: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchPipelineAlerts(pipelineId: string, unresolvedOnly: boolean = false): Promise<PipelineAlert[]> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/alerts?unresolved_only=${unresolvedOnly}`);
  if (!res.ok) {
    throw new Error(`Failed to fetch pipeline alerts: ${res.statusText}`);
  }
  return res.json();
}

export async function startSimulator(pipelineId: string, config?: any): Promise<SimulatorStatus> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/simulator/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config || { rate_records_per_sec: 5.0, batch_size: 1 }),
  });
  if (!res.ok) {
    throw new Error(`Failed to start simulator: ${res.statusText}`);
  }
  return res.json();
}

export async function stopSimulator(pipelineId: string): Promise<SimulatorStatus> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/simulator/stop`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to stop simulator: ${res.statusText}`);
  }
  return res.json();
}

export async function fetchSimulatorStatus(pipelineId: string): Promise<SimulatorStatus> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/simulator/status`);
  if (!res.ok) {
    throw new Error(`Failed to fetch simulator status: ${res.statusText}`);
  }
  return res.json();
}

export async function acknowledgeAlert(alertId: string): Promise<PipelineAlert> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/alerts/${alertId}/acknowledge`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to acknowledge alert: ${res.statusText}`);
  }
  return res.json();
}

export async function resolveAlert(alertId: string): Promise<PipelineAlert> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/alerts/${alertId}/resolve`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to resolve alert: ${res.statusText}`);
  }
  return res.json();
}

export async function checkPipelineHealth(pipelineId: string, maxInactiveSeconds: number = 600): Promise<{
  pipeline_id: string;
  name: string;
  status: string;
  health_score: number;
  success_rate: number;
  avg_latency_ms: number;
  last_ingestion_at: string | null;
}> {
  const res = await authenticatedFetch(`${API_BASE}/pipelines/${pipelineId}/health-check?max_inactive_seconds=${maxInactiveSeconds}`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to check pipeline health: ${res.statusText}`);
  }
  return res.json();
}

// ── User Preferences APIs ───────────────────────────────────────────────────

export async function fetchUserPreferences(): Promise<UserPreferences> {
  const res = await authenticatedFetch(`${API_BASE}/preferences/`);
  if (!res.ok) {
    throw new Error(`Failed to load preferences: ${res.statusText}`);
  }
  return res.json();
}

export async function updateUserPreferences(data: Partial<UserPreferences>): Promise<UserPreferences> {
  const res = await authenticatedFetch(`${API_BASE}/preferences/`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    throw new Error(`Failed to update preferences: ${res.statusText}`);
  }
  return res.json();
}

// ── Customer Onboarding Sample Datasets APIs ────────────────────────────────

export async function fetchSampleDatasets(): Promise<SampleDatasetMeta[]> {
  const res = await authenticatedFetch(`${API_BASE}/datasets/samples/list`);
  if (!res.ok) {
    throw new Error(`Failed to load sample catalog: ${res.statusText}`);
  }
  return res.json();
}

export function getSampleDownloadUrl(sampleId: string): string {
  return `${API_BASE}/datasets/samples/download/${sampleId}`;
}

export async function importSampleDataset(sampleId: string): Promise<BackendDatasetSummary> {
  const res = await authenticatedFetch(`${API_BASE}/datasets/samples/import/${sampleId}`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Failed to import sample dataset: ${res.statusText}`);
  }
  return res.json();
}

// ── Developer Specifications & Postman Export ───────────────────────────────

export function getOpenApiSpecUrl(): string {
  return `${API_BASE}/export/openapi.json`;
}

export function getPostmanCollectionUrl(): string {
  return `${API_BASE}/export/postman.json`;
}
