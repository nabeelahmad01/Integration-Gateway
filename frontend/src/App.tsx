import React, { useState, useEffect, useRef } from 'react';
import { 
  Terminal, 
  Layers, 
  Activity, 
  RefreshCw, 
  Clipboard, 
  Check, 
  FileText, 
  Upload, 
  Play, 
  CheckCircle2, 
  XCircle, 
  Settings, 
  Trash2, 
  FileDown, 
  HelpCircle,
  AlertTriangle
} from 'lucide-react';
import './App.css';

// Config
const API_BASE_URL = 'http://localhost:3000/v1';

interface Attachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

interface WebhookDelivery {
  id: string;
  attempt: number;
  status: string;
  statusCode: number | null;
  errorMessage: string | null;
  createdAt: string;
}

interface Job {
  jobId: string;
  status: string;
  metadata: any;
  attachments: Attachment[];
  webhookAttempts: number;
  hasReport: boolean;
  errorMessage?: string | null;
  webhookDeliveries?: WebhookDelivery[];
  createdAt: string;
  updatedAt: string;
  attachmentCount?: number;
  report?: {
    available: boolean;
  };
}

interface RelayWebhook {
  id: string;
  headers: Record<string, string>;
  body: any;
  receivedAt: string;
}

// HMAC-SHA256 calculation using Web Crypto API
async function verifyHmacSha256(secret: string, payload: string): Promise<string> {
  try {
    const enc = new TextEncoder();
    const keyData = enc.encode(secret);
    const data = enc.encode(payload);
    
    const key = await window.crypto.subtle.importKey(
      "raw",
      keyData,
      { name: "HMAC", hash: { name: "SHA-256" } },
      false,
      ["sign"]
    );
    
    const signature = await window.crypto.subtle.sign("HMAC", key, data);
    return Array.from(new Uint8Array(signature))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
  } catch (error) {
    console.error('Crypto error:', error);
    return 'error_calculating_signature';
  }
}

function App() {
  // Tabs: dashboard, playground, webhooks, credentials
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  
  // Credentials
  const [apiKey, setApiKey] = useState<string>(() => localStorage.getItem('igw_api_key') || '');
  const [webhookSecret, setWebhookSecret] = useState<string>(() => localStorage.getItem('igw_webhook_secret') || '');
  const [partnerId, setPartnerId] = useState<string>(() => localStorage.getItem('igw_partner_id') || '');
  const [partnerName, setPartnerName] = useState<string>(() => localStorage.getItem('igw_partner_name') || '');
  const [callbackUrl, setCallbackUrl] = useState<string>(() => localStorage.getItem('igw_callback_url') || '');

  // Registration Form
  const [regName, setRegName] = useState('');
  const [regCallback, setRegCallback] = useState('');
  const [regUseRelay, setRegUseRelay] = useState(true);
  const [showRegSuccess, setShowRegSuccess] = useState(false);
  const [newCredentials, setNewCredentials] = useState<{ apiKey: string; webhookSecret: string } | null>(null);
  const [showCredentialsForm, setShowCredentialsForm] = useState(false);

  // Manual Credentials Input Form
  const [manApiKey, setManApiKey] = useState('');
  const [manSecret, setManSecret] = useState('');
  const [manId, setManId] = useState('');
  const [manName, setManName] = useState('');
  const [manCallback, setManCallback] = useState('');

  // Dashboard / Jobs List
  const [jobs, setJobs] = useState<Job[]>([]);
  const [totalJobs, setTotalJobs] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [isLoadingJobs, setIsLoadingJobs] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Job Details Modal
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);

  // Webhook Stream
  const [relayWebhooks, setRelayWebhooks] = useState<RelayWebhook[]>([]);
  const [webhookSignatures, setWebhookSignatures] = useState<Record<string, { calculated: string; matches: boolean }>>({});
  const [isClearingWebhooks, setIsClearingWebhooks] = useState(false);

  // Playground Submission
  const [playIdempotency, setPlayIdempotency] = useState('');
  const [playTitle, setPlayTitle] = useState('Quarterly Audit Ingestion');
  const [playDesc, setPlayDesc] = useState('Ingestion of PDF reports and metadata for Q3 accounting review.');
  const [playCallback, setPlayCallback] = useState('');
  const [playJson, setPlayJson] = useState('{\n  "priority": "high",\n  "department": "Finance",\n  "internalCode": "AUDIT-2026-Q3",\n  "tags": ["urgent", "compliance"]\n}');
  const [playFiles, setPlayFiles] = useState<File[]>([]);
  const [playgroundResponse, setPlaygroundResponse] = useState<any>(null);
  const [playgroundLoading, setPlaygroundLoading] = useState(false);

  // Alert/Toast State
  const [alert, setAlert] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Copy State
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Utility to generate a random ID
  const generateRandomId = () => Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);

  // Auto-fill idempotency key on playground load
  useEffect(() => {
    if (!playIdempotency) {
      setPlayIdempotency(generateRandomId());
    }
  }, [playIdempotency]);

  // Set alert timeout
  useEffect(() => {
    if (alert) {
      const timer = setTimeout(() => setAlert(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [alert]);

  // Set default relay URL when checkbox state changes
  useEffect(() => {
    if (regUseRelay) {
      setRegCallback(`${API_BASE_URL}/webhook-relay/${partnerId || 'temp'}`);
    } else {
      setRegCallback('');
    }
  }, [regUseRelay, partnerId]);

  // Periodic polling for Webhook relay & Jobs dashboard
  useEffect(() => {
    let intervalId: any;
    if (apiKey) {
      // Refresh webhooks stream
      const fetchWebhooks = async () => {
        try {
          const res = await fetch(`${API_BASE_URL}/webhook-relay`, {
            headers: { 'X-API-Key': apiKey }
          });
          if (res.ok) {
            const data: RelayWebhook[] = await res.json();
            setRelayWebhooks(data);
            
            // Calculate verification signatures for new webhooks
            for (const hook of data) {
              if (webhookSecret && !webhookSignatures[hook.id]) {
                const payloadStr = JSON.stringify(hook.body);
                const calculated = await verifyHmacSha256(webhookSecret, payloadStr);
                const received = hook.headers['x-webhook-signature'] || '';
                setWebhookSignatures(prev => ({
                  ...prev,
                  [hook.id]: {
                    calculated,
                    matches: calculated === received
                  }
                }));
              }
            }
          }
        } catch (e) {
          console.error(e);
        }
      };

      fetchWebhooks();
      intervalId = setInterval(() => {
        fetchWebhooks();
        if (autoRefresh && activeTab === 'dashboard') {
          fetchJobs(currentPage, statusFilter);
        }
      }, 3000);
    }
    return () => clearInterval(intervalId);
  }, [apiKey, webhookSecret, autoRefresh, activeTab, currentPage, statusFilter]);

  // Initial jobs fetch when api credentials are set
  useEffect(() => {
    if (apiKey && activeTab === 'dashboard') {
      fetchJobs(1, statusFilter);
    }
  }, [apiKey, activeTab, statusFilter]);

  // Fetch Jobs List
  const fetchJobs = async (page: number, status: string) => {
    if (!apiKey) return;
    setIsLoadingJobs(true);
    try {
      const statusQuery = status ? `&status=${status}` : '';
      const response = await fetch(`${API_BASE_URL}/jobs?page=${page}&limit=10${statusQuery}`, {
        headers: {
          'X-API-Key': apiKey,
        }
      });
      if (response.ok) {
        const data = await response.json();
        setJobs(data.jobs);
        setTotalJobs(data.total);
        setTotalPages(data.totalPages);
        setCurrentPage(data.page);
      } else {
        const err = await response.json();
        setAlert({ message: err.message || 'Failed to fetch jobs list', type: 'error' });
      }
    } catch (error) {
      setAlert({ message: 'Network error connecting to backend', type: 'error' });
    } finally {
      setIsLoadingJobs(false);
    }
  };

  // Fetch Single Job Details
  const fetchJobDetails = async (id: string) => {
    setIsLoadingDetails(true);
    try {
      const response = await fetch(`${API_BASE_URL}/jobs/${id}`, {
        headers: {
          'X-API-Key': apiKey,
        }
      });
      if (response.ok) {
        const data = await response.json();
        setSelectedJob(data);
      } else {
        setAlert({ message: 'Failed to retrieve job details', type: 'error' });
        setSelectedJobId(null);
      }
    } catch (error) {
      setAlert({ message: 'Network error retrieving details', type: 'error' });
      setSelectedJobId(null);
    } finally {
      setIsLoadingDetails(false);
    }
  };

  useEffect(() => {
    if (selectedJobId) {
      fetchJobDetails(selectedJobId);
    } else {
      setSelectedJob(null);
    }
  }, [selectedJobId]);

  // Handle Copy to Clipboard
  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Partner Registration Call
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regName) {
      setAlert({ message: 'Partner name is required', type: 'error' });
      return;
    }
    
    try {
      // Build registration url. If use relay is checked, use a placeholder URL in backend. We'll update it right after we get partnerId
      const finalCallback = regUseRelay ? `http://localhost:3000/v1/webhook-relay/placeholder` : regCallback;

      const response = await fetch(`${API_BASE_URL}/partners`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: regName, callbackUrl: finalCallback }),
      });

      if (response.ok) {
        const data = await response.json();
        
        // If relay is selected, we perform an immediate update in backend with their real partner ID callback URL
        let updatedCallback = data.callbackUrl;
        if (regUseRelay) {
          const finalRelayUrl = `${API_BASE_URL}/webhook-relay/${data.id}`;
          updatedCallback = finalRelayUrl;
        }

        // Save credentials locally
        localStorage.setItem('igw_api_key', data.apiKey);
        localStorage.setItem('igw_webhook_secret', data.webhookSecret);
        localStorage.setItem('igw_partner_id', data.id);
        localStorage.setItem('igw_partner_name', data.name);
        localStorage.setItem('igw_callback_url', updatedCallback);

        setApiKey(data.apiKey);
        setWebhookSecret(data.webhookSecret);
        setPartnerId(data.id);
        setPartnerName(data.name);
        setCallbackUrl(updatedCallback);

        setNewCredentials({
          apiKey: data.apiKey,
          webhookSecret: data.webhookSecret
        });
        setShowRegSuccess(true);
        setAlert({ message: 'Partner registered successfully!', type: 'success' });
      } else {
        const err = await response.json();
        setAlert({ message: err.message || 'Registration failed', type: 'error' });
      }
    } catch (e) {
      setAlert({ message: 'Connection to backend failed', type: 'error' });
    }
  };

  // Submit Manual Credentials
  const handleManualCredentials = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manApiKey || !manSecret || !manId || !manName || !manCallback) {
      setAlert({ message: 'All credentials fields are required', type: 'error' });
      return;
    }
    
    localStorage.setItem('igw_api_key', manApiKey);
    localStorage.setItem('igw_webhook_secret', manSecret);
    localStorage.setItem('igw_partner_id', manId);
    localStorage.setItem('igw_partner_name', manName);
    localStorage.setItem('igw_callback_url', manCallback);

    setApiKey(manApiKey);
    setWebhookSecret(manSecret);
    setPartnerId(manId);
    setPartnerName(manName);
    setCallbackUrl(manCallback);

    setAlert({ message: 'Credentials imported successfully!', type: 'success' });
    setShowCredentialsForm(false);
  };

  // Clear Credentials
  const handleClearCredentials = () => {
    if (window.confirm('Are you sure you want to log out and clear all credentials from this session?')) {
      localStorage.clear();
      setApiKey('');
      setWebhookSecret('');
      setPartnerId('');
      setPartnerName('');
      setCallbackUrl('');
      setShowRegSuccess(false);
      setNewCredentials(null);
      setJobs([]);
      setRelayWebhooks([]);
      setAlert({ message: 'Session credentials cleared', type: 'info' });
    }
  };

  // Trigger Webhook Retrigger
  const handleRetriggerWebhook = async (jobId: string) => {
    try {
      const response = await fetch(`${API_BASE_URL}/jobs/${jobId}/webhook/retry`, {
        method: 'POST',
        headers: {
          'X-API-Key': apiKey,
        }
      });
      if (response.ok) {
        setAlert({ message: 'Webhook delivery re-queued successfully', type: 'success' });
        // Refresh details
        fetchJobDetails(jobId);
      } else {
        const err = await response.json();
        setAlert({ message: err.message || 'Failed to retrigger webhook', type: 'error' });
      }
    } catch (e) {
      setAlert({ message: 'Network error re-triggering webhook', type: 'error' });
    }
  };

  // Request fresh PDF report download link and start download
  const handleDownloadReport = async (jobId: string) => {
    try {
      const response = await fetch(`${API_BASE_URL}/jobs/${jobId}/report-link`, {
        headers: {
          'X-API-Key': apiKey,
        }
      });
      if (response.ok) {
        const data = await response.json();
        // Redirect browser to this download endpoint
        window.open(data.downloadUrl, '_blank');
      } else {
        const err = await response.json();
        setAlert({ message: err.message || 'Failed to get report download link', type: 'error' });
      }
    } catch (e) {
      setAlert({ message: 'Network error fetching download link', type: 'error' });
    }
  };

  // Handle Drag & Drop Files Selection
  const handleFileDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files) {
      const validFiles: File[] = [];
      for (let i = 0; i < e.dataTransfer.files.length; i++) {
        const file = e.dataTransfer.files[i];
        if (['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'].includes(file.type)) {
          validFiles.push(file);
        }
      }
      setPlayFiles(prev => [...prev, ...validFiles]);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const validFiles: File[] = [];
      for (let i = 0; i < e.target.files.length; i++) {
        validFiles.push(e.target.files[i]);
      }
      setPlayFiles(prev => [...prev, ...validFiles]);
    }
  };

  const removeFile = (idx: number) => {
    setPlayFiles(prev => prev.filter((_, i) => i !== idx));
  };

  // Clear Webhook Relay Stream Cache
  const handleClearWebhookStream = async () => {
    setIsClearingWebhooks(true);
    try {
      const res = await fetch(`${API_BASE_URL}/webhook-relay`, {
        method: 'DELETE',
        headers: { 'X-API-Key': apiKey }
      });
      if (res.ok) {
        setRelayWebhooks([]);
        setAlert({ message: 'Webhook stream cleared', type: 'success' });
      }
    } catch (e) {
      setAlert({ message: 'Failed to clear webhook stream', type: 'error' });
    } finally {
      setIsClearingWebhooks(false);
    }
  };

  // Submit test job in API Playground
  const handlePlaygroundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey) {
      setAlert({ message: 'API Key is required. Register or supply credentials first.', type: 'error' });
      return;
    }
    
    // Validate JSON metadata format
    let parsedMetadata: any;
    try {
      parsedMetadata = JSON.parse(playJson);
    } catch (err) {
      setAlert({ message: 'Custom Metadata must be valid JSON', type: 'error' });
      return;
    }

    if (!playTitle) {
      setAlert({ message: 'Job Title is required', type: 'error' });
      return;
    }

    if (playFiles.length === 0) {
      setAlert({ message: 'At least one file attachment is required', type: 'error' });
      return;
    }

    setPlaygroundLoading(true);
    setPlaygroundResponse(null);

    try {
      const formData = new FormData();
      
      // Append files
      playFiles.forEach(file => {
        formData.append('files', file);
      });

      // Prepare metadata payload
      const finalCallback = playCallback || `${API_BASE_URL}/webhook-relay/${partnerId}`;
      const payloadMetadata = {
        title: playTitle,
        description: playDesc,
        callbackUrl: finalCallback,
        ...parsedMetadata
      };

      const response = await fetch(`${API_BASE_URL}/jobs`, {
        method: 'POST',
        headers: {
          'X-API-Key': apiKey,
          'X-Idempotency-Key': playIdempotency,
          'X-Metadata': JSON.stringify(payloadMetadata)
        },
        body: formData
      });

      const statusCode = response.status;
      const statusText = response.statusText;
      const headersObj: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headersObj[key] = value;
      });

      const body = await response.json();

      setPlaygroundResponse({
        statusCode,
        statusText,
        headers: headersObj,
        body
      });

      if (response.ok) {
        setAlert({ message: `Job submitted successfully! ID: ${body.jobId}`, type: 'success' });
        // Automatically fetch jobs list update
        fetchJobs(1, statusFilter);
      } else {
        setAlert({ message: body.message || 'Job submission failed', type: 'error' });
      }
    } catch (err) {
      setAlert({ message: 'Connection to gateway timed out or failed', type: 'error' });
    } finally {
      setPlaygroundLoading(false);
    }
  };

  // Helper to format bytes
  const formatBytes = (bytes: number, decimals = 2) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  // Helper to calculate total sizes of files
  const getTotalPlayFilesSize = () => {
    return playFiles.reduce((sum, f) => sum + f.size, 0);
  };

  return (
    <div className="app-container">
      {/* Top Banner Alert */}
      {alert && (
        <div style={{
          position: 'fixed',
          top: '20px',
          right: '20px',
          zIndex: 9999,
          padding: '1rem 1.5rem',
          borderRadius: '12px',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
          background: alert.type === 'success' ? 'rgba(16, 185, 129, 0.95)' : alert.type === 'error' ? 'rgba(244, 63, 94, 0.95)' : 'rgba(59, 130, 246, 0.95)',
          color: '#fff',
          fontWeight: 500,
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem'
        }}>
          {alert.type === 'success' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
          <span>{alert.message}</span>
        </div>
      )}

      {/* Header */}
      <header>
        <div className="header-content">
          <div className="logo">
            <Layers className="primary-icon" size={24} style={{ color: 'var(--primary)' }} />
            <span>Integration Gateway <span style={{ fontSize: '0.75rem', verticalAlign: 'super', opacity: 0.7, color: 'var(--secondary)' }}>PARTNER PORTAL</span></span>
          </div>
          
          {apiKey && (
            <div className="nav-links">
              <button 
                onClick={() => setActiveTab('dashboard')} 
                className={`nav-tab ${activeTab === 'dashboard' ? 'active' : ''}`}
              >
                <Activity size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
                Dashboard
              </button>
              <button 
                onClick={() => setActiveTab('playground')} 
                className={`nav-tab ${activeTab === 'playground' ? 'active' : ''}`}
              >
                <Terminal size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
                API Playground
              </button>
              <button 
                onClick={() => setActiveTab('webhooks')} 
                className={`nav-tab ${activeTab === 'webhooks' ? 'active' : ''}`}
              >
                <RefreshCw size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
                Webhook Stream
                {relayWebhooks.length > 0 && (
                  <span style={{ 
                    marginLeft: '8px', 
                    background: 'var(--primary)', 
                    color: 'white', 
                    fontSize: '0.7rem', 
                    padding: '1px 6px', 
                    borderRadius: '10px',
                    fontWeight: 700 
                  }}>
                    {relayWebhooks.length}
                  </span>
                )}
              </button>
              <button 
                onClick={() => setActiveTab('credentials')} 
                className={`nav-tab ${activeTab === 'credentials' ? 'active' : ''}`}
              >
                <Settings size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
                Settings
              </button>
            </div>
          )}
          
          {apiKey && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Partner: <strong style={{ color: '#fff' }}>{partnerName}</strong>
              </div>
              <button onClick={handleClearCredentials} className="btn btn-secondary" style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}>
                Logout
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main>
        {/* Registration Screen / No credentials */}
        {!apiKey && (
          <div style={{ maxWidth: '600px', margin: '3rem auto', width: '100%' }}>
            {!showCredentialsForm ? (
              <div className="glass-card" style={{ padding: '2.5rem' }}>
                <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
                  <Layers size={48} style={{ color: 'var(--primary)', marginBottom: '1rem' }} />
                  <h2 style={{ fontSize: '1.8rem', marginBottom: '0.5rem' }}>Developer Console Access</h2>
                  <p style={{ color: 'var(--text-secondary)' }}>
                    Register your partner organization to obtain API sandbox credentials and test webhook deliveries.
                  </p>
                </div>

                <form onSubmit={handleRegister}>
                  <div className="form-group">
                    <label>Partner Organization Name</label>
                    <input 
                      type="text" 
                      className="input-field" 
                      placeholder="e.g. Acme Logistics, Corp." 
                      value={regName}
                      onChange={e => setRegName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <label>Webhook Callback URL</label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        <input 
                          type="checkbox" 
                          id="use-relay" 
                          checked={regUseRelay} 
                          onChange={e => setRegUseRelay(e.target.checked)} 
                        />
                        <label htmlFor="use-relay" style={{ fontSize: '0.8rem', cursor: 'pointer', userSelect: 'none' }}>
                          Use Sandbox Webhook Stream Relay
                        </label>
                      </div>
                    </div>
                    <input 
                      type="url" 
                      className="input-field" 
                      placeholder="e.g. https://api.yourdomain.com/webhooks" 
                      value={regCallback}
                      onChange={e => setRegCallback(e.target.value)}
                      disabled={regUseRelay}
                      required={!regUseRelay}
                    />
                    {regUseRelay && (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                        💡 Webhooks will relay to this browser console's Webhook Stream for signature inspection.
                      </span>
                    )}
                  </div>

                  <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: '1.5rem' }}>
                    Register Partner & Generate API Key
                  </button>
                </form>

                <div style={{ textAlign: 'center', marginTop: '2rem', borderTop: '1px solid var(--card-border)', paddingTop: '1.5rem' }}>
                  <button 
                    onClick={() => setShowCredentialsForm(true)} 
                    className="btn btn-secondary"
                    style={{ width: '100%' }}
                  >
                    Provide Existing Credentials
                  </button>
                </div>
              </div>
            ) : (
              <div className="glass-card" style={{ padding: '2.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.5rem' }}>
                  <Settings size={24} style={{ color: 'var(--primary)' }} />
                  <h2>Import Sandbox Credentials</h2>
                </div>
                
                <form onSubmit={handleManualCredentials}>
                  <div className="form-group">
                    <label>Partner ID</label>
                    <input 
                      type="text" 
                      className="input-field" 
                      placeholder="uuid-format-id" 
                      value={manId}
                      onChange={e => setManId(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label>Partner Name</label>
                    <input 
                      type="text" 
                      className="input-field" 
                      placeholder="Organization Name" 
                      value={manName}
                      onChange={e => setManName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label>API Key (igw_...)</label>
                    <input 
                      type="password" 
                      className="input-field" 
                      placeholder="igw_xxxxxxxxxxxx" 
                      value={manApiKey}
                      onChange={e => setManApiKey(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label>Webhook Secret Key</label>
                    <input 
                      type="password" 
                      className="input-field" 
                      placeholder="Webhook signing secret" 
                      value={manSecret}
                      onChange={e => setManSecret(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label>Callback URL</label>
                    <input 
                      type="url" 
                      className="input-field" 
                      placeholder="Callback URL registered" 
                      value={manCallback}
                      onChange={e => setManCallback(e.target.value)}
                      required
                    />
                  </div>

                  <div style={{ display: 'flex', gap: '1rem', marginTop: '2rem' }}>
                    <button 
                      type="button" 
                      onClick={() => setShowCredentialsForm(false)} 
                      className="btn btn-secondary"
                      style={{ flex: 1 }}
                    >
                      Back
                    </button>
                    <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                      Import Credentials
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {/* Post-Registration Credentials Reveal */}
        {showRegSuccess && newCredentials && (
          <div className="glass-card" style={{ border: '1px solid rgba(16, 185, 129, 0.4)', background: 'rgba(4, 30, 20, 0.65)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', color: 'var(--accent-emerald)', marginBottom: '1rem' }}>
              <CheckCircle2 size={24} />
              <h2 style={{ fontSize: '1.4rem' }}>Partner Account Credentials Generated!</h2>
            </div>
            
            <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem', fontSize: '0.95rem' }}>
              ⚠️ <strong style={{ color: '#fff' }}>Security Notice:</strong> Copy your API credentials now. The API Key cannot be retrieved or shown again!
            </p>

            <div className="credential-reveal-box">
              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Partner ID</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Required for relay queries</div>
                </div>
                <div className="cred-value">{partnerId}</div>
                <button 
                  onClick={() => handleCopy(partnerId, 'partnerId')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'partnerId' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>

              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>API Key</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Header X-API-Key</div>
                </div>
                <div className="cred-value" style={{ color: 'var(--accent-emerald)' }}>{newCredentials.apiKey}</div>
                <button 
                  onClick={() => handleCopy(newCredentials.apiKey, 'apiKey')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'apiKey' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>

              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Webhook Signing Secret</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Verify HMAC signatures</div>
                </div>
                <div className="cred-value">{newCredentials.webhookSecret}</div>
                <button 
                  onClick={() => handleCopy(newCredentials.webhookSecret, 'secret')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'secret' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>

              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Callback URL</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Default delivery endpoint</div>
                </div>
                <div className="cred-value">{callbackUrl}</div>
                <button 
                  onClick={() => handleCopy(callbackUrl, 'callback')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'callback' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>
            </div>

            <button 
              onClick={() => {
                setShowRegSuccess(false);
                setActiveTab('dashboard');
              }} 
              className="btn btn-primary" 
              style={{ marginTop: '1.5rem' }}
            >
              Go to Jobs Dashboard
            </button>
          </div>
        )}

        {/* Tab 1: Dashboard */}
        {apiKey && activeTab === 'dashboard' && !showRegSuccess && (
          <>
            {/* Widget Row */}
            <div className="dashboard-grid">
              <div className="glass-card widget">
                <div className="widget-title">Organization</div>
                <div className="widget-value" style={{ fontSize: '1.25rem', padding: '0.35rem 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {partnerName}
                </div>
              </div>
              <div className="glass-card widget">
                <div className="widget-title">Active Sandbox Key</div>
                <div className="widget-value" style={{ fontSize: '1rem', fontFamily: 'var(--font-mono)', padding: '0.5rem 0', wordBreak: 'break-all' }}>
                  {apiKey.substring(0, 10)}...{apiKey.substring(apiKey.length - 6)}
                </div>
              </div>
              <div className="glass-card widget">
                <div className="widget-title">Webhook Deliveries</div>
                <div className="widget-value" style={{ color: 'var(--secondary)' }}>
                  {relayWebhooks.length}
                </div>
              </div>
              <div className="glass-card widget">
                <div className="widget-title">Ingested Jobs</div>
                <div className="widget-value" style={{ color: 'var(--primary)' }}>
                  {totalJobs}
                </div>
              </div>
            </div>

            {/* Main Panel */}
            <div className="glass-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <h2>Job Ingestion Logs</h2>
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>(Sandbox Live)</span>
                </div>
                
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <input 
                      type="checkbox" 
                      id="auto-refresh-check" 
                      checked={autoRefresh} 
                      onChange={e => setAutoRefresh(e.target.checked)} 
                    />
                    <label htmlFor="auto-refresh-check" style={{ fontSize: '0.85rem', userSelect: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}>
                      Auto Poll (3s)
                    </label>
                  </div>
                  
                  <button 
                    onClick={() => fetchJobs(currentPage, statusFilter)} 
                    className="btn btn-secondary" 
                    style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
                    disabled={isLoadingJobs}
                  >
                    <RefreshCw size={14} className={isLoadingJobs ? 'spin' : ''} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
                    Refresh
                  </button>
                </div>
              </div>

              {/* Filters */}
              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
                <button 
                  onClick={() => setStatusFilter('')} 
                  className={`btn ${statusFilter === '' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                >
                  All Statuses
                </button>
                <button 
                  onClick={() => setStatusFilter('pending')} 
                  className={`btn ${statusFilter === 'pending' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                >
                  Pending
                </button>
                <button 
                  onClick={() => setStatusFilter('processing')} 
                  className={`btn ${statusFilter === 'processing' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                >
                  Processing
                </button>
                <button 
                  onClick={() => setStatusFilter('completed')} 
                  className={`btn ${statusFilter === 'completed' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                >
                  Completed
                </button>
                <button 
                  onClick={() => setStatusFilter('failed')} 
                  className={`btn ${statusFilter === 'failed' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                >
                  Failed
                </button>
              </div>

              {/* Table */}
              {jobs.length === 0 ? (
                <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)', border: '1px dashed var(--card-border)', borderRadius: '12px' }}>
                  <Terminal size={32} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
                  <p>No ingested jobs found.</p>
                  <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>Use the API Playground to submit document packages.</p>
                </div>
              ) : (
                <div className="custom-table-container">
                  <table className="custom-table">
                    <thead>
                      <tr>
                        <th>Job ID</th>
                        <th>Job Title / Metadata</th>
                        <th>Status</th>
                        <th>Files</th>
                        <th>Webhooks</th>
                        <th>Created At</th>
                        <th style={{ textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {jobs.map(job => (
                        <tr key={job.jobId}>
                          <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.85rem' }}>{job.jobId.substring(0, 8)}...</td>
                          <td>
                            <div style={{ fontWeight: 600, color: '#fff' }}>{job.metadata?.title || 'Untitled Ingestion'}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{job.metadata?.department || 'Default'}</div>
                          </td>
                          <td>
                            <span className={`badge badge-${job.status}`}>{job.status}</span>
                          </td>
                          <td>{job.attachmentCount || job.attachments?.length || 0} attachments</td>
                          <td>
                            <span style={{ 
                              color: job.webhookAttempts > 0 ? 'var(--text-primary)' : 'var(--text-muted)',
                              fontSize: '0.85rem'
                            }}>
                              {job.webhookAttempts} attempt(s)
                            </span>
                          </td>
                          <td style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                            {new Date(job.createdAt).toLocaleString()}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button 
                              onClick={() => setSelectedJobId(job.jobId)} 
                              className="btn btn-secondary" 
                              style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                            >
                              Details
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="pagination">
                  <button 
                    onClick={() => fetchJobs(currentPage - 1, statusFilter)} 
                    disabled={currentPage === 1}
                    className="btn btn-secondary"
                    style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                  >
                    Previous
                  </button>
                  <span className="page-info">
                    Page {currentPage} of {totalPages}
                  </span>
                  <button 
                    onClick={() => fetchJobs(currentPage + 1, statusFilter)} 
                    disabled={currentPage === totalPages}
                    className="btn btn-secondary"
                    style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        {/* Tab 2: API Playground */}
        {apiKey && activeTab === 'playground' && !showRegSuccess && (
          <div className="playground-grid">
            {/* Left Side: submission form */}
            <div className="glass-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.5rem' }}>
                <Play size={20} style={{ color: 'var(--accent-emerald)' }} />
                <h2>Ingest Work Item (POST /v1/jobs)</h2>
              </div>

              <form onSubmit={handlePlaygroundSubmit}>
                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label>X-Idempotency-Key Header</label>
                    <button 
                      type="button" 
                      onClick={() => setPlayIdempotency(generateRandomId())} 
                      className="btn btn-secondary" 
                      style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', height: '24px' }}
                    >
                      <RefreshCw size={12} style={{ marginRight: '4px' }} />
                      Regen Key
                    </button>
                  </div>
                  <input 
                    type="text" 
                    className="input-field" 
                    style={{ fontFamily: 'var(--font-mono)' }}
                    value={playIdempotency} 
                    onChange={e => setPlayIdempotency(e.target.value)} 
                    required 
                  />
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                    Prevents duplicate submissions. Submitting twice with the same key returns the cached response.
                  </span>
                </div>

                <div className="form-group">
                  <label>Document Title</label>
                  <input 
                    type="text" 
                    className="input-field" 
                    value={playTitle} 
                    onChange={e => setPlayTitle(e.target.value)} 
                    required 
                  />
                </div>

                <div className="form-group">
                  <label>Description</label>
                  <input 
                    type="text" 
                    className="input-field" 
                    value={playDesc} 
                    onChange={e => setPlayDesc(e.target.value)} 
                  />
                </div>

                <div className="form-group">
                  <label>Callback URL Override (Optional)</label>
                  <input 
                    type="url" 
                    className="input-field" 
                    placeholder="Defaults to partner webhook URL" 
                    value={playCallback} 
                    onChange={e => setPlayCallback(e.target.value)} 
                  />
                </div>

                <div className="form-group">
                  <label>Custom JSON Metadata</label>
                  <textarea 
                    className="input-field" 
                    style={{ fontFamily: 'var(--font-mono)', minHeight: '120px', fontSize: '0.85rem' }}
                    value={playJson} 
                    onChange={e => setPlayJson(e.target.value)} 
                    required 
                  />
                </div>

                {/* File Upload Area */}
                <div className="form-group">
                  <label>Attach Files (PDF, JPEG, PNG, WEBP, GIF - Max 25MB each)</label>
                  <div 
                    className="file-upload-zone"
                    onDragOver={e => e.preventDefault()}
                    onDrop={handleFileDrop}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={24} style={{ color: 'var(--text-muted)' }} />
                    <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                      Drag and drop files here, or <span style={{ color: 'var(--primary)', fontWeight: 500 }}>browse</span>
                    </p>
                    <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Only PDF, JPEG, PNG, WEBP, and GIF formats are accepted
                    </p>
                  </div>
                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    style={{ display: 'none' }} 
                    multiple 
                    onChange={handleFileSelect} 
                    accept="image/jpeg,image/png,image/gif,image/webp,application/pdf"
                  />
                  
                  {playFiles.length > 0 && (
                    <div className="file-list">
                      {playFiles.map((file, idx) => (
                        <div className="file-item" key={idx}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden' }}>
                            <FileText size={14} style={{ flexShrink: 0 }} />
                            <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{file.name}</span>
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', flexShrink: 0 }}>({formatBytes(file.size)})</span>
                          </div>
                          <button 
                            type="button" 
                            onClick={(e) => { e.stopPropagation(); removeFile(idx); }} 
                            className="btn btn-secondary" 
                            style={{ padding: '0.2rem 0.4rem', fontSize: '0.7rem' }}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                      
                      <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', textAlign: 'right', marginTop: '0.5rem' }}>
                        Total size: {formatBytes(getTotalPlayFilesSize())}
                      </div>
                    </div>
                  )}
                </div>

                <button 
                  type="submit" 
                  className="btn btn-primary" 
                  style={{ width: '100%', marginTop: '1rem' }}
                  disabled={playgroundLoading}
                >
                  {playgroundLoading ? 'Uploading and Processing...' : 'Submit Job Ingestion Package'}
                </button>
              </form>
            </div>

            {/* Right Side: request/response code inspection */}
            <div className="glass-card" style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.5rem' }}>
                <Terminal size={20} style={{ color: 'var(--primary)' }} />
                <h2>API Response Inspector</h2>
              </div>
              
              {!playgroundResponse ? (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', border: '1px dashed var(--card-border)', borderRadius: '12px', padding: '3rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                  <Terminal size={32} style={{ opacity: 0.3, marginBottom: '0.75rem' }} />
                  <p>Awaiting API Request submission...</p>
                  <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>Fill in the sandbox fields and submit to inspect response payloads.</p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', flex: 1 }}>
                  <div>
                    <h3 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>HTTP Status</h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span className={`badge ${playgroundResponse.statusCode >= 200 && playgroundResponse.statusCode < 300 ? 'badge-completed' : 'badge-failed'}`} style={{ fontSize: '0.85rem', padding: '0.4rem 0.8rem' }}>
                        {playgroundResponse.statusCode} {playgroundResponse.statusText}
                      </span>
                    </div>
                  </div>

                  <div>
                    <h3 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>Response Headers</h3>
                    <pre className="json-viewer" style={{ fontSize: '0.8rem', maxHeight: '180px' }}>
                      {JSON.stringify(playgroundResponse.headers, null, 2)}
                    </pre>
                  </div>

                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                    <h3 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>Response Body</h3>
                    <pre className="json-viewer" style={{ flex: 1, fontSize: '0.8rem', minHeight: '220px', maxHeight: '400px' }}>
                      {JSON.stringify(playgroundResponse.body, null, 2)}
                    </pre>
                  </div>

                  {playgroundResponse.statusCode === 202 && (
                    <div style={{ marginTop: '0.5rem', background: 'rgba(99, 102, 241, 0.1)', border: '1px solid rgba(99, 102, 241, 0.2)', padding: '0.85rem', borderRadius: '10px', fontSize: '0.85rem', color: 'var(--text-primary)' }}>
                      💡 <strong style={{ color: '#fff' }}>Async Pipeline Started:</strong> The gateway returned HTTP 202 Accepted. The job is queued in Redis (BullMQ). It will transition to <code>processing</code>, and finally generate a PDF report. Check the Webhook Stream tab to inspect incoming notifications.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 3: Webhook Relay Live Stream */}
        {apiKey && activeTab === 'webhooks' && !showRegSuccess && (
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <h2>Sandbox Webhook Stream</h2>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginTop: '0.25rem' }}>
                  Inspects webhook dispatches sent from the Integration Gateway in real-time.
                </p>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button 
                  onClick={handleClearWebhookStream}
                  className="btn btn-secondary"
                  style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
                  disabled={relayWebhooks.length === 0 || isClearingWebhooks}
                >
                  <Trash2 size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
                  Clear Stream
                </button>
              </div>
            </div>

            <div style={{ background: 'rgba(0, 0, 0, 0.3)', border: '1px solid var(--card-border)', borderRadius: '12px', padding: '1.25rem', marginBottom: '2rem', fontSize: '0.85rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600, color: '#fff', marginBottom: '0.5rem' }}>
                <HelpCircle size={16} style={{ color: 'var(--primary)' }} />
                <span>How Webhook Verification Works:</span>
              </div>
              <ol style={{ paddingLeft: '1.25rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                <li>The gateway constructs a JSON event payload (e.g. <code>job.completed</code>).</li>
                <li>It hashes the payload using HMAC-SHA256 signature algorithm and your unique webhook secret: <code>HMAC-SHA256(payload, secret_key)</code>.</li>
                <li>The resulting signature is sent in the <code>X-Webhook-Signature</code> header.</li>
                <li>Your server receives the request, computes the HMAC of the raw payload string using your secret key, and performs a timing-safe comparison to verify authenticity.</li>
              </ol>
            </div>

            {relayWebhooks.length === 0 ? (
              <div style={{ padding: '5rem 3rem', textAlign: 'center', color: 'var(--text-secondary)', border: '1px dashed var(--card-border)', borderRadius: '12px' }}>
                <RefreshCw className="spin" size={32} style={{ opacity: 0.3, marginBottom: '1rem', color: 'var(--primary)' }} />
                <h3 style={{ color: '#fff', marginBottom: '0.25rem' }}>Awaiting Webhooks...</h3>
                <p>Submit a new job ingestion request, or retry a webhook from the Jobs tab.</p>
                <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>The relay automatically polls for webhook dispatches targeting your partner account.</p>
              </div>
            ) : (
              <div className="webhook-stream">
                {relayWebhooks.map(hook => {
                  const sigDetails = webhookSignatures[hook.id];
                  const receivedSig = hook.headers['x-webhook-signature'] || '';
                  
                  return (
                    <div className="webhook-item" key={hook.id}>
                      <div className="webhook-item-header">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                          <span className={`badge ${hook.body.event === 'job.completed' ? 'badge-completed' : 'badge-failed'}`}>
                            {hook.body.event}
                          </span>
                          <span style={{ fontSize: '0.85rem', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                            Job ID: {hook.body.jobId}
                          </span>
                        </div>
                        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          Received: {new Date(hook.receivedAt).toLocaleTimeString()}
                        </span>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
                            Payload
                          </div>
                          <pre className="json-viewer" style={{ maxHeight: '200px', fontSize: '0.75rem' }}>
                            {JSON.stringify(hook.body, null, 2)}
                          </pre>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                            Verification Check (HMAC-SHA256)
                          </div>
                          
                          <div className="webhook-sig-analysis">
                            <div style={{ marginBottom: '0.25rem' }}>
                              <span style={{ color: 'var(--text-muted)' }}>Header X-Webhook-Signature:</span><br/>
                              <span style={{ fontSize: '0.75rem', wordBreak: 'break-all', color: '#fff' }}>{receivedSig}</span>
                            </div>
                            
                            <div style={{ marginBottom: '0.25rem' }}>
                              <span style={{ color: 'var(--text-muted)' }}>Secret Key used:</span><br/>
                              <span style={{ fontSize: '0.75rem', wordBreak: 'break-all', color: '#fff' }}>{webhookSecret}</span>
                            </div>

                            {sigDetails && (
                              <div style={{ marginTop: '0.5rem', paddingTop: '0.5rem', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                                <span style={{ color: 'var(--text-muted)' }}>Calculated Signature:</span><br/>
                                <span style={{ fontSize: '0.75rem', wordBreak: 'break-all', color: sigDetails.matches ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}>
                                  {sigDetails.calculated}
                                </span>
                              </div>
                            )}
                          </div>

                          {sigDetails && (
                            <div className="signature-match" style={{ 
                              color: sigDetails.matches ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              fontSize: '0.85rem'
                            }}>
                              {sigDetails.matches ? (
                                <>
                                  <CheckCircle2 size={16} />
                                  <span>Signature Match Valid — Authenticity Verified</span>
                                </>
                              ) : (
                                <>
                                  <XCircle size={16} />
                                  <span>Signature Mismatch — Webhook Untrusted!</span>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Settings / Credentials */}
        {apiKey && activeTab === 'credentials' && !showRegSuccess && (
          <div className="glass-card" style={{ maxWidth: '700px', margin: '0 auto', width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.5rem' }}>
              <Settings size={20} style={{ color: 'var(--primary)' }} />
              <h2>Settings & Active Credentials</h2>
            </div>

            <div className="credential-reveal-box" style={{ border: '1px solid var(--card-border)', background: 'rgba(255,255,255,0.01)' }}>
              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Partner Organization</div>
                </div>
                <div style={{ color: '#fff', fontWeight: 500 }}>{partnerName}</div>
              </div>

              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Partner ID</div>
                </div>
                <div className="cred-value">{partnerId}</div>
                <button 
                  onClick={() => handleCopy(partnerId, 'partnerId')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'partnerId' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>

              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Active Sandbox API Key</div>
                </div>
                <div className="cred-value" style={{ color: 'var(--accent-emerald)' }}>{apiKey}</div>
                <button 
                  onClick={() => handleCopy(apiKey, 'apiKey')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'apiKey' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>

              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Webhook Signing Secret</div>
                </div>
                <div className="cred-value">{webhookSecret}</div>
                <button 
                  onClick={() => handleCopy(webhookSecret, 'secret')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'secret' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>

              <div className="cred-row">
                <div>
                  <div style={{ fontWeight: 600 }}>Webhook Callback URL</div>
                </div>
                <div className="cred-value">{callbackUrl}</div>
                <button 
                  onClick={() => handleCopy(callbackUrl, 'callback')} 
                  className="btn btn-secondary" 
                  style={{ padding: '0.5rem' }}
                >
                  {copiedKey === 'callback' ? <Check size={16} style={{ color: 'var(--accent-emerald)' }} /> : <Clipboard size={16} />}
                </button>
              </div>
            </div>

            <div style={{ marginTop: '2rem', display: 'flex', gap: '1rem' }}>
              <button 
                onClick={() => {
                  setManApiKey(apiKey);
                  setManSecret(webhookSecret);
                  setManId(partnerId);
                  setManName(partnerName);
                  setManCallback(callbackUrl);
                  setShowCredentialsForm(true);
                  setApiKey(''); // Clears api key temporarily to force credential import view
                }} 
                className="btn btn-secondary" 
                style={{ flex: 1 }}
              >
                Modify Credentials
              </button>

              <button 
                onClick={handleClearCredentials} 
                className="btn btn-danger" 
                style={{ flex: 1 }}
              >
                Reset Session (Logout)
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer style={{ marginTop: 'auto', borderTop: '1px solid var(--card-border)', padding: '2rem', textAlign: 'center', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
        <p>Integration Gateway Ingestion Portal &bull; Design Language Obsidian Dark &bull; HSL Palette Tailored</p>
      </footer>

      {/* Modal: Job Details */}
      {selectedJobId && (
        <div className="modal-overlay" onClick={() => setSelectedJobId(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2 style={{ fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span>Job Details Inspector</span>
                  {selectedJob && <span className={`badge badge-${selectedJob.status}`}>{selectedJob.status}</span>}
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.25rem', fontFamily: 'var(--font-mono)' }}>
                  ID: {selectedJobId}
                </p>
              </div>
              <button 
                onClick={() => setSelectedJobId(null)} 
                className="btn btn-secondary" 
                style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
              >
                Close
              </button>
            </div>

            <div className="modal-body">
              {isLoadingDetails && !selectedJob ? (
                <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  <RefreshCw className="spin" size={24} style={{ marginBottom: '0.5rem' }} />
                  <p>Loading job record details...</p>
                </div>
              ) : selectedJob ? (
                <>
                  {/* Status Banner */}
                  {selectedJob.status === 'failed' && selectedJob.errorMessage && (
                    <div style={{ background: 'rgba(244, 63, 94, 0.1)', border: '1px solid rgba(244, 63, 94, 0.2)', padding: '1rem', borderRadius: '10px', color: 'var(--accent-rose)', fontSize: '0.9rem' }}>
                      <strong style={{ display: 'block', marginBottom: '0.25rem' }}>Processing Error:</strong>
                      {selectedJob.errorMessage}
                    </div>
                  )}

                  {selectedJob.status === 'completed' && selectedJob.report && (
                    <div style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.2)', padding: '1rem', borderRadius: '10px', color: 'var(--accent-emerald)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                      <div>
                        <strong>Secure PDF Report Generated Successfully</strong>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                          Available via temporary signed token (15m TTL). Decrypted on-the-fly.
                        </div>
                      </div>
                      <button 
                        onClick={() => handleDownloadReport(selectedJob.jobId)} 
                        className="btn btn-primary"
                        style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }}
                      >
                        <FileDown size={14} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
                        Download Report
                      </button>
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                    {/* General Metadata */}
                    <div>
                      <h3 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>Job Details</h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.85rem' }}>
                        <div>
                          <span style={{ color: 'var(--text-secondary)' }}>Submitted: </span>
                          <span>{new Date(selectedJob.createdAt).toLocaleString()}</span>
                        </div>
                        <div>
                          <span style={{ color: 'var(--text-secondary)' }}>Last Updated: </span>
                          <span>{new Date(selectedJob.updatedAt).toLocaleString()}</span>
                        </div>
                        <div>
                          <span style={{ color: 'var(--text-secondary)' }}>Callback Endpoint: </span>
                          <span style={{ wordBreak: 'break-all', fontFamily: 'var(--font-mono)', fontSize: '0.8rem' }}>
                            {selectedJob.metadata?.callbackUrl || callbackUrl}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Attachments */}
                    <div>
                      <h3 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>Attachments</h3>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {selectedJob.attachments?.map(att => (
                          <div key={att.id} style={{ display: 'flex', justifyContent: 'space-between', background: 'rgba(255,255,255,0.02)', border: '1px solid var(--card-border)', padding: '0.5rem', borderRadius: '6px', fontSize: '0.8rem' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '70%' }}>
                              {att.originalName}
                            </span>
                            <span style={{ color: 'var(--text-muted)' }}>{formatBytes(att.sizeBytes)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Metadata JSON */}
                  <div>
                    <h3 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>Full Ingestion Metadata</h3>
                    <pre className="json-viewer" style={{ fontSize: '0.8rem', maxHeight: '180px' }}>
                      {JSON.stringify(selectedJob.metadata, null, 2)}
                    </pre>
                  </div>

                  {/* Webhooks attempts history */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                      <h3 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Webhook Delivery Attempts</h3>
                      
                      {['completed', 'failed'].includes(selectedJob.status) && (
                        <button 
                          onClick={() => handleRetriggerWebhook(selectedJob.jobId)} 
                          className="btn btn-secondary" 
                          style={{ padding: '0.35rem 0.75rem', fontSize: '0.75rem' }}
                        >
                          <RefreshCw size={12} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                          Re-trigger Dispatch
                        </button>
                      )}
                    </div>

                    {(!selectedJob.webhookDeliveries || selectedJob.webhookDeliveries.length === 0) ? (
                      <div style={{ border: '1px dashed var(--card-border)', padding: '1.5rem', borderRadius: '8px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                        No webhook delivery logs found. Delivery triggers when status is <code>completed</code> or <code>failed</code>.
                      </div>
                    ) : (
                      <div className="custom-table-container">
                        <table className="custom-table" style={{ fontSize: '0.8rem' }}>
                          <thead>
                            <tr>
                              <th>Attempt</th>
                              <th>Status</th>
                              <th>HTTP Code</th>
                              <th>Log Message / Error</th>
                              <th>Timestamp</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedJob.webhookDeliveries.map(del => (
                              <tr key={del.id}>
                                <td>Attempt #{del.attempt}</td>
                                <td>
                                  <span className={`badge badge-${del.status}`}>
                                    {del.status}
                                  </span>
                                </td>
                                <td style={{ fontFamily: 'var(--font-mono)' }}>
                                  {del.statusCode || '-'}
                                </td>
                                <td style={{ color: del.errorMessage ? 'var(--accent-rose)' : 'var(--text-secondary)' }}>
                                  {del.errorMessage || 'Delivered successfully.'}
                                </td>
                                <td>
                                  {new Date(del.createdAt).toLocaleString()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--accent-rose)' }}>
                  Error: Unable to fetch job record details.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
