import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  User,
  Sun,
  Moon,
  Bell,
  Database,
  Check,
  Copy,
  RefreshCw,
  Server,
  Cpu,
  Bot,
  Activity,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Info,
  ExternalLink,
  Users,
  UserPlus,
  Shield,
  Trash2,
  X,
  AlertCircle,
  Key,
  FileCode,
  Download,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import {
  fetchDetailedHealth,
  fetchOrgMembers,
  addOrgMember,
  updateOrgMemberRole,
  removeOrgMember,
  fetchWorkspaceApiKeys,
  createWorkspaceApiKey,
  revokeWorkspaceApiKey,
  fetchUserPreferences,
  updateUserPreferences,
  getOpenApiSpecUrl,
  getPostmanCollectionUrl,
} from '../services/api';
import type { DetailedHealthResponse, OrganizationMember, ApiKeyItem, ApiKeyCreatedItem, UserPreferences } from '../types';

export default function SettingsPage() {
  const { theme, toggleTheme } = useTheme();
  const { user, activeOrg } = useAuth();
  const [activeTab, setActiveTab] = useState<'profile' | 'team' | 'apikeys' | 'appearance' | 'notifications' | 'integrations'>('profile');

  // Health and Telemetry State
  const [healthData, setHealthData] = useState<DetailedHealthResponse | null>(null);
  const [isLoadingHealth, setIsLoadingHealth] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  // Team Management State
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Invite modal state
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'data_engineer' | 'analyst' | 'viewer'>('analyst');
  const [isInviting, setIsInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Member deletion modal state
  const [memberToDelete, setMemberToDelete] = useState<OrganizationMember | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Updating role state
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);

  // Workspace API Keys State
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [isLoadingApiKeys, setIsLoadingApiKeys] = useState(false);
  const [apiKeysError, setApiKeysError] = useState<string | null>(null);

  // Create API Key Modal State
  const [isCreateKeyModalOpen, setIsCreateKeyModalOpen] = useState(false);
  const [keyNameInput, setKeyNameInput] = useState('');
  const [keyScopesInput, setKeyScopesInput] = useState<string[]>(['read', 'write']);
  const [keyExpiryDays, setKeyExpiryDays] = useState<number | ''>(90);
  const [isCreatingKey, setIsCreatingKey] = useState(false);
  const [createKeyError, setCreateKeyError] = useState<string | null>(null);

  // Created Key Display Modal State
  const [createdKeyData, setCreatedKeyData] = useState<ApiKeyCreatedItem | null>(null);
  const [copiedRawKey, setCopiedRawKey] = useState(false);

  // Revoke Key State
  const [keyToRevoke, setKeyToRevoke] = useState<ApiKeyItem | null>(null);
  const [isRevokingKey, setIsRevokingKey] = useState(false);
  const [revokeKeyError, setRevokeKeyError] = useState<string | null>(null);

  const isAdmin = user?.role === 'admin';

  const initials = user?.full_name
    ? user.full_name
        .split(' ')
        .map((p) => p[0])
        .join('')
        .toUpperCase()
        .slice(0, 2)
    : (user?.email?.slice(0, 2).toUpperCase() || 'DP');

  // Local state for notification toggles
  const [notifications, setNotifications] = useState({
    criticalAnomalies: true,
    schemaDrift: true,
    pipelineFailures: true,
    weeklyDigest: false,
    slaBreach: true,
  });

  const [copiedOrgId, setCopiedOrgId] = useState(false);

  // User Preferences State
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [isSavingPref, setIsSavingPref] = useState(false);
  const [prefSavedMessage, setPrefSavedMessage] = useState<string | null>(null);

  const loadPreferences = useCallback(async () => {
    try {
      const p = await fetchUserPreferences();
      setPreferences(p);
    } catch (err: any) {
      console.warn('Could not load preferences:', err);
    }
  }, []);

  const handleUpdatePreference = async (key: keyof UserPreferences, value: any) => {
    if (!preferences) return;
    const updated = { ...preferences, [key]: value };
    setPreferences(updated);
    setIsSavingPref(true);
    try {
      await updateUserPreferences({ [key]: value });
      setPrefSavedMessage('Preferences synchronized with cloud database.');
      setTimeout(() => setPrefSavedMessage(null), 3000);
    } catch (err) {
      console.error('Failed to sync preference:', err);
    } finally {
      setIsSavingPref(false);
    }
  };

  useEffect(() => {
    loadPreferences();
  }, [loadPreferences]);

  const loadHealthData = useCallback(async () => {
    setIsLoadingHealth(true);
    setHealthError(null);
    try {
      const data = await fetchDetailedHealth();
      setHealthData(data);
    } catch (err: any) {
      setHealthError(err.message || 'Unable to retrieve service health status');
    } finally {
      setIsLoadingHealth(false);
    }
  }, []);

  const loadMembers = useCallback(async () => {
    if (!activeOrg?.id) return;
    setIsLoadingMembers(true);
    setMembersError(null);
    try {
      const data = await fetchOrgMembers(activeOrg.id);
      setMembers(data);
    } catch (err: any) {
      setMembersError(err.message || 'Failed to fetch team members');
    } finally {
      setIsLoadingMembers(false);
    }
  }, [activeOrg]);

  const loadApiKeys = useCallback(async () => {
    if (!activeOrg?.id) return;
    setIsLoadingApiKeys(true);
    setApiKeysError(null);
    try {
      const data = await fetchWorkspaceApiKeys(activeOrg.id);
      setApiKeys(data);
    } catch (err: any) {
      setApiKeysError(err.message || 'Failed to fetch workspace API keys');
    } finally {
      setIsLoadingApiKeys(false);
    }
  }, [activeOrg]);

  useEffect(() => {
    if (activeTab === 'integrations') {
      loadHealthData();
    } else if (activeTab === 'team') {
      loadMembers();
    } else if (activeTab === 'apikeys') {
      loadApiKeys();
    }
  }, [activeTab, activeOrg?.id, loadHealthData, loadMembers, loadApiKeys]);

  const copyOrgId = () => {
    if (!activeOrg?.id) return;
    navigator.clipboard?.writeText(activeOrg.id);
    setCopiedOrgId(true);
    setTimeout(() => setCopiedOrgId(false), 2000);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg?.id || !inviteEmail.trim()) return;
    setIsInviting(true);
    setInviteError(null);
    try {
      await addOrgMember(activeOrg.id, { email: inviteEmail.trim(), role: inviteRole });
      setIsInviteModalOpen(false);
      setInviteEmail('');
      setInviteRole('analyst');
      setActionSuccess('Member invited successfully.');
      setTimeout(() => setActionSuccess(null), 3000);
      await loadMembers();
    } catch (err: any) {
      setInviteError(err.message || 'Failed to invite member');
    } finally {
      setIsInviting(false);
    }
  };

  const handleRoleChange = async (userId: string, newRole: string) => {
    if (!activeOrg?.id) return;
    setUpdatingUserId(userId);
    setMembersError(null);
    try {
      await updateOrgMemberRole(activeOrg.id, userId, newRole);
      setActionSuccess('Role updated successfully.');
      setTimeout(() => setActionSuccess(null), 3000);
      await loadMembers();
    } catch (err: any) {
      setMembersError(err.message || 'Failed to update member role');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleDeleteMember = async () => {
    if (!activeOrg?.id || !memberToDelete) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await removeOrgMember(activeOrg.id, memberToDelete.user_id);
      setMemberToDelete(null);
      setActionSuccess('Member removed successfully.');
      setTimeout(() => setActionSuccess(null), 3000);
      await loadMembers();
    } catch (err: any) {
      setDeleteError(err.message || 'Failed to remove member');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg?.id || !keyNameInput.trim()) return;
    setIsCreatingKey(true);
    setCreateKeyError(null);
    try {
      const res = await createWorkspaceApiKey(activeOrg.id, {
        name: keyNameInput.trim(),
        scopes: keyScopesInput,
        expires_in_days: keyExpiryDays === '' ? undefined : Number(keyExpiryDays),
      });
      setIsCreateKeyModalOpen(false);
      setKeyNameInput('');
      setKeyScopesInput(['read', 'write']);
      setCreatedKeyData(res);
      await loadApiKeys();
    } catch (err: any) {
      setCreateKeyError(err.message || 'Failed to generate API key');
    } finally {
      setIsCreatingKey(false);
    }
  };

  const handleRevokeApiKey = async () => {
    if (!activeOrg?.id || !keyToRevoke) return;
    setIsRevokingKey(true);
    setRevokeKeyError(null);
    try {
      await revokeWorkspaceApiKey(activeOrg.id, keyToRevoke.id);
      setKeyToRevoke(null);
      setActionSuccess('Workspace API key revoked.');
      setTimeout(() => setActionSuccess(null), 3000);
      await loadApiKeys();
    } catch (err: any) {
      setRevokeKeyError(err.message || 'Failed to revoke API key');
    } finally {
      setIsRevokingKey(false);
    }
  };

  const copyPlaintextKey = () => {
    if (!createdKeyData?.plaintext_key) return;
    navigator.clipboard?.writeText(createdKeyData.plaintext_key);
    setCopiedRawKey(true);
    setTimeout(() => setCopiedRawKey(false), 2000);
  };

  // Derive real system service statuses
  const systemServices = [
    {
      name: 'Primary Database & Storage',
      type: 'Relational Store',
      icon: Database,
      dialect: healthData?.services?.database_dialect?.toUpperCase() || 'POSTGRESQL',
      status: healthData?.services?.database === 'connected' ? 'connected' : (healthData ? 'degraded' : 'checking'),
      endpoint: healthData?.services?.database_dialect === 'sqlite'
        ? 'Local SQLite Storage (Dev Mode)'
        : 'Managed PostgreSQL Instance (Production)',
      detail: healthData?.services?.database === 'connected' ? 'Active connection pool, transactional schema migrations applied' : 'Disconnected or migrating',
    },
    {
      name: 'Redis Cache & Session Store',
      type: 'Distributed Cache',
      icon: Zap,
      dialect: 'REDIS IN-MEMORY',
      status: healthData?.services?.redis_cache === 'connected' ? 'connected' : 'fallback',
      endpoint: healthData?.services?.redis_cache === 'connected'
        ? 'Redis In-Memory Key-Value Cache'
        : 'In-Memory Fallback Cache (Degraded mode)',
      detail: healthData?.cache
        ? `Hits: ${healthData.cache.hits || 0} | Misses: ${healthData.cache.misses || 0} | Hit Ratio: ${((healthData.cache.hit_ratio || 0) * 100).toFixed(1)}%`
        : 'Transparent failover active',
    },
    {
      name: 'Google Gemini Copilot Assistant',
      type: 'AI / LLM Diagnostics Engine',
      icon: Bot,
      dialect: 'GEMINI 2.5 FLASH / PRO',
      status: healthData?.services?.ai_copilot_service === 'online' ? 'connected' : 'fallback',
      endpoint: healthData?.services?.ai_copilot_service === 'online'
        ? 'Google Gemini API Endpoint'
        : 'Rule-Based Deterministic Grounded Engine',
      detail: healthData?.services?.ai_copilot_service === 'online'
        ? 'Live conversational insights with dataset grounding'
        : 'Fallback mode active (API key pending or rate-limited)',
    },
    {
      name: 'Real-Time Streaming Engine',
      type: 'Telemetry Streamer',
      icon: Activity,
      dialect: 'WEBSOCKET (WS / WSS)',
      status: healthData?.services?.streaming_engine === 'online' ? 'connected' : 'checking',
      endpoint: 'WebSocket Real-Time Ingestion Gateway (/ws/pipelines/{id})',
      detail: 'Live metrics, latency histograms, and alert broadcasting',
    },
    {
      name: 'Machine Learning Outlier Detector',
      type: 'Statistical Engine',
      icon: Cpu,
      dialect: 'SCIKIT-LEARN / NUMPY',
      status: healthData?.services?.anomaly_engine === 'online' ? 'connected' : 'checking',
      endpoint: 'Integrated Z-Score, IQR & Isolation Forest Models',
      detail: 'Automated 5-sigma outlier and multivariate anomaly detection',
    },
    {
      name: 'Automated Quality Profiler',
      type: 'Data Hygiene Engine',
      icon: Server,
      dialect: 'PANDAS / SQLALCHEMY',
      status: healthData?.services?.quality_engine === 'online' ? 'connected' : 'checking',
      endpoint: 'Automated Schema Inference & Null/Completeness Validation',
      detail: 'Calculates validity, uniqueness, completeness, and consistency scores',
    },
  ];

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto space-y-8">
      {/* Header */}
      <div className="border-b border-zinc-200 dark:border-zinc-800/80 pb-6">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
          Platform Settings
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Manage workspace preferences, display themes, alerting rules, and system service health.
        </p>
      </div>

      {/* Tabs navigation */}
      <div className="flex border-b border-zinc-200 dark:border-zinc-800 space-x-6 text-sm font-medium overflow-x-auto">
        {[
          { id: 'profile', label: 'Account Profile', icon: User },
          { id: 'team', label: 'Team & RBAC', icon: Users },
          { id: 'apikeys', label: 'API Keys', icon: Key },
          { id: 'appearance', label: 'Appearance & Theme', icon: Sun },
          { id: 'notifications', label: 'Alerting Preferences', icon: Bell },
          { id: 'integrations', label: 'System Architecture & Integrations', icon: Database },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 pb-3 relative transition-colors ${
                isActive
                  ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
                  : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              <Icon size={16} />
              {tab.label}
              {isActive && (
                <motion.div
                  layoutId="activeSettingsTab"
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 dark:bg-indigo-400"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* TAB CONTENT: PROFILE */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-6">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              User Profile
            </h3>

            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-indigo-600 flex items-center justify-center text-white text-xl font-bold shadow-lg shadow-indigo-600/30">
                {initials}
              </div>
              <div>
                <h4 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                  {user?.full_name || 'Platform User'}
                </h4>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {user?.role ? user.role.replace('_', ' ').toUpperCase() : 'USER'} · {activeOrg?.name || 'Default Workspace'}
                </p>
                <span className="inline-block mt-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full capitalize">
                  {user?.role ? user.role.replace('_', ' ') : 'Member'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-xs font-semibold text-zinc-500 uppercase mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  readOnly
                  value={user?.email || 'user@datapulse.internal'}
                  className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/80 rounded-lg text-zinc-900 dark:text-zinc-100 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-500 uppercase mb-1">
                  Active Workspace / Organization
                </label>
                <input
                  type="text"
                  readOnly
                  value={activeOrg?.name || 'Default Workspace'}
                  className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/80 rounded-lg text-zinc-900 dark:text-zinc-100 outline-none"
                />
              </div>
            </div>
          </div>

          {/* Real API Access & Workspace Configuration */}
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Shield size={16} className="text-indigo-500" /> API Authentication & Tenant Configuration
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Authenticate programmatic requests using your active bearer token obtained via <code className="text-xs text-indigo-500 dark:text-indigo-400 font-mono">POST /api/v1/auth/login</code>.
              </p>
            </div>

            <div className="space-y-4">
              {activeOrg?.id && (
                <div>
                  <label className="block text-xs font-semibold text-zinc-500 uppercase mb-1">
                    Organization Tenant ID
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={activeOrg.id}
                      className="font-mono text-xs w-full max-w-lg px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/80 rounded-lg text-zinc-700 dark:text-zinc-300 outline-none"
                    />
                    <button
                      onClick={copyOrgId}
                      className="px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors inline-flex items-center gap-1.5"
                    >
                      {copiedOrgId ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                      {copiedOrgId ? 'Copied' : 'Copy ID'}
                    </button>
                  </div>
                </div>
              )}

              <div className="p-3.5 rounded-lg bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700/60 text-xs text-zinc-600 dark:text-zinc-400 space-y-2">
                <div className="font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                  <Info size={14} className="text-indigo-500" /> Security Best Practice
                </div>
                <p>
                  Session tokens are securely encapsulated and automatically refreshed by the DataPulse client. Never expose raw JWT secrets in client markup or public repositories.
                </p>
                <div className="font-mono text-[11px] bg-zinc-100 dark:bg-zinc-900 p-2 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300">
                  curl -H &quot;Authorization: Bearer &lt;ACCESS_TOKEN&gt;&quot; https://datapulse-ai-backend.onrender.com/api/v1/overview/summary
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: TEAM MANAGEMENT */}
      {activeTab === 'team' && (
        <div className="space-y-6">
          {/* Header & Controls */}
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Users size={18} className="text-indigo-500" /> Team Members & Access Control
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Manage organization membership, assign role-based access control (RBAC), and review invitations for {activeOrg?.name || 'Workspace'}.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={loadMembers}
                  disabled={isLoadingMembers}
                  className="p-2 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 transition-colors"
                  title="Refresh member list"
                >
                  <RefreshCw size={14} className={isLoadingMembers ? 'animate-spin' : ''} />
                </button>
                {isAdmin ? (
                  <button
                    onClick={() => {
                      setInviteError(null);
                      setIsInviteModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-colors"
                  >
                    <UserPlus size={14} /> Invite Member
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                    <Shield size={12} /> Read-Only (Admin Managed)
                  </span>
                )}
              </div>
            </div>

            {/* Success Banner */}
            {actionSuccess && (
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-2">
                <CheckCircle2 size={14} /> {actionSuccess}
              </div>
            )}

            {/* Error Banner */}
            {membersError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle size={14} /> {membersError}
              </div>
            )}

            {/* Member List Table */}
            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 dark:bg-zinc-800/50 text-zinc-500 uppercase font-semibold text-[11px] border-b border-zinc-200 dark:border-zinc-800">
                  <tr>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Assigned Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Joined Date</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {isLoadingMembers && members.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 5 : 4} className="px-4 py-8 text-center text-zinc-500">
                        <RefreshCw size={16} className="animate-spin inline-block mr-2" /> Loading workspace members...
                      </td>
                    </tr>
                  ) : members.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 5 : 4} className="px-4 py-8 text-center text-zinc-500">
                        No members found in this organization.
                      </td>
                    </tr>
                  ) : (
                    members.map((m) => {
                      const memberInitials = m.user_full_name
                        ? m.user_full_name.split(' ').map((p) => p[0]).join('').toUpperCase().slice(0, 2)
                        : (m.user_email?.slice(0, 2).toUpperCase() || 'U');
                      const isSelf = user?.id === m.user_id;
                      const isPending = m.status === 'pending';

                      return (
                        <tr key={m.user_id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-800/30 transition-colors">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold text-xs flex-shrink-0">
                                {memberInitials}
                              </div>
                              <div className="min-w-0">
                                <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate flex items-center gap-1.5">
                                  {m.user_full_name || m.user_email?.split('@')[0] || 'User'}
                                  {isSelf && (
                                    <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                                      You
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                                  {m.user_email || 'No email registered'}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {isAdmin ? (
                              <select
                                value={m.role}
                                onChange={(e) => handleRoleChange(m.user_id, e.target.value)}
                                disabled={updatingUserId === m.user_id}
                                className="px-2 py-1 text-xs rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 capitalize outline-none focus:ring-1 focus:ring-indigo-500"
                              >
                                <option value="admin">Admin</option>
                                <option value="data_engineer">Data Engineer</option>
                                <option value="analyst">Analyst</option>
                                <option value="viewer">Viewer</option>
                              </select>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded text-[11px] font-medium capitalize bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                                {m.role.replace('_', ' ')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${
                                isPending
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isPending ? 'bg-amber-500' : 'bg-emerald-500'
                                }`}
                              />
                              {m.status || 'active'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-zinc-500 font-mono text-[11px]">
                            {m.created_at ? new Date(m.created_at).toLocaleDateString() : '—'}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-3 text-right">
                              <button
                                onClick={() => {
                                  setDeleteError(null);
                                  setMemberToDelete(m);
                                }}
                                className="p-1 text-zinc-400 hover:text-rose-500 transition-colors"
                                title="Remove member"
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: WORKSPACE API KEYS */}
      {activeTab === 'apikeys' && (
        <div className="space-y-6">
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Key size={18} className="text-indigo-500" /> Workspace API Keys
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Manage cryptographically secure keys for programmatic ingestion, automated CI/CD pipelines, and external observability agents.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={loadApiKeys}
                  disabled={isLoadingApiKeys}
                  className="p-2 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 transition-colors"
                  title="Refresh keys list"
                >
                  <RefreshCw size={14} className={isLoadingApiKeys ? 'animate-spin' : ''} />
                </button>
                {isAdmin ? (
                  <button
                    onClick={() => {
                      setCreateKeyError(null);
                      setIsCreateKeyModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-colors"
                  >
                    <Key size={14} /> Generate API Key
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                    <Shield size={12} /> Read-Only (Admin Managed)
                  </span>
                )}
              </div>
            </div>

            {/* Success Banner */}
            {actionSuccess && (
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-2">
                <CheckCircle2 size={14} /> {actionSuccess}
              </div>
            )}

            {/* Error Banner */}
            {apiKeysError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle size={14} /> {apiKeysError}
              </div>
            )}

            {/* API Keys Table */}
            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 dark:bg-zinc-800/50 text-zinc-500 uppercase font-semibold text-[11px] border-b border-zinc-200 dark:border-zinc-800">
                  <tr>
                    <th className="px-4 py-3">Key Name</th>
                    <th className="px-4 py-3">Prefix / Fingerprint</th>
                    <th className="px-4 py-3">Scopes</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Last Used</th>
                    <th className="px-4 py-3">Created</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {isLoadingApiKeys && apiKeys.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 7 : 6} className="px-4 py-8 text-center text-zinc-500">
                        <RefreshCw size={16} className="animate-spin inline-block mr-2" /> Loading workspace API keys...
                      </td>
                    </tr>
                  ) : apiKeys.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 7 : 6} className="px-4 py-8 text-center text-zinc-500">
                        No API keys generated yet. Click &quot;Generate API Key&quot; to issue your first programmatic credential.
                      </td>
                    </tr>
                  ) : (
                    apiKeys.map((k) => (
                      <tr key={k.id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-800/30 transition-colors">
                        <td className="px-4 py-3 font-semibold text-zinc-900 dark:text-zinc-100">
                          {k.name}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                          {k.key_prefix}••••••••
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {k.scopes.map((scope) => (
                              <span
                                key={scope}
                                className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
                              >
                                {scope}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${
                              k.is_active
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                k.is_active ? 'bg-emerald-500' : 'bg-rose-500'
                              }`}
                            />
                            {k.is_active ? 'Active' : 'Revoked'}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">
                          {k.last_used_at ? new Date(k.last_used_at).toLocaleDateString() : 'Never'}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">
                          {new Date(k.created_at).toLocaleDateString()}
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-3 text-right">
                            {k.is_active ? (
                              <button
                                onClick={() => {
                                  setRevokeKeyError(null);
                                  setKeyToRevoke(k);
                                }}
                                className="px-2 py-1 text-[11px] font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded transition-colors"
                              >
                                Revoke
                              </button>
                            ) : (
                              <span className="text-[11px] text-zinc-400 italic">Revoked</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Quick Integration Guidance */}
            <div className="p-3.5 rounded-lg bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-400 space-y-1.5">
              <div className="font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                <Info size={14} className="text-indigo-500" /> Authentication Header Usage
              </div>
              <p>
                Pass your workspace API key in either the <code className="font-mono text-indigo-500">X-API-Key</code> or <code className="font-mono text-indigo-500">Authorization: Bearer &lt;key&gt;</code> header:
              </p>
              <div className="font-mono text-[11px] bg-zinc-100 dark:bg-zinc-900 p-2 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300">
                curl -H &quot;X-API-Key: dp_live_...&quot; https://datapulse-ai-backend.onrender.com/api/v1/overview/summary
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: APPEARANCE */}
      {activeTab === 'appearance' && (
        <div className="space-y-6">
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-5">
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Interface Theme
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Choose your preferred styling mode. Preference is saved automatically in your browser.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg">
              {/* Dark Theme Card */}
              <div
                onClick={() => theme === 'light' && toggleTheme()}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  theme === 'dark'
                    ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-zinc-900'
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-950 opacity-80 hover:opacity-100'
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Moon size={18} className="text-indigo-400" />
                    <span className="font-semibold text-sm text-zinc-100">Dark Mode</span>
                  </div>
                  {theme === 'dark' && (
                    <span className="w-2 h-2 rounded-full bg-indigo-500" />
                  )}
                </div>
                <div className="h-16 rounded-lg bg-zinc-900 border border-zinc-800 p-2 flex flex-col justify-between">
                  <div className="w-16 h-2 bg-zinc-700 rounded" />
                  <div className="flex gap-1.5">
                    <div className="w-8 h-4 bg-zinc-800 rounded" />
                    <div className="w-12 h-4 bg-indigo-500/30 rounded" />
                  </div>
                </div>
              </div>

              {/* Light Theme Card */}
              <div
                onClick={() => theme === 'dark' && toggleTheme()}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  theme === 'light'
                    ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-zinc-50'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white opacity-80 hover:opacity-100'
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Sun size={18} className="text-amber-500" />
                    <span className="font-semibold text-sm text-zinc-900">Light Mode</span>
                  </div>
                  {theme === 'light' && (
                    <span className="w-2 h-2 rounded-full bg-indigo-500" />
                  )}
                </div>
                <div className="h-16 rounded-lg bg-zinc-100 border border-zinc-200 p-2 flex flex-col justify-between">
                  <div className="w-16 h-2 bg-zinc-300 rounded" />
                  <div className="flex gap-1.5">
                    <div className="w-8 h-4 bg-zinc-200 rounded" />
                    <div className="w-12 h-4 bg-indigo-500/30 rounded" />
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 text-xs text-zinc-500 dark:text-zinc-400">
              Active mode: <strong className="capitalize text-zinc-900 dark:text-zinc-100">{theme}</strong>
            </div>
          </div>

          {/* Persistent Workspace & Dashboard Preferences */}
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Database size={18} className="text-indigo-500" />
                  Cloud-Synchronized User Preferences
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  These settings are persisted in PostgreSQL per user and organization, automatically restoring across devices and logins.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 self-start sm:self-auto">
                <CheckCircle2 size={13} />
                PostgreSQL Synced
              </span>
            </div>

            {prefSavedMessage && (
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
                <Check size={14} /> {prefSavedMessage}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Default Dashboard View */}
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 space-y-2">
                <label className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Default Landing Dashboard
                </label>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Select which view opens automatically when you log into DataPulse AI.
                </p>
                <select
                  value={preferences?.default_dashboard_view || 'overview'}
                  onChange={(e) => handleUpdatePreference('default_dashboard_view', e.target.value)}
                  disabled={isSavingPref}
                  className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="overview">Executive Overview</option>
                  <option value="datasets">Datasets & Ingestion</option>
                  <option value="quality">Data Quality Profiler</option>
                  <option value="anomalies">Anomaly Detection Matrix</option>
                  <option value="pipelines">Live Streaming Pipelines</option>
                </select>
              </div>

              {/* Anomaly Detection Sensitivity */}
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 space-y-2">
                <label className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Anomaly Alert Threshold ({preferences?.anomaly_alert_threshold ?? 3.0}σ)
                </label>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Standard deviations (Z-score sigma) required to trigger statistical anomaly alerts.
                </p>
                <select
                  value={String(preferences?.anomaly_alert_threshold ?? 3.0)}
                  onChange={(e) => handleUpdatePreference('anomaly_alert_threshold', parseFloat(e.target.value))}
                  disabled={isSavingPref}
                  className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="2.0">2.0σ (High Sensitivity — More Outliers Flagged)</option>
                  <option value="2.5">2.5σ (Elevated Sensitivity)</option>
                  <option value="3.0">3.0σ (Standard 3-Sigma Rule — Recommended)</option>
                  <option value="3.5">3.5σ (Low Sensitivity — Extreme Outliers Only)</option>
                  <option value="4.0">4.0σ (Minimal Sensitivity — Critical Deviations)</option>
                </select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-6">
          <div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Alert Trigger Rules
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Configure automated notifications for anomaly detections and pipeline outages.
            </p>
          </div>

          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 space-y-4">
            {[
              {
                id: 'criticalAnomalies' as const,
                title: 'Critical Anomaly Outliers',
                desc: 'Instant alert when null rates or statistical deviation exceed 5-sigma bounds.',
              },
              {
                id: 'schemaDrift' as const,
                title: 'Schema Drift Detection',
                desc: 'Alert when column data types change or unexpected fields appear in upstream topics.',
              },
              {
                id: 'pipelineFailures' as const,
                title: 'Pipeline Execution Failures',
                desc: 'Dispatch incident notifications when scheduled ETL jobs crash or fail constraints.',
              },
              {
                id: 'slaBreach' as const,
                title: 'Data Freshness & SLA Breaches',
                desc: 'Alert when datasets have not received expected batch updates within SLA window.',
              },
              {
                id: 'weeklyDigest' as const,
                title: 'Weekly Observability Summary Digest',
                desc: 'Consolidated PDF health report emailed every Monday at 08:00 UTC.',
              },
            ].map((item) => (
              <div key={item.id} className="pt-4 flex items-center justify-between gap-4">
                <div>
                  <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {item.title}
                  </h4>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 max-w-xl">
                    {item.desc}
                  </p>
                </div>
                <button
                  onClick={() =>
                    setNotifications((prev) => ({
                      ...prev,
                      [item.id]: !prev[item.id],
                    }))
                  }
                  className={`w-11 h-6 rounded-full transition-colors relative flex items-center p-0.5 ${
                    notifications[item.id] ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <motion.div
                    animate={{ x: notifications[item.id] ? 20 : 2 }}
                    className="w-4 h-4 rounded-full bg-white shadow-sm"
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB CONTENT: INTEGRATIONS & ARCHITECTURE */}
      {activeTab === 'integrations' && (
        <div className="space-y-6">
          {/* Real Backend Service Health */}
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Activity size={18} className="text-indigo-500" />
                  Live Platform Infrastructure & Core Services
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Real-time connectivity and status of the DataPulse backend infrastructure, verified via live telemetry.
                </p>
              </div>
              <button
                onClick={loadHealthData}
                disabled={isLoadingHealth}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors self-start sm:self-auto"
              >
                <RefreshCw size={13} className={isLoadingHealth ? 'animate-spin' : ''} />
                Refresh Status
              </button>
            </div>

            {healthError && (
              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-600 dark:text-amber-400 flex items-center gap-2">
                <AlertTriangle size={15} />
                {healthError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {systemServices.map((service, idx) => {
                const IconComponent = service.icon;
                const isConnected = service.status === 'connected';
                const isFallback = service.status === 'fallback';

                return (
                  <div
                    key={idx}
                    className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                          <IconComponent size={18} />
                        </div>
                        <div>
                          <h4 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                            {service.name}
                          </h4>
                          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            {service.type}
                          </span>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold capitalize ${
                          isConnected
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : isFallback
                            ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-500'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isConnected
                              ? 'bg-emerald-500'
                              : isFallback
                              ? 'bg-amber-500'
                              : 'bg-zinc-400'
                          }`}
                        />
                        {service.status}
                      </span>
                    </div>

                    <div className="text-xs space-y-1">
                      <div className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                        {service.endpoint}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {service.detail}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
                      <span>Engine: <strong className="text-zinc-600 dark:text-zinc-300 font-medium">{service.dialect}</strong></span>
                      <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                        <CheckCircle2 size={12} /> Live
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Real Supported Data Ingestion Methods */}
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-4">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Info size={18} className="text-indigo-500" />
              Supported Data Ingestion Protocols
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              DataPulse AI actively ingests, profiles, and detects anomalies across the following verified channels:
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 space-y-2">
                <div className="flex items-center gap-2">
                  <Database size={16} className="text-indigo-500" />
                  <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">REST API Ingestion</h4>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Upload CSV, JSON, or Parquet datasets via authenticated multipart form-data or JSON payloads directly to <code className="text-indigo-500">/api/v1/datasets/upload</code>.
                </p>
                <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Status: Active</div>
              </div>

              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 space-y-2">
                <div className="flex items-center gap-2">
                  <Activity size={16} className="text-indigo-500" />
                  <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">WebSocket Streaming</h4>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Connect live streaming pipelines via bidirectional WebSockets at <code className="text-indigo-500">/ws/pipelines/&#123;id&#125;</code> for sub-second telemetry and alerts.
                </p>
                <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Status: Active</div>
              </div>

              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 space-y-2">
                <div className="flex items-center gap-2">
                  <ExternalLink size={16} className="text-indigo-500" />
                  <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Enterprise Connectors</h4>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Native Snowflake, Google BigQuery, and Apache Kafka connectors are scheduled for release under the Enterprise Data Connector SDK.
                </p>
                <div className="text-[11px] font-semibold text-zinc-400">Status: Roadmap / Enterprise SDK</div>
              </div>
            </div>
          </div>

          {/* Developer API Documentation & Postman Collection */}
          <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <FileCode size={18} className="text-indigo-500" />
                  Developer API Specifications & Postman Collection
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Official machine-readable specifications generated directly from runtime route schemas with documented authentication and zero leaked credentials.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">OpenAPI 3.1 Specification</span>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">JSON Spec</span>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Complete schema covering all dataset, anomaly, pipeline, report, auth, and preference endpoints with Bearer and X-API-Key security schemes.
                  </p>
                </div>
                <a
                  href={getOpenApiSpecUrl()}
                  download="datapulse_openapi_spec.json"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors"
                >
                  <Download size={13} />
                  Download OpenAPI 3.1 Spec
                </a>
              </div>

              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">Postman Collection v2.1.0</span>
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">Collection</span>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Ready-to-import Postman collection with organized folders, path parameters, and environment variable bindings (BASE_URL, ACCESS_TOKEN, API_KEY).
                  </p>
                </div>
                <a
                  href={getPostmanCollectionUrl()}
                  download="datapulse_postman_collection.json"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white dark:bg-zinc-800 dark:hover:bg-zinc-700 transition-colors"
                >
                  <Download size={13} />
                  Download Postman Collection
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Invite Member Modal */}
      <AnimatePresence>
        {isInviteModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl overflow-hidden p-6 space-y-4"
            >
              <div className="flex items-center justify-between pb-2 border-b border-zinc-200 dark:border-zinc-800">
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <UserPlus size={18} className="text-indigo-500" /> Invite Team Member
                </h3>
                <button
                  onClick={() => setIsInviteModalOpen(false)}
                  className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                >
                  <X size={18} />
                </button>
              </div>

              {inviteError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                  <AlertCircle size={14} /> {inviteError}
                </div>
              )}

              <form onSubmit={handleInvite} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="teammate@company.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Role & Permissions
                  </label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="admin">Admin — Full workspace control & team management</option>
                    <option value="data_engineer">Data Engineer — Pipeline config, schema & datasets</option>
                    <option value="analyst">Analyst — Run anomalies, quality reports & diagnostics</option>
                    <option value="viewer">Viewer — Read-only observability dashboards</option>
                  </select>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setIsInviteModalOpen(false)}
                    className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isInviting || !inviteEmail.trim()}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-medium inline-flex items-center gap-1.5"
                  >
                    {isInviting && <RefreshCw size={12} className="animate-spin" />}
                    {isInviting ? 'Inviting...' : 'Send Invitation'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Member Confirmation Modal */}
      <AnimatePresence>
        {memberToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center gap-3 text-rose-600">
                <div className="p-2 rounded-full bg-rose-500/10">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Remove Team Member?
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    This action will revoke access immediately.
                  </p>
                </div>
              </div>

              {deleteError && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 text-xs">
                  {deleteError}
                </div>
              )}

              <p className="text-zinc-600 dark:text-zinc-400">
                Are you sure you want to remove <strong className="text-zinc-900 dark:text-zinc-100">{memberToDelete.user_email || memberToDelete.user_id}</strong> from {activeOrg?.name || 'this workspace'}?
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMemberToDelete(null)}
                  disabled={isDeleting}
                  className="px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDeleteMember}
                  disabled={isDeleting}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-medium inline-flex items-center gap-1.5"
                >
                  {isDeleting && <RefreshCw size={12} className="animate-spin" />}
                  {isDeleting ? 'Removing...' : 'Confirm Remove'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Generate API Key Modal */}
      <AnimatePresence>
        {isCreateKeyModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl overflow-hidden p-6 space-y-4"
            >
              <div className="flex items-center justify-between pb-2 border-b border-zinc-200 dark:border-zinc-800">
                <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Key size={18} className="text-indigo-500" /> Issue Workspace API Key
                </h3>
                <button
                  onClick={() => setIsCreateKeyModalOpen(false)}
                  className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                >
                  <X size={18} />
                </button>
              </div>

              {createKeyError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                  <AlertCircle size={14} /> {createKeyError}
                </div>
              )}

              <form onSubmit={handleCreateApiKey} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Key Description / Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Production Ingestion Agent"
                    value={keyNameInput}
                    onChange={(e) => setKeyNameInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Permission Scopes
                  </label>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {[
                      { id: 'read', label: 'Read (Datasets & Metrics)' },
                      { id: 'write', label: 'Write (Upload & Profiling)' },
                      { id: 'ingest', label: 'Ingest (Streaming Telemetry)' },
                      { id: 'admin', label: 'Admin (Full Workspace)' },
                    ].map((scope) => {
                      const isChecked = keyScopesInput.includes(scope.id);
                      return (
                        <label
                          key={scope.id}
                          className="flex items-center gap-2 p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-800/40 cursor-pointer text-zinc-700 dark:text-zinc-300"
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setKeyScopesInput([...keyScopesInput, scope.id]);
                              } else {
                                setKeyScopesInput(keyScopesInput.filter((s) => s !== scope.id));
                              }
                            }}
                            className="rounded text-indigo-600 focus:ring-indigo-500"
                          />
                          <span className="text-[11px] font-medium">{scope.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Expiration Period
                  </label>
                  <select
                    value={keyExpiryDays}
                    onChange={(e) => setKeyExpiryDays(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value={30}>30 Days</option>
                    <option value={90}>90 Days (Recommended)</option>
                    <option value={365}>1 Year</option>
                    <option value="">Never Expire</option>
                  </select>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setIsCreateKeyModalOpen(false)}
                    className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isCreatingKey || !keyNameInput.trim()}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-medium inline-flex items-center gap-1.5"
                  >
                    {isCreatingKey && <RefreshCw size={12} className="animate-spin" />}
                    {isCreatingKey ? 'Generating...' : 'Generate Secret Key'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Secret Key Revealed Modal (Displayed Strictly Once) */}
      <AnimatePresence>
        {createdKeyData && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center gap-3 text-emerald-600">
                <div className="p-2 rounded-full bg-emerald-500/10">
                  <CheckCircle2 size={22} />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Workspace API Key Generated
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    Copy your plaintext key now. For security, it will never be displayed again.
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
                <AlertTriangle size={16} className="flex-shrink-0" />
                <span>
                  Treat this key like a root password. Anyone with this key can authenticate programmatic requests to your workspace.
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-zinc-500 uppercase mb-1">
                  Plaintext API Key ({createdKeyData.name})
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={createdKeyData.plaintext_key}
                    className="font-mono text-xs w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-indigo-600 dark:text-indigo-400 font-bold outline-none select-all"
                  />
                  <button
                    onClick={copyPlaintextKey}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors inline-flex items-center gap-1.5 flex-shrink-0"
                  >
                    {copiedRawKey ? <Check size={14} className="text-white" /> : <Copy size={14} />}
                    {copiedRawKey ? 'Copied' : 'Copy Key'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setCreatedKeyData(null)}
                  className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 font-semibold text-xs"
                >
                  I Have Stored This Key Safely
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Revoke API Key Modal */}
      <AnimatePresence>
        {keyToRevoke && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center gap-3 text-rose-600">
                <div className="p-2 rounded-full bg-rose-500/10">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Revoke Workspace API Key?
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    This action is permanent and cannot be undone.
                  </p>
                </div>
              </div>

              {revokeKeyError && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 text-xs">
                  {revokeKeyError}
                </div>
              )}

              <p className="text-zinc-600 dark:text-zinc-400">
                Are you sure you want to revoke <strong className="text-zinc-900 dark:text-zinc-100">&quot;{keyToRevoke.name}&quot;</strong> ({keyToRevoke.key_prefix}••••••••)? Any client or integration relying on this key will be rejected immediately.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setKeyToRevoke(null)}
                  disabled={isRevokingKey}
                  className="px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRevokeApiKey}
                  disabled={isRevokingKey}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-medium inline-flex items-center gap-1.5"
                >
                  {isRevokingKey && <RefreshCw size={12} className="animate-spin" />}
                  {isRevokingKey ? 'Revoking...' : 'Confirm Revoke'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
