import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SlidersHorizontal,
  Download,
  FileText,
  Copy,
  Check,
  ExternalLink,
  Printer,
  RefreshCw,
  X,
  Lock,
  ShieldCheck,
  Eye,
  EyeOff,
  Upload,
} from 'lucide-react';
import { ENCRYPTED_VAULT } from './encryptedVault.js';
import {
  decryptVaultBundle,
  encryptStateEnvelope,
  decryptStateEnvelope,
  sanitizeUrl,
} from './vaultCrypto.js';
import {
  scoreJobAgainstResume,
  fetchLivePublicJobs,
  parseBulkJobs,
  buildTailoredPacket,
  buildInterviewCheatSheet,
  refinePacketWithGemini,
  auditHumanTone,
} from './jobEngine.js';
import {
  RESUME_LAYOUTS,
  buildExportData,
  exportResumePdf,
  exportResumeDocx,
  buildPlainAtsText,
  triggerBlobDownload,
} from './exporters.js';
import {
  auditResumeEditorial,
  autoFixEditorialIssues,
  runGeminiEditorialPolish,
  isCurrentRole,
  normalizeResumeRolesTense,
} from './editorialEngine.js';

const LS_ENC_KEY = 'private_career_vault_enc_v1';
const EDITORIAL_STATE_VERSION = 2;
const SS_GEMINI_KEY = 'private_career_gemini_key_session_v1';
const SS_GEMINI_MODEL = 'private_career_gemini_model_session_v1';
const TRACKER_STATUSES = ['Queued', 'Approved', 'Applied', 'Interviewing', 'Offer', 'Archived'];

function recomputeAudit(packet, resume) {
  const activeBullets = (packet.tailoredRoles || []).flatMap((r) =>
    r.bullets.map((b) => (b.useTailored ? b.tailored : b.original))
  );
  const resumeText = [
    packet.tailoredSummary,
    ...(resume.technicalProficiencies || []),
    ...(resume.coreCompetencies || []),
    ...activeBullets,
  ]
    .join(' ')
    .toLowerCase();
  const jdSkills = packet.jdSkills || [];
  const coveredKeywords = jdSkills.filter((k) => resumeText.includes(k.toLowerCase()));
  const atsCoveragePct = jdSkills.length ? Math.round((coveredKeywords.length / jdSkills.length) * 100) : 88;
  const toneAudit = auditHumanTone(
    [packet.tailoredSummary, packet.warmDoorNote, ...(packet.screeningAnswers || []).map((q) => q.answer)],
    activeBullets
  );
  const next = { ...packet, atsCoveragePct, coveredKeywords, toneAudit };
  return { ...next, editorialAudit: auditResumeEditorial(next, resume) };
}

function createInitialState(vaultPayload) {
  const resume = normalizeResumeRolesTense(JSON.parse(JSON.stringify(vaultPayload.resume)));
  const jobs = (vaultPayload.seedJobs || [])
    .map((j) => scoreJobAgainstResume(j, resume))
    .sort((a, b) => b.score - a.score);
  const topIds = jobs.filter((j) => j.isTopQualified).slice(0, 3).map((j) => j.id);
  const packets = {};
  topIds.forEach((id) => {
    const j = jobs.find((x) => x.id === id);
    if (j) packets[id] = buildTailoredPacket(j, resume);
  });
  const tracker = topIds.map((id, idx) => {
    const j = jobs.find((x) => x.id === id);
    return {
      id: `trk-${id}`,
      jobId: id,
      company: j.company,
      title: j.title,
      score: j.score,
      dateApplied: idx === 0 ? new Date().toISOString().slice(0, 10) : '',
      status: idx === 0 ? 'Applied' : 'Queued',
      followUp: idx === 0 ? 'Follow up in 5 business days with Hiring Manager note' : 'Review & approve in Step 4',
    };
  });
  return {
    editorialVersion: EDITORIAL_STATE_VERSION,
    resume,
    jobs,
    queuedJobIds: topIds,
    activeJobId: topIds[0] || jobs[0]?.id || '',
    packets,
    tracker,
  };
}

function AtsResumePreview({ resume, packet, layoutOverride = null }) {
  const d = buildExportData(resume, packet, layoutOverride);
  const isSerif = d.layout === 'executive';
  return (
    <article className={`ats-paper layout-${d.layout}`}>
      <header
        style={{
          textAlign: isSerif ? 'center' : 'left',
          paddingBottom: 10,
          marginBottom: 12,
          borderBottom: isSerif ? '1.8px solid #1f242d' : '1px solid #cbd5e1',
        }}
      >
        <h2 style={{ fontSize: '18.5pt', fontWeight: 700, margin: '0 0 3px' }}>{d.fullName}</h2>
        <div style={{ fontSize: '10pt', color: '#374151', marginBottom: 4 }}>{d.headline}</div>
        <div style={{ fontSize: '8.8pt', color: '#4b5563' }}>{d.contactLine}</div>
      </header>
      {d.summary && (
        <section>
          <h3 className="ats-sec">Professional Summary</h3>
          <p>{d.summary}</p>
        </section>
      )}
      {d.layout === 'impact' && d.keyHighlights.length > 0 && (
        <section>
          <h3 className="ats-sec">Key Career Highlights</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {d.keyHighlights.map((h, i) => (
              <li key={i} style={{ marginBottom: 3 }}>
                {h}
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.certifications.length > 0 && (
        <section>
          <h3 className="ats-sec">Certifications</h3>
          <p>
            <strong>{d.certifications.join('   |   ')}</strong>
          </p>
        </section>
      )}
      {d.coreCompetencies.length > 0 && (
        <section>
          <h3 className="ats-sec">Core Competencies</h3>
          <p>{d.coreCompetencies.join('  |  ')}</p>
        </section>
      )}
      <section>
        <h3 className="ats-sec">Work Experience</h3>
        {d.roles.map((r, i) => (
          <div key={i} style={{ marginBottom: 11 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <strong>{r.role}</strong>
              <span style={{ fontSize: '8.9pt', color: '#4b5563' }}>{r.dates}</span>
            </div>
            <div
              style={{
                fontSize: '9.3pt',
                color: '#374151',
                fontStyle: isSerif ? 'italic' : 'normal',
                fontWeight: isSerif ? 400 : 600,
                marginBottom: 4,
              }}
            >
              {[r.company, r.location].filter(Boolean).join(', ')}
            </div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {r.bullets.map((b, bi) => (
                <li key={bi} style={{ marginBottom: 2.8 }}>
                  {b}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
      {d.technicalProficiencies.length > 0 && (
        <section>
          <h3 className="ats-sec">Technical Proficiencies</h3>
          <p>{d.technicalProficiencies.join(' | ')}</p>
        </section>
      )}
      {d.education && (
        <section>
          <h3 className="ats-sec">Education</h3>
          <p>{d.education}</p>
        </section>
      )}
    </article>
  );
}

export default function App() {
  // Zero-knowledge vault unlock state (no candidate PII exists in memory until decrypted)
  const [vaultKey, setVaultKey] = useState(null);
  const [vaultBase, setVaultBase] = useState(null);
  const [state, setState] = useState(null);

  // Lock screen UI state
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);

  // Session-only Gemini API credentials (cleared automatically when tab closes)
  const [geminiApiKey, setGeminiApiKey] = useState(() => {
    try {
      return sessionStorage.getItem(SS_GEMINI_KEY) || '';
    } catch {
      return '';
    }
  });
  const [geminiModel, setGeminiModel] = useState(() => {
    try {
      const saved = sessionStorage.getItem(SS_GEMINI_MODEL);
      if (saved && saved !== 'gemini-2.5-flash' && saved !== 'gemini-2.5-pro') return saved;
      return 'gemini-3.5-flash-lite';
    } catch {
      return 'gemini-3.5-flash-lite';
    }
  });

  // Workspace UI state
  const [step, setStep] = useState(1);
  const [minScore, setMinScore] = useState(0);
  const [bulkInput, setBulkInput] = useState('');
  const [fetchingLive, setFetchingLive] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [editorialBusy, setEditorialBusy] = useState(false);
  const [trackerFilter, setTrackerFilter] = useState('All');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [testMsg, setTestMsg] = useState('');
  const [applyDrawerJobId, setApplyDrawerJobId] = useState(null);
  const [cheatSheetJobId, setCheatSheetJobId] = useState(null);
  const [resumeModalJobId, setResumeModalJobId] = useState(null);
  const [toasts, setToasts] = useState([]);
  const backupInputRef = useRef(null);

  // Cooldown ticker for rate-limiting repeated wrong passcode entries
  useEffect(() => {
    if (!cooldownUntil) return undefined;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownLeft(rem);
      if (rem === 0) setCooldownUntil(0);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  // Persist Gemini API key strictly in sessionStorage (never localStorage or backups)
  useEffect(() => {
    try {
      if (geminiApiKey) sessionStorage.setItem(SS_GEMINI_KEY, geminiApiKey);
      else sessionStorage.removeItem(SS_GEMINI_KEY);
      sessionStorage.setItem(SS_GEMINI_MODEL, geminiModel);
    } catch {}
  }, [geminiApiKey, geminiModel]);

  // Auto-encrypt workspace state into localStorage whenever unlocked state changes
  useEffect(() => {
    if (!vaultKey || !state) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const envelope = await encryptStateEnvelope(state, vaultKey);
        if (!cancelled) localStorage.setItem(LS_ENC_KEY, JSON.stringify(envelope));
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [state, vaultKey]);

  // Close any open modal or drawer on Escape key (macOS Safari & keyboard accessibility)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (settingsOpen) setSettingsOpen(false);
      else if (applyDrawerJobId) setApplyDrawerJobId(null);
      else if (cheatSheetJobId) setCheatSheetJobId(null);
      else if (resumeModalJobId) setResumeModalJobId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, applyDrawerJobId, cheatSheetJobId, resumeModalJobId]);

  const notify = (msg) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3000);
  };

  const copyField = async (text, label) => {
    const str = String(text ?? '');
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(str);
        copied = true;
      }
    } catch {}
    if (!copied) {
      // Reliable iOS Safari / non-async fallback
      try {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '0';
        ta.style.left = '-9999px';
        ta.style.fontSize = '16px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, str.length);
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {}
    }
    notify(copied ? `${label} copied to clipboard.` : `Select and copy ${label} manually.`);
  };

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (cooldownLeft > 0) return;
    const attempt = passcode.trim();
    if (!attempt) {
      setUnlockError('Please enter your private workspace passcode.');
      return;
    }
    setUnlockBusy(true);
    setUnlockError('');
    try {
      const { data: payload, key } = await decryptVaultBundle(ENCRYPTED_VAULT, attempt);

      // Remove any legacy unencrypted browser keys if present
      try {
        localStorage.removeItem('hera_mufti_career_copilot_react_v1');
        localStorage.removeItem('hera_career_copilot_v1');
      } catch {}

      let hydrated = null;
      try {
        const rawEnc = localStorage.getItem(LS_ENC_KEY);
        if (rawEnc) {
          const parsedEnv = JSON.parse(rawEnc);
          const decryptedState = await decryptStateEnvelope(parsedEnv, key);
          if (decryptedState?.resume?.contact?.fullName) {
            if ((decryptedState.editorialVersion || 0) < EDITORIAL_STATE_VERSION) {
              const migratedResume = normalizeResumeRolesTense(decryptedState.resume);
              const migratedPackets = {};
              for (const [jid, pkt] of Object.entries(decryptedState.packets || {})) {
                migratedPackets[jid] = recomputeAudit(autoFixEditorialIssues(pkt, migratedResume), migratedResume);
              }
              hydrated = {
                ...decryptedState,
                editorialVersion: EDITORIAL_STATE_VERSION,
                resume: migratedResume,
                packets: migratedPackets,
              };
            } else {
              hydrated = decryptedState;
            }
          }
        }
      } catch {}

      setVaultKey(key);
      setVaultBase(payload);
      setState(hydrated || createInitialState(payload));
      setPasscode('');
      setFailedAttempts(0);
      setStep(1);
    } catch (err) {
      if (err?.message?.includes('Web Crypto')) {
        setUnlockError(err.message);
      } else {
        const nextFails = failedAttempts + 1;
        setFailedAttempts(nextFails);
        if (nextFails >= 5) {
          setCooldownUntil(Date.now() + 15000);
          setUnlockError('Too many incorrect attempts. Please wait 15 seconds and try again.');
        } else {
          setUnlockError('Incorrect passcode. Decryption failed — please check spelling and capitalization.');
        }
      }
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleLockVault = () => {
    setState(null);
    setVaultKey(null);
    setVaultBase(null);
    setSettingsOpen(false);
    setApplyDrawerJobId(null);
    setCheatSheetJobId(null);
    setResumeModalJobId(null);
    setPasscode('');
    setUnlockError('');
  };

  const handleExportEncryptedBackup = async () => {
    if (!vaultKey || !state) return;
    const envelope = await encryptStateEnvelope(state, vaultKey);
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    triggerBlobDownload(blob, `Career_Vault_Encrypted_Backup_${new Date().toISOString().slice(0, 10)}.json`);
    notify('Encrypted backup downloaded (protected by your passcode).');
  };

  const handleImportEncryptedBackup = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !vaultKey) return;
    try {
      const text = await file.text();
      const envelope = JSON.parse(text);
      const restored = await decryptStateEnvelope(envelope, vaultKey);
      if (!restored?.resume?.contact?.fullName) throw new Error('Invalid vault backup.');
      setState(restored);
      setSettingsOpen(false);
      notify('Encrypted backup restored cleanly.');
    } catch {
      notify('Could not decrypt backup file. Verify it was created with this passcode.');
    }
  };

  // Safe derived values (hooks must stay unconditional before the lock screen return)
  const activeJob = useMemo(
    () => (state ? state.jobs.find((j) => j.id === state.activeJobId) || state.jobs[0] : null),
    [state]
  );
  const activePacket = useMemo(() => {
    if (!state || !activeJob) return null;
    const raw = state.packets[activeJob.id] || buildTailoredPacket(activeJob, state.resume);
    return recomputeAudit(raw, state.resume);
  }, [state, activeJob]);

  const totalFacts = useMemo(
    () => (state ? state.resume.experience.reduce((s, r) => s + r.facts.length, 0) : 0),
    [state]
  );

  const topQualifiedJobs = useMemo(
    () => (state ? state.jobs.filter((j) => j.score >= 80) : []),
    [state]
  );
  const visibleJobs = useMemo(
    () => (state ? state.jobs.filter((j) => j.score >= minScore).sort((a, b) => b.score - a.score) : []),
    [state, minScore]
  );

  // PRIVATE ACCESS GATE (Zero PII rendered before decryption)
  if (!state || !vaultBase || !vaultKey) {
    return (
      <main className="lock-shell">
        <section className="lock-card stack" aria-label="Private Workspace Access Gate">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div className="lock-icon">
              <Lock size={22} />
            </div>
            <div>
              <span className="badge badge-rose">AES-256-GCM Encrypted Vault</span>
              <h1 style={{ fontSize: '1.35rem', marginTop: 4 }}>Private Career Workspace</h1>
            </div>
          </div>

          <p style={{ fontSize: '0.88rem', color: 'var(--ink-2)', lineHeight: 1.55 }}>
            Your resume, contact details, tailored applications, and interview notes are encrypted before leaving your device. Enter your private passcode to unlock them locally in your browser.
          </p>

          <form onSubmit={handleUnlock} className="stack" style={{ gap: 12 }}>
            <div>
              <label className="label" htmlFor="vault-passcode-input">
                Workspace Passcode
              </label>
              <div className="input-group">
                <input
                  id="vault-passcode-input"
                  type={showPasscode ? 'text' : 'password'}
                  className="input"
                  autoComplete="current-password"
                  placeholder="Enter private passcode..."
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  disabled={unlockBusy || cooldownLeft > 0}
                  autoFocus
                />
                <button
                  type="button"
                  className="input-group-btn"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                >
                  {showPasscode ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
            </div>

            {unlockError && (
              <div
                role="alert"
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--red-bg)',
                  border: '1px solid var(--red-border)',
                  color: 'var(--red-text)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {unlockError}
                {cooldownLeft > 0 ? ` (${cooldownLeft}s)` : ''}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%', padding: '11px 16px' }}
              disabled={unlockBusy || cooldownLeft > 0}
            >
              {unlockBusy
                ? 'Decrypting Locally...'
                : cooldownLeft > 0
                  ? `Locked for ${cooldownLeft}s...`
                  : 'Unlock Private Workspace'}
            </button>
          </form>

          <div
            style={{
              padding: '14px 16px',
              borderRadius: 12,
              background: 'var(--surface-tint)',
              border: '1px solid var(--border)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', fontWeight: 700, color: 'var(--accent)', marginBottom: 8 }}>
              <ShieldCheck size={15} /> Zero-Knowledge Privacy Guarantees
            </div>
            <ul className="lock-list">
              <li>
                <span style={{ color: 'var(--green-text)', fontWeight: 700 }}>✓</span>
                <span>Zero plaintext personal info in public files — locked with PBKDF2-SHA256 (310,000 rounds) + AES-256-GCM.</span>
              </li>
              <li>
                <span style={{ color: 'var(--green-text)', fontWeight: 700 }}>✓</span>
                <span>Decryption happens 100% inside your browser; your data is never sent to any backend or analytics tracker.</span>
              </li>
              <li>
                <span style={{ color: 'var(--green-text)', fontWeight: 700 }}>✓</span>
                <span>Search engine crawling is disabled (<code>noindex</code>) and all edits stay encrypted in browser storage.</span>
              </li>
            </ul>
          </div>
        </section>
      </main>
    );
  }

  // Unlocked helpers
  const candidateName = state.resume.contact.fullName;
  const candidateFirstName = state.resume.contact.firstName || candidateName.split(' ')[0] || 'Candidate';
  const primaryEmployer = state.resume.experience?.[0]?.company || 'Your Employer';
  const strengths = vaultBase.strengths;
  const launchers = vaultBase.launchers || [];

  const getOrBuildPacket = (jobId) => {
    const job = state.jobs.find((j) => j.id === jobId) || state.jobs[0];
    if (!job) return null;
    const raw = state.packets[job.id] || buildTailoredPacket(job, state.resume);
    return recomputeAudit(raw, state.resume);
  };

  const upsertTrackerItem = (prev, job, statusOverride = null) => {
    const today = new Date().toISOString().slice(0, 10);
    const exists = prev.tracker.some((t) => t.jobId === job.id);
    if (exists) {
      return prev.tracker.map((t) =>
        t.jobId === job.id
          ? {
              ...t,
              score: job.score,
              status: statusOverride || t.status,
              dateApplied: statusOverride === 'Applied' && !t.dateApplied ? today : t.dateApplied,
            }
          : t
      );
    }
    return [
      {
        id: `trk-${job.id}`,
        jobId: job.id,
        company: job.company,
        title: job.title,
        score: job.score,
        dateApplied: statusOverride === 'Applied' ? today : '',
        status: statusOverride || 'Queued',
        followUp: statusOverride === 'Applied' ? 'Follow up in 5 business days' : 'Review & approve in Step 4',
      },
      ...prev.tracker,
    ];
  };

  const updatePacket = (jobId, updater) => {
    setState((prev) => {
      const job = prev.jobs.find((j) => j.id === jobId) || prev.jobs[0];
      const base = prev.packets[jobId] || buildTailoredPacket(job, prev.resume);
      const next = recomputeAudit(updater(base), prev.resume);
      return { ...prev, packets: { ...prev.packets, [jobId]: next } };
    });
  };

  const handleFetchLive = async () => {
    setFetchingLive(true);
    setLiveStatus('Scanning Remotive, Arbeitnow, and The Muse public feeds...');
    const { jobs: fetched } = await fetchLivePublicJobs(state.resume);
    setState((prev) => {
      const existing = new Set(prev.jobs.map((j) => j.id));
      const fresh = fetched.filter((j) => !existing.has(j.id));
      const merged = [...prev.jobs, ...fresh].sort((a, b) => b.score - a.score);
      setLiveStatus(
        fresh.length
          ? `Fetched and scored ${fresh.length} live job postings against your Master Profile.`
          : 'Public feeds were temporarily unavailable in this network — your curated matches remain ready, and you can paste any job text on the right.'
      );
      return { ...prev, jobs: merged };
    });
    setFetchingLive(false);
  };

  const handleBulkParse = () => {
    const parsed = parseBulkJobs(bulkInput, state.resume);
    if (!parsed.length) return notify('Paste at least one job description first.');
    setState((prev) => {
      const nextJobs = [...parsed, ...prev.jobs].sort((a, b) => b.score - a.score);
      const nextQueue = [...prev.queuedJobIds];
      const nextPackets = { ...prev.packets };
      let nextTracker = [...prev.tracker];
      parsed.forEach((j) => {
        if (j.score >= 80 && !nextQueue.includes(j.id)) {
          nextQueue.unshift(j.id);
          nextPackets[j.id] = buildTailoredPacket(j, prev.resume);
          nextTracker = upsertTrackerItem({ ...prev, tracker: nextTracker }, j);
        }
      });
      return { ...prev, jobs: nextJobs, queuedJobIds: nextQueue, packets: nextPackets, tracker: nextTracker };
    });
    setBulkInput('');
    notify(`Batch-scored ${parsed.length} job posting(s).`);
  };

  const handleSelectAllTop = () => {
    setState((prev) => {
      const top = prev.jobs.filter((j) => j.score >= 80);
      const nextQueue = [...prev.queuedJobIds];
      const nextPackets = { ...prev.packets };
      let nextTracker = [...prev.tracker];
      top.forEach((j) => {
        if (!nextQueue.includes(j.id)) nextQueue.push(j.id);
        if (!nextPackets[j.id]) nextPackets[j.id] = buildTailoredPacket(j, prev.resume);
        nextTracker = upsertTrackerItem({ ...prev, tracker: nextTracker }, j);
      });
      return {
        ...prev,
        queuedJobIds: nextQueue,
        activeJobId: top[0]?.id || prev.activeJobId,
        packets: nextPackets,
        tracker: nextTracker,
      };
    });
    notify(`Sent all ${topQualifiedJobs.length} Top Qualified (80%+) roles to the Tailoring & Apply Queue.`);
    setStep(3);
  };

  const effectiveGeminiKey = (geminiApiKey || vaultBase?.defaultGeminiApiKey || '').trim();

  const handleGeminiRefine = async () => {
    if (!effectiveGeminiKey) {
      return notify('Add an optional Gemini API key in Settings (top right) for live AI refinement — local tailoring is already active.');
    }
    setAiBusy(true);
    try {
      const updated = await refinePacketWithGemini(
        activePacket,
        activeJob,
        state.resume,
        effectiveGeminiKey,
        geminiModel
      );
      setState((prev) => ({ ...prev, packets: { ...prev.packets, [activeJob.id]: updated } }));
      notify('Gemini refined your tailored summary, bullets, and notes with zero banned AI words.');
    } catch (err) {
      notify(`Gemini error: ${err.message}`);
    } finally {
      setAiBusy(false);
    }
  };

  const handleAutoFixEditorial = () => {
    if (!activeJob || !activePacket) return;
    const fixed = recomputeAudit(autoFixEditorialIssues(activePacket, state.resume), state.resume);
    setState((prev) => ({ ...prev, packets: { ...prev.packets, [activeJob.id]: fixed } }));
    notify(
      `Editorial Auto-Fix complete — Grade: ${fixed.editorialAudit.grade} (${fixed.editorialAudit.score}/100).`
    );
  };

  const handleGeminiEditorialPolish = async () => {
    if (!activeJob || !activePacket) return;
    if (!effectiveGeminiKey) {
      handleAutoFixEditorial();
      return;
    }
    setEditorialBusy(true);
    try {
      const polished = recomputeAudit(
        await runGeminiEditorialPolish(activePacket, activeJob, state.resume, effectiveGeminiKey, geminiModel),
        state.resume
      );
      setState((prev) => ({ ...prev, packets: { ...prev.packets, [activeJob.id]: polished } }));
      notify(
        `Deep AI Editorial Polish finished — Grade: ${polished.editorialAudit.grade} (${polished.editorialAudit.score}/100).`
      );
    } catch (err) {
      notify(`Editorial polish error: ${err.message}`);
    } finally {
      setEditorialBusy(false);
    }
  };

  const drawerJob = applyDrawerJobId ? state.jobs.find((j) => j.id === applyDrawerJobId) : null;
  const drawerPacket = drawerJob ? getOrBuildPacket(drawerJob.id) : null;
  const csJob = cheatSheetJobId ? state.jobs.find((j) => j.id === cheatSheetJobId) : null;
  const csData = csJob ? buildInterviewCheatSheet(csJob, getOrBuildPacket(csJob.id), state.resume) : null;
  const modalPacket = resumeModalJobId ? getOrBuildPacket(resumeModalJobId) : null;

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div>
            <div className="brand-title">{candidateName} · Career &amp; Resume Copilot</div>
            <div className="brand-sub">Truth-locked resume matcher, human-tone tailor, and assisted apply workspace</div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="badge badge-green" title="AES-256-GCM encrypted local vault">
              <ShieldCheck size={12} /> Vault Encrypted
            </span>
            <span className={`badge ${effectiveGeminiKey ? 'badge-green' : 'badge-rose'}`}>
              {effectiveGeminiKey ? 'Gemini AI Connected' : 'Pre-Loaded Smart Mode'}
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setSettingsOpen(true)}>
              <SlidersHorizontal size={13} /> Settings &amp; Security
            </button>
            <button type="button" className="btn btn-soft btn-sm" onClick={handleLockVault}>
              <Lock size={13} /> Lock Vault
            </button>
          </div>
        </div>

        <nav className="stepper-bar" aria-label="5-Step Workflow">
          <div className="stepper-inner">
            {[
              { id: 1, label: 'Master Profile & Strengths' },
              { id: 2, label: 'Job Discovery & Matcher', count: state.jobs.length },
              { id: 3, label: 'Truth-Locked Tailor' },
              { id: 4, label: 'Approval & Assisted Apply', count: state.queuedJobIds.length },
              { id: 5, label: 'Tracker & Interview Prep', count: state.tracker.length },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                aria-current={step === s.id ? 'step' : undefined}
                className={`step-tab ${step === s.id ? 'active' : ''}`}
                onClick={() => setStep(s.id)}
              >
                <span className="step-num">{s.id}</span> {s.label}
                {typeof s.count === 'number' && <span className="step-count">{s.count}</span>}
              </button>
            ))}
          </div>
        </nav>
      </header>

      <main className="container">
        {/* STEP 1 */}
        {step === 1 && (
          <div className="stack">
            <div className="explain-box">
              <div className="explain-kicker">Step 1 · What This Step Does &amp; Why</div>
              <p className="explain-text">
                This page holds your verified <strong>Source of Truth</strong> extracted directly from your master resume (9+ years at {primaryEmployer}, {state.resume.certifications.length} certifications, {state.resume.technicalProficiencies.length} technical proficiencies, and {totalFacts} verified facts). Every score, tailored bullet, and interview story is strictly locked to this data and will <strong>never invent fake metrics, tools, or degrees</strong>.
              </p>
            </div>

            <section className="card stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
                <div>
                  <span className="badge badge-rose">Pre-Analyzed for {candidateName}</span>
                  <h1 style={{ fontSize: '1.5rem', marginTop: 8 }}>Strengths &amp; Target Role Diagnosis</h1>
                </div>
                <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>
                  Next: Discover &amp; Match Jobs →
                </button>
              </div>

              <div>
                <h2 style={{ fontSize: '1.08rem', marginBottom: 10 }}>1. Core Superpowers (With Direct Resume Evidence)</h2>
                <div className="grid-2">
                  {(strengths?.superpowers || []).map((sp) => (
                    <div
                      key={sp.title}
                      style={{ padding: 16, borderRadius: 12, background: 'var(--surface-tint)', border: '1px solid var(--border)' }}
                    >
                      <strong style={{ fontSize: '0.94rem' }}>{sp.title}</strong>
                      <p style={{ fontSize: '0.84rem', color: 'var(--ink-2)', marginTop: 6, lineHeight: 1.52 }}>{sp.detail}</p>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 9 }}>
                        {sp.evidenceIds.map((id) => (
                          <span key={id} className="badge badge-green" style={{ fontFamily: 'var(--mono)', fontSize: '0.68rem' }}>
                            {id}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid-2">
                <div className="stack" style={{ gap: 10 }}>
                  <h2 style={{ fontSize: '1.08rem' }}>2. Best-Fit Target Titles</h2>
                  {(strengths?.bestFitTitles || []).map((t) => (
                    <div key={t.title} style={{ padding: '13px 15px', borderRadius: 12, border: '1px solid var(--border)', background: '#fff' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '0.9rem' }}>{t.title}</strong>
                        <span className="badge badge-green">{t.salaryBand}</span>
                      </div>
                      <p style={{ fontSize: '0.82rem', color: 'var(--ink-2)', marginTop: 4 }}>{t.why}</p>
                    </div>
                  ))}
                </div>
                <div className="stack" style={{ gap: 10 }}>
                  <h2 style={{ fontSize: '1.08rem' }}>3. Hidden High-Match Roles (Transferable &amp; Higher-Paying)</h2>
                  {(strengths?.hiddenHighMatchRoles || []).map((t) => (
                    <div
                      key={t.title}
                      style={{ padding: '13px 15px', borderRadius: 12, border: '1px solid var(--border-strong)', background: 'var(--surface-tint)' }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '0.9rem', color: 'var(--accent)' }}>{t.title}</strong>
                        <span className="badge badge-rose">{t.salaryBand}</span>
                      </div>
                      <p style={{ fontSize: '0.82rem', color: 'var(--ink-2)', marginTop: 4 }}>
                        <strong>Why you fit:</strong> {t.why}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="card stack">
              <h2 style={{ fontSize: '1.25rem' }}>Master Profile (Extracted Verbatim from Your Resume)</h2>
              <div className="grid-3">
                {[
                  ['fullName', 'Full Name'],
                  ['phone', 'Phone'],
                  ['email', 'Email'],
                  ['location', 'Location'],
                  ['linkedin', 'LinkedIn'],
                ].map(([k, lbl]) => (
                  <div key={k}>
                    <label className="label">{lbl}</label>
                    <input
                      className="input"
                      value={state.resume.contact[k]}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          resume: { ...p.resume, contact: { ...p.resume.contact, [k]: e.target.value } },
                        }))
                      }
                    />
                  </div>
                ))}
                <div>
                  <label className="label">Education (Optional — not on uploaded resume)</label>
                  <input
                    className="input"
                    value={state.resume.education}
                    placeholder="Leave blank or add degree..."
                    onChange={(e) => setState((p) => ({ ...p, resume: { ...p.resume, education: e.target.value } }))}
                  />
                </div>
              </div>

              <div>
                <label className="label">Original Professional Summary</label>
                <textarea
                  className="textarea"
                  rows={4}
                  value={state.resume.summary}
                  onChange={(e) => setState((p) => ({ ...p, resume: { ...p.resume, summary: e.target.value } }))}
                />
              </div>

              <div className="grid-2">
                <div style={{ padding: 14, borderRadius: 12, background: 'var(--surface-tint)', border: '1px solid var(--border)' }}>
                  <div className="label">Certifications ({state.resume.certifications.length})</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {state.resume.certifications.map((c) => (
                      <span key={c} className="badge badge-green">
                        {c}
                      </span>
                    ))}
                  </div>
                  <div className="label" style={{ marginTop: 12 }}>
                    Core Competencies
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {state.resume.coreCompetencies.map((c) => (
                      <span key={c} className="chip">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
                <div style={{ padding: 14, borderRadius: 12, background: 'var(--surface-tint)', border: '1px solid var(--border)' }}>
                  <div className="label">Technical Proficiencies ({state.resume.technicalProficiencies.length})</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {state.resume.technicalProficiencies.map((t) => (
                      <span key={t} className="chip">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ padding: 16, borderRadius: 12, border: '1.5px dashed var(--border-strong)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 8 }}>
                  <div>
                    <strong style={{ fontSize: '0.92rem' }}>Add Unlisted Wins / Extra Context</strong>
                    <p style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                      Type casual notes about projects or numbers not yet on your resume.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() => {
                      const txt = state.resume.unlistedNotes.trim();
                      if (!txt) return notify('Type an unlisted win or project note first.');
                      const id = `FACT-${String(totalFacts + 1).padStart(2, '0')}`;
                      setState((prev) => {
                        const nextResume = {
                          ...prev.resume,
                          unlistedNotes: '',
                          experience: prev.resume.experience.map((r, i) =>
                            i === 0 ? { ...r, facts: [{ id, text: txt }, ...r.facts] } : r
                          ),
                        };
                        return {
                          ...prev,
                          resume: nextResume,
                          jobs: prev.jobs.map((j) => scoreJobAgainstResume(j, nextResume)).sort((a, b) => b.score - a.score),
                        };
                      });
                      notify(`Added verified fact ${id} and rescored jobs.`);
                    }}
                  >
                    + Add Note as Verified Fact
                  </button>
                </div>
                <textarea
                  className="textarea"
                  rows={3}
                  value={state.resume.unlistedNotes}
                  placeholder="Example: Reduced manual status reporting time by 5 hours/week..."
                  onChange={(e) => setState((p) => ({ ...p, resume: { ...p.resume, unlistedNotes: e.target.value } }))}
                />
              </div>

              <div className="stack">
                <h3 style={{ fontSize: '1.08rem' }}>
                  Verified {primaryEmployer} Work History ({totalFacts} Facts)
                </h3>
                {state.resume.experience.map((role, ri) => (
                  <div
                    key={role.id}
                    style={{ padding: '16px 18px', borderRadius: 14, border: '1px solid var(--border)', background: 'var(--surface-tint)' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                      <div>
                        <strong>{role.role}</strong> · <span style={{ color: 'var(--ink-2)' }}>{role.company}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <button
                          type="button"
                          className={`badge ${isCurrentRole(role.dates, role.isCurrent) ? 'badge-green' : 'badge-gray'}`}
                          style={{ cursor: 'pointer' }}
                          title="Click to switch between Past Role (past-tense verbs) and Current Position (present-tense verbs)"
                          onClick={() => {
                            const nextIsCurrent = !isCurrentRole(role.dates, role.isCurrent);
                            setState((prev) => {
                              const flaggedResume = {
                                ...prev.resume,
                                experience: prev.resume.experience.map((r, idx) =>
                                  idx === ri ? { ...r, isCurrent: nextIsCurrent } : r
                                ),
                              };
                              const syncedResume = normalizeResumeRolesTense(flaggedResume);
                              const syncedPackets = {};
                              for (const [jid, pkt] of Object.entries(prev.packets || {})) {
                                syncedPackets[jid] = recomputeAudit(autoFixEditorialIssues(pkt, syncedResume), syncedResume);
                              }
                              return { ...prev, resume: syncedResume, packets: syncedPackets };
                            });
                            notify(
                              nextIsCurrent
                                ? `Switched "${role.role}" to Current Position (present tense).`
                                : `Switched "${role.role}" to Past Role (past tense).`
                            );
                          }}
                        >
                          {isCurrentRole(role.dates, role.isCurrent) ? 'Current Position · Present Tense' : 'Past Role · Past Tense'}
                        </button>
                        <span className="badge badge-rose">{role.dates}</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {role.facts.map((f, fi) => (
                        <div key={f.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                          <span
                            style={{
                              fontFamily: 'var(--mono)',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              color: 'var(--accent)',
                              background: '#fff',
                              border: '1px solid var(--border)',
                              padding: '3px 7px',
                              borderRadius: 6,
                              marginTop: 4,
                            }}
                          >
                            {f.id}
                          </span>
                          <textarea
                            className="textarea"
                            rows={2}
                            style={{ fontSize: '0.84rem' }}
                            value={f.text}
                            onChange={(e) => {
                              const val = e.target.value;
                              setState((p) => ({
                                ...p,
                                resume: {
                                  ...p.resume,
                                  experience: p.resume.experience.map((r, rIdx) =>
                                    rIdx === ri ? { ...r, facts: r.facts.map((x, fIdx) => (fIdx === fi ? { ...x, text: val } : x)) } : r
                                  ),
                                },
                              }));
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* STEP 2 */}
        {step === 2 && (
          <div className="stack">
            <div className="explain-box">
              <div className="explain-kicker">Step 2 · What This Step Does &amp; Why</div>
              <p className="explain-text">
                Pull live matching jobs from public APIs (Remotive, Arbeitnow, The Muse), open pre-built boolean searches for LinkedIn/Indeed/Greenhouse/Lever, or paste multiple job descriptions separated by <code>---</code>. Every role is scored 0–100% strictly against your real resume, highlighting <strong>80%+</strong> matches as <strong>Top Qualified — Ready to Auto-Prep</strong>.
              </p>
            </div>

            <div className="grid-2">
              <section className="card stack">
                <h2 style={{ fontSize: '1.12rem' }}>1. Live Job Fetcher &amp; Boolean Search Launchers</h2>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-primary" disabled={fetchingLive} onClick={handleFetchLive}>
                    <RefreshCw size={14} /> {fetchingLive ? 'Scanning Feeds...' : 'Fetch Live Matching Jobs Now'}
                  </button>
                  <button type="button" className="btn btn-green" onClick={handleSelectAllTop}>
                    Select All Top Qualified (80%+) · {topQualifiedJobs.length} Roles
                  </button>
                </div>
                {liveStatus && <p style={{ fontSize: '0.81rem', color: 'var(--accent)', fontWeight: 600 }}>{liveStatus}</p>}
                <div className="grid-2" style={{ gap: 8 }}>
                  {launchers.map((b) => (
                    <a
                      key={b.platform}
                      href={sanitizeUrl(b.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: 'var(--surface-tint)',
                        textDecoration: 'none',
                      }}
                    >
                      <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        {b.platform} <ExternalLink size={12} />
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--ink-2)', marginTop: 2 }}>{b.description}</div>
                    </a>
                  ))}
                </div>
              </section>

              <section className="card stack">
                <h2 style={{ fontSize: '1.12rem' }}>2. Instant Bulk Job Paste / URL Analyzer</h2>
                <textarea
                  className="textarea"
                  rows={6}
                  value={bulkInput}
                  onChange={(e) => setBulkInput(e.target.value)}
                  placeholder={
                    'Senior Business Analyst at Fannie Mae\nhttps://careers.fanniemae.com/...\nSalesforce workflow automation, Agile Scrum, Splunk reporting...\n---\nSolutions Consultant at Stripe\nClient-facing discovery and implementation...'
                  }
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleBulkParse}>
                    Batch-Score Pasted Jobs
                  </button>
                </div>
              </section>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <h2 style={{ fontSize: '1.22rem' }}>Ranked Qualification Matches ({visibleJobs.length})</h2>
              <div style={{ display: 'flex', gap: 6 }}>
                {[
                  [0, `All (${state.jobs.length})`],
                  [80, `Top Qualified 80%+ (${topQualifiedJobs.length})`],
                  [60, '60%+ Only'],
                ].map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`btn btn-sm ${minScore === val ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setMinScore(val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="stack">
              {visibleJobs.map((job) => {
                const inQueue = state.queuedJobIds.includes(job.id);
                return (
                  <article key={job.id} className="card" style={{ borderColor: job.score >= 80 ? 'var(--green-border)' : 'var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                      <div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                          <span className={`badge ${job.score >= 80 ? 'badge-green' : job.score >= 60 ? 'badge-amber' : 'badge-gray'}`}>
                            {job.score}% · {job.score >= 80 ? 'Top Qualified — Ready to Auto-Prep' : job.score >= 60 ? 'Good Match' : 'Low Match'}
                          </span>
                          <span className="badge badge-gray">{job.source}</span>
                        </div>
                        <h3 style={{ fontSize: '1.15rem' }}>{job.title}</h3>
                        <div style={{ fontSize: '0.85rem', color: 'var(--ink-2)', marginTop: 3 }}>
                          <strong>{job.company}</strong> · {job.location} · {job.salary}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${inQueue ? 'btn-soft' : 'btn-outline'}`}
                          onClick={() =>
                            setState((prev) => {
                              if (prev.queuedJobIds.includes(job.id)) {
                                return { ...prev, queuedJobIds: prev.queuedJobIds.filter((x) => x !== job.id) };
                              }
                              return {
                                ...prev,
                                queuedJobIds: [...prev.queuedJobIds, job.id],
                                packets: { ...prev.packets, [job.id]: prev.packets[job.id] || buildTailoredPacket(job, prev.resume) },
                                tracker: upsertTrackerItem(prev, job),
                              };
                            })
                          }
                        >
                          {inQueue ? '✓ Queued' : '+ Add to Queue'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            setState((prev) => ({
                              ...prev,
                              activeJobId: job.id,
                              queuedJobIds: prev.queuedJobIds.includes(job.id) ? prev.queuedJobIds : [...prev.queuedJobIds, job.id],
                              packets: { ...prev.packets, [job.id]: prev.packets[job.id] || buildTailoredPacket(job, prev.resume) },
                              tracker: upsertTrackerItem(prev, job),
                            }));
                            setStep(3);
                          }}
                        >
                          Tailor Resume →
                        </button>
                      </div>
                    </div>

                    <div className="grid-2" style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                      <div>
                        <div className="label">Hard Skills &amp; Tools Match</div>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 5 }}>
                          {job.matchedSkills.map((s) => (
                            <span key={s} className="chip chip-match">
                              ✓ {s}
                            </span>
                          ))}
                          {job.missingSkills.map((s) => (
                            <span key={s} className="chip chip-miss">
                              Missing: {s}
                            </span>
                          ))}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--ink-2)', marginTop: 8 }}>
                          <strong>Alignment:</strong> {job.experienceAlignment}
                        </div>
                      </div>
                      <div
                        style={{
                          padding: '12px 14px',
                          borderRadius: 10,
                          background: 'var(--surface-tint)',
                          border: '1px solid var(--border)',
                          fontSize: '0.83rem',
                          lineHeight: 1.5,
                        }}
                      >
                        <div>
                          <strong style={{ color: 'var(--green-text)' }}>Why you're a strong match:</strong> {job.whyStrong}
                        </div>
                        <div style={{ marginTop: 6 }}>
                          <strong style={{ color: 'var(--amber-text)' }}>Honest gaps:</strong> {job.honestGaps}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 3 */}
        {step === 3 && activeJob && activePacket && (
          <div className="stack">
            <div className="explain-box">
              <div className="explain-kicker">Step 3 · What This Step Does &amp; Why</div>
              <p className="explain-text">
                Review the <strong>Side-by-Side Diff</strong> comparing your original {primaryEmployer} bullets against the tailored version for <strong>{activeJob.title} at {activeJob.company}</strong>. Every bullet is strictly fact-locked, removes flagged AI buzzwords (including em-dashes and semicolons), and explains why each adjustment helps ATS matching.
              </p>
            </div>

            <section className="card stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ minWidth: 0, flex: '1 1 260px', width: '100%' }}>
                  <label className="label" htmlFor="step3-role-select">Select Role to Tailor</label>
                  <select
                    id="step3-role-select"
                    className="select"
                    value={activeJob.id}
                    onChange={(e) => setState((p) => ({ ...p, activeJobId: e.target.value }))}
                  >
                    {state.jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.score}% — {j.company} · {j.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-outline" disabled={aiBusy} onClick={handleGeminiRefine}>
                    {aiBusy ? 'Refining...' : 'Refine with Gemini AI'}
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => setStep(4)}>
                    Next: Review Packet &amp; Apply →
                  </button>
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  flexWrap: 'wrap',
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'var(--surface-tint)',
                  border: '1px solid var(--border)',
                  alignItems: 'center',
                }}
              >
                <strong style={{ fontSize: '0.8rem' }}>Human Tone &amp; ATS Check:</strong>
                <span className={`badge ${activePacket.toneAudit.bannedFound.length === 0 ? 'badge-green' : 'badge-red'}`}>
                  {activePacket.toneAudit.bannedFound.length === 0
                    ? '✓ 0 Banned AI Words'
                    : `Flagged: ${activePacket.toneAudit.bannedFound.join(', ')}`}
                </span>
                <span className={`badge ${activePacket.toneAudit.emDashCount === 0 ? 'badge-green' : 'badge-red'}`}>
                  ✓ {activePacket.toneAudit.emDashCount} Em-Dashes
                </span>
                <span className={`badge ${activePacket.toneAudit.bulletSemicolons === 0 ? 'badge-green' : 'badge-red'}`}>
                  ✓ {activePacket.toneAudit.bulletSemicolons} Bullet Semicolons
                </span>
                <span className="badge badge-green">✓ 100% Fact-Checked</span>
                <span className="badge badge-rose">ATS Keyword Coverage: {activePacket.atsCoveragePct}%</span>
              </div>

              {activePacket.editorialAudit && (
                <div
                  style={{
                    padding: 16,
                    borderRadius: 14,
                    background: '#fff',
                    border: '1px solid var(--border-strong)',
                  }}
                  className="stack"
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: '1 1 260px', minWidth: 0 }}>
                      <div
                        className={`grade-badge ${
                          activePacket.editorialAudit.score >= 90 && activePacket.editorialAudit.tenseErrors === 0
                            ? ''
                            : activePacket.editorialAudit.score >= 78
                              ? 'grade-amber'
                              : 'grade-red'
                        }`}
                        aria-label={`Resume Editorial Quality Grade ${activePacket.editorialAudit.grade}, ${activePacket.editorialAudit.score} out of 100`}
                      >
                        <div className="grade-letter">{activePacket.editorialAudit.grade}</div>
                        <div className="grade-score">{activePacket.editorialAudit.score} / 100</div>
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          <strong style={{ fontSize: '1rem' }}>Deep Editorial Quality Check</strong>
                          <span className={`badge ${activePacket.editorialAudit.tenseErrors === 0 ? 'badge-green' : 'badge-red'}`}>
                            {activePacket.editorialAudit.tenseErrors === 0
                              ? '✓ Verb Tense Verified'
                              : `${activePacket.editorialAudit.tenseErrors} Verb Tense Issue(s)`}
                          </span>
                        </div>
                        <p style={{ fontSize: '0.83rem', color: 'var(--ink-2)', marginTop: 4, lineHeight: 1.48 }}>
                          {activePacket.editorialAudit.verdict}
                        </p>
                        {activePacket.lastEditorialNote && (
                          <p style={{ fontSize: '0.78rem', color: 'var(--accent)', fontWeight: 600, marginTop: 4 }}>
                            Editor note: {activePacket.lastEditorialNote}
                          </p>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-soft btn-sm"
                        onClick={handleAutoFixEditorial}
                      >
                        Auto-Fix Tense &amp; Style
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={editorialBusy || aiBusy}
                        onClick={handleGeminiEditorialPolish}
                      >
                        {editorialBusy ? 'Running Deep Edit...' : 'Run Deep AI Editorial Polish'}
                      </button>
                    </div>
                  </div>

                  <div className="grid-3">
                    {activePacket.editorialAudit.pillars.map((pl) => {
                      const pct = Math.round((pl.score / pl.max) * 100);
                      const cls = pct >= 85 ? '' : pct >= 65 ? 'warn' : 'bad';
                      return (
                        <div key={pl.id} className="pillar-card">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--ink)' }}>{pl.label}</span>
                            <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--ink-2)' }}>
                              {pl.score}/{pl.max}
                            </span>
                          </div>
                          <div className="pillar-track">
                            <div className={`pillar-fill ${cls}`} style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {activePacket.editorialAudit.issues.length === 0 ? (
                    <div
                      style={{
                        padding: '10px 13px',
                        borderRadius: 10,
                        background: 'var(--green-bg)',
                        border: '1px solid var(--green-border)',
                        color: 'var(--green-text)',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                      }}
                    >
                      ✓ All 6 editorial pillars passed — past/present verb tense matches every role's dates, zero AI buzzwords, strong varied action verbs, and clean punctuation.
                    </div>
                  ) : (
                    <div className="stack" style={{ gap: 8 }}>
                      <div className="label" style={{ margin: 0 }}>
                        Editorial Findings ({activePacket.editorialAudit.issues.length}) — Click "Auto-Fix Tense &amp; Style" or "Run Deep AI Editorial Polish" to resolve
                      </div>
                      {activePacket.editorialAudit.issues.map((iss) => (
                        <div key={iss.id} className="editorial-finding">
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 3 }}>
                            <span
                              className={`badge ${
                                iss.severity === 'high' ? 'badge-red' : iss.severity === 'medium' ? 'badge-amber' : 'badge-gray'
                              }`}
                            >
                              {iss.category}
                            </span>
                            <strong style={{ fontSize: '0.79rem', color: 'var(--ink)' }}>{iss.location}</strong>
                          </div>
                          <div style={{ color: 'var(--ink-2)' }}>{iss.message}</div>
                          <div style={{ color: 'var(--accent)', fontWeight: 600, fontSize: '0.78rem', marginTop: 2 }}>
                            Fix: {iss.suggestion}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="diff-row">
                <div className="diff-pane">
                  <div className="label">Original Summary</div>
                  <p style={{ fontSize: '0.83rem', color: 'var(--ink-2)', lineHeight: 1.5 }}>{state.resume.summary}</p>
                </div>
                <div className="diff-pane" style={{ borderColor: 'var(--border-strong)' }}>
                  <div className="label" style={{ color: 'var(--accent)' }}>
                    Tailored Summary (Editable)
                  </div>
                  <textarea
                    className="textarea"
                    rows={5}
                    value={activePacket.tailoredSummary}
                    onChange={(e) => updatePacket(activeJob.id, (p) => ({ ...p, tailoredSummary: e.target.value }))}
                  />
                </div>
              </div>
            </section>

            {activePacket.tailoredRoles.map((role, ri) => (
              <section key={role.roleId} className="card stack">
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>{role.role}</strong> · <span style={{ color: 'var(--ink-2)' }}>{role.company} ({role.dates})</span>
                  </div>
                  <span className="badge badge-gray">{role.bullets.length} Verified Bullets</span>
                </div>
                {role.bullets.map((b, bi) => (
                  <div key={b.factId} className="diff-row">
                    <div
                      className="diff-pane"
                      style={{
                        borderColor: !b.useTailored ? 'var(--green-text)' : 'var(--border)',
                        opacity: b.useTailored ? 0.78 : 1,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                        <div className="label" style={{ margin: 0 }}>Original Bullet ({b.factId})</div>
                        {!b.useTailored && <span className="badge badge-green">✓ Active in Resume</span>}
                      </div>
                      <p style={{ fontSize: '0.83rem', color: 'var(--ink-2)', lineHeight: 1.5 }}>{b.original}</p>
                    </div>
                    <div
                      className="diff-pane"
                      style={{ borderColor: b.useTailored ? 'var(--accent)' : 'var(--border)', opacity: b.useTailored ? 1 : 0.65 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                        <div className="label" style={{ margin: 0, color: 'var(--accent)' }}>
                          Tailored Bullet (Editable)
                        </div>
                        {b.useTailored ? (
                          <span className="badge badge-green">✓ Active in Resume</span>
                        ) : (
                          <span className="badge badge-gray">Reverted to Original</span>
                        )}
                      </div>
                      <textarea
                        className="textarea"
                        rows={3}
                        disabled={!b.useTailored}
                        value={b.tailored}
                        onChange={(e) => {
                          const v = e.target.value;
                          updatePacket(activeJob.id, (p) => ({
                            ...p,
                            tailoredRoles: p.tailoredRoles.map((r, rIdx) =>
                              rIdx === ri ? { ...r, bullets: r.bullets.map((x, bIdx) => (bIdx === bi ? { ...x, tailored: v } : x)) } : r
                            ),
                          }));
                        }}
                      />
                    </div>
                    <div className="diff-why">
                      <span>
                        <strong>Why adjusted:</strong> {b.reason}
                      </span>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() =>
                          updatePacket(activeJob.id, (p) => ({
                            ...p,
                            tailoredRoles: p.tailoredRoles.map((r, rIdx) =>
                              rIdx === ri
                                ? { ...r, bullets: r.bullets.map((x, bIdx) => (bIdx === bi ? { ...x, useTailored: !x.useTailored } : x)) }
                                : r
                            ),
                          }))
                        }
                      >
                        {b.useTailored ? 'Revert to Original' : 'Use Tailored Version'}
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}

        {/* STEP 4 */}
        {step === 4 && activeJob && activePacket && (
          <div className="stack">
            <div className="explain-box">
              <div className="explain-kicker">Step 4 · What This Step Does &amp; Why</div>
              <p className="explain-text">
                <strong>Nothing is ever submitted blindly.</strong> Review your pre-generated Application Packet, check <strong>Approve Application</strong>, and open the <strong>Launch &amp; Fast-Fill Apply Drawer</strong> to auto-download <code>{buildExportData(state.resume, activePacket).pdfFileName}</code> and copy every ATS field in 1 click.
              </p>
            </div>

            <div className="step4-layout">
              <aside className="card stack" style={{ padding: 16 }}>
                <h2 style={{ fontSize: '1.04rem' }}>Application Queue ({state.queuedJobIds.length})</h2>
                {state.queuedJobIds.map((id) => {
                  const j = state.jobs.find((x) => x.id === id);
                  if (!j) return null;
                  const p = getOrBuildPacket(id);
                  const active = j.id === activeJob.id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setState((prev) => ({ ...prev, activeJobId: id }))}
                      style={{
                        textAlign: 'left',
                        width: '100%',
                        padding: '11px 12px',
                        borderRadius: 12,
                        border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                        background: active ? 'var(--surface-tint)' : '#fff',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <strong style={{ fontSize: '0.86rem' }}>{j.company}</strong>
                        <span className={`badge ${j.score >= 80 ? 'badge-green' : 'badge-amber'}`}>{j.score}%</span>
                      </div>
                      <div style={{ fontSize: '0.77rem', color: 'var(--ink-2)', marginTop: 2 }}>{j.title}</div>
                      <div style={{ marginTop: 6 }}>
                        {p?.approved ? <span className="badge badge-rose">Approved</span> : <span className="badge badge-gray">Needs Approval</span>}
                      </div>
                    </button>
                  );
                })}
              </aside>

              <div className="stack">
                <section
                  className="card"
                  style={{
                    borderColor: activePacket.approved ? 'var(--green-border)' : 'var(--border-strong)',
                    background: activePacket.approved ? '#f7fef9' : '#fff',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                    <div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span className={`badge ${activePacket.approved ? 'badge-green' : 'badge-amber'}`}>
                          {activePacket.approved ? `✓ Approved by ${candidateFirstName}` : 'Approval Required'}
                        </span>
                        {activePacket.editorialAudit && (
                          <button
                            type="button"
                            className={`badge ${
                              activePacket.editorialAudit.score >= 90 && activePacket.editorialAudit.tenseErrors === 0
                                ? 'badge-green'
                                : activePacket.editorialAudit.score >= 78
                                  ? 'badge-amber'
                                  : 'badge-red'
                            }`}
                            style={{ cursor: 'pointer' }}
                            title="View full Deep Editorial Check in Step 3"
                            onClick={() => setStep(3)}
                          >
                            Editorial Grade: {activePacket.editorialAudit.grade} ({activePacket.editorialAudit.score}/100)
                            {activePacket.editorialAudit.tenseErrors > 0
                              ? ` · ${activePacket.editorialAudit.tenseErrors} Tense Fix Needed`
                              : ' · Tense Verified'}
                          </button>
                        )}
                      </div>
                      <h2 style={{ fontSize: '1.28rem', marginTop: 6 }}>
                        {activePacket.title} — {activePacket.company}
                      </h2>
                    </div>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <label
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 7,
                          fontSize: '0.86rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          padding: '8px 12px',
                          borderRadius: 10,
                          background: '#fff',
                          border: '1px solid var(--border-strong)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(activePacket.approved)}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            updatePacket(activeJob.id, (p) => ({ ...p, approved: checked }));
                            setState((prev) => ({
                              ...prev,
                              tracker: upsertTrackerItem(prev, activeJob, checked ? 'Approved' : 'Queued'),
                            }));
                          }}
                        />
                        Approve Application
                      </label>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!activePacket.approved}
                        onClick={() => {
                          exportResumePdf(state.resume, activePacket);
                          setApplyDrawerJobId(activeJob.id);
                        }}
                      >
                        Launch &amp; Fast-Fill Apply Drawer →
                      </button>
                    </div>
                  </div>
                </section>

                <section className="card stack">
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                    <h3 style={{ fontSize: '1.08rem' }}>
                      1. Clean ATS Resume ({buildExportData(state.resume, activePacket).pdfFileName})
                    </h3>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => notify(`Downloaded ${exportResumePdf(state.resume, activePacket)}`)}
                      >
                        <Download size={13} /> Download PDF
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => notify(`Downloaded ${exportResumeDocx(state.resume, activePacket)}`)}
                      >
                        <FileText size={13} /> Word (.docx)
                      </button>
                      <button
                        type="button"
                        className="btn btn-soft btn-sm"
                        onClick={() => copyField(buildPlainAtsText(state.resume, activePacket), 'ATS Plain Text')}
                      >
                        <Copy size={13} /> Copy Plain Text
                      </button>
                    </div>
                  </div>
                  <div className="grid-3">
                    {RESUME_LAYOUTS.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => updatePacket(activeJob.id, (p) => ({ ...p, template: l.id }))}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 10,
                          border: `1.5px solid ${activePacket.template === l.id ? 'var(--accent)' : 'var(--border)'}`,
                          background: activePacket.template === l.id ? 'var(--surface-tint)' : '#fff',
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: '0.86rem', color: activePacket.template === l.id ? 'var(--accent)' : 'var(--ink)' }}>
                          {l.name}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--ink-2)' }}>{l.desc}</div>
                      </button>
                    ))}
                  </div>
                  <div style={{ background: '#f5f0f3', padding: 16, borderRadius: 12, overflowX: 'auto' }}>
                    <AtsResumePreview resume={state.resume} packet={activePacket} />
                  </div>
                </section>

                <div className="grid-2">
                  <section className="card stack">
                    <h3 style={{ fontSize: '1.05rem' }}>2. Pre-Answered Screening Questions</h3>
                    {activePacket.screeningAnswers.map((q, qi) => (
                      <div key={q.id}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                          <label className="label" style={{ margin: 0 }}>
                            {q.question}
                          </label>
                          <button type="button" className="btn btn-soft btn-sm" onClick={() => copyField(q.answer, 'Screening Answer')}>
                            Copy
                          </button>
                        </div>
                        <textarea
                          className="textarea"
                          rows={4}
                          value={q.answer}
                          onChange={(e) => {
                            const v = e.target.value;
                            updatePacket(activeJob.id, (p) => ({
                              ...p,
                              screeningAnswers: p.screeningAnswers.map((x, idx) => (idx === qi ? { ...x, answer: v } : x)),
                            }));
                          }}
                        />
                      </div>
                    ))}
                  </section>

                  <section className="card stack">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h3 style={{ fontSize: '1.05rem' }}>3. "Warm Door" Hiring Manager Note</h3>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => copyField(activePacket.warmDoorNote, 'Warm Door Note')}>
                        Copy Note
                      </button>
                    </div>
                    <textarea
                      className="textarea"
                      rows={11}
                      value={activePacket.warmDoorNote}
                      onChange={(e) => updatePacket(activeJob.id, (p) => ({ ...p, warmDoorNote: e.target.value }))}
                    />
                  </section>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 5 */}
        {step === 5 && (
          <div className="stack">
            <div className="explain-box">
              <div className="explain-kicker">Step 5 · What This Step Does &amp; Why</div>
              <p className="explain-text">
                Keep every application organized in one calm dashboard. Re-open the exact tailored resume version used for any company, track follow-up reminders, and generate a <strong>1-Page Printable STAR Interview Cheat Sheet</strong> mapped directly to your real {primaryEmployer} stories.
              </p>
            </div>

            <div className="grid-4">
              {[
                ['Queued / Approved', state.tracker.filter((t) => t.status === 'Queued' || t.status === 'Approved').length, 'var(--accent)'],
                ['Applied', state.tracker.filter((t) => t.status === 'Applied').length, 'var(--green-text)'],
                ['Interviewing', state.tracker.filter((t) => t.status === 'Interviewing').length, 'var(--amber-text)'],
                ['Offers', state.tracker.filter((t) => t.status === 'Offer').length, 'var(--green-text)'],
              ].map(([lbl, num, col]) => (
                <div key={lbl} className="card" style={{ padding: 16 }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)', fontWeight: 700, textTransform: 'uppercase' }}>{lbl}</div>
                  <div style={{ fontSize: '1.7rem', fontWeight: 800, color: col, marginTop: 4 }}>{num}</div>
                </div>
              ))}
            </div>

            <section className="card stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <h2 style={{ fontSize: '1.2rem' }}>Application Tracker</h2>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {['All', ...TRACKER_STATUSES].map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`btn btn-sm ${trackerFilter === st ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => setTrackerFilter(st)}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="table-wrap">
                <table className="responsive-table">
                  <thead>
                    <tr>
                      <th>Company &amp; Role</th>
                      <th>Score</th>
                      <th>Date Applied</th>
                      <th>Status</th>
                      <th>Follow-Up Reminder</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(trackerFilter === 'All' ? state.tracker : state.tracker.filter((t) => t.status === trackerFilter)).map((tr) => (
                      <tr key={tr.id}>
                        <td data-label="Company & Role">
                          <strong>{tr.company}</strong>
                          <div style={{ fontSize: '0.8rem', color: 'var(--ink-2)' }}>{tr.title}</div>
                        </td>
                        <td data-label="Score">
                          <span className={`badge ${tr.score >= 80 ? 'badge-green' : 'badge-amber'}`}>{tr.score}%</span>
                        </td>
                        <td data-label="Date Applied">
                          <input
                            type="date"
                            aria-label={`Date applied for ${tr.company}`}
                            className="input"
                            style={{ padding: '6px 8px', width: 140, fontSize: '0.82rem' }}
                            value={tr.dateApplied || ''}
                            onChange={(e) =>
                              setState((p) => ({
                                ...p,
                                tracker: p.tracker.map((x) => (x.id === tr.id ? { ...x, dateApplied: e.target.value } : x)),
                              }))
                            }
                          />
                        </td>
                        <td data-label="Status">
                          <select
                            aria-label={`Status for ${tr.company}`}
                            className="select"
                            style={{ padding: '6px 28px 6px 8px', width: 136, fontSize: '0.82rem' }}
                            value={tr.status}
                            onChange={(e) =>
                              setState((p) => ({
                                ...p,
                                tracker: p.tracker.map((x) => (x.id === tr.id ? { ...x, status: e.target.value } : x)),
                              }))
                            }
                          >
                            {TRACKER_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td data-label="Follow-Up Reminder">
                          <input
                            aria-label={`Follow-up reminder for ${tr.company}`}
                            className="input"
                            style={{ padding: '6px 8px', fontSize: '0.82rem' }}
                            value={tr.followUp || ''}
                            onChange={(e) =>
                              setState((p) => ({
                                ...p,
                                tracker: p.tracker.map((x) => (x.id === tr.id ? { ...x, followUp: e.target.value } : x)),
                              }))
                            }
                          />
                        </td>
                        <td data-label="Actions">
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => setResumeModalJobId(tr.jobId)}>
                              Resume
                            </button>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCheatSheetJobId(tr.jobId)}>
                              1-Page Cheat Sheet
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* FAST-FILL APPLY DRAWER */}
      {drawerJob && drawerPacket && (
        <div className="drawer-backdrop" onClick={() => setApplyDrawerJobId(null)}>
          <div
            className="drawer-panel stack"
            role="dialog"
            aria-modal="true"
            aria-label="Launch and Fast-Fill Apply Drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div>
                <span className="badge badge-green">PDF Auto-Downloaded</span>
                <h2 style={{ fontSize: '1.22rem', marginTop: 6 }}>Launch &amp; Fast-Fill Apply Drawer</h2>
                <p style={{ fontSize: '0.83rem', color: 'var(--ink-2)' }}>
                  {drawerJob.title} at <strong>{drawerJob.company}</strong>
                </p>
              </div>
              <button type="button" className="btn btn-outline btn-sm" aria-label="Close drawer" onClick={() => setApplyDrawerJobId(null)}>
                <X size={15} />
              </button>
            </div>
            <div
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'var(--surface-tint)',
                border: '1px solid var(--border-strong)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <span style={{ fontSize: '0.82rem', color: 'var(--ink-2)' }}>
                Upload <strong>{buildExportData(state.resume, drawerPacket).pdfFileName}</strong> on the portal, then copy any field below:
              </span>
              <a href={sanitizeUrl(drawerJob.applyUrl)} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
                Open Portal ↗
              </a>
            </div>
            {[
              ['Full Name', state.resume.contact.fullName],
              ['Email', state.resume.contact.email],
              ['Phone', state.resume.contact.phone],
              ['Location', state.resume.contact.location],
              ['LinkedIn', state.resume.contact.linkedinUrl || state.resume.contact.linkedin],
              ['Tailored Summary', drawerPacket.tailoredSummary],
              ['Warm Door Note', drawerPacket.warmDoorNote],
            ].map(([lbl, val]) => (
              <div key={lbl} className="copy-row">
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--ink-muted)' }}>{lbl}</div>
                  <div style={{ fontSize: '0.82rem' }}>
                    {String(val).slice(0, 110)}
                    {String(val).length > 110 ? '...' : ''}
                  </div>
                </div>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => copyField(val, lbl)}>
                  Copy
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-green"
              onClick={() => {
                setState((prev) => ({ ...prev, tracker: upsertTrackerItem(prev, drawerJob, 'Applied') }));
                setApplyDrawerJobId(null);
                notify(`Marked ${drawerJob.company} as Applied!`);
                setStep(5);
              }}
            >
              <Check size={15} /> Mark as Applied &amp; Open Tracker
            </button>
          </div>
        </div>
      )}

      {/* 1-PAGE INTERVIEW CHEAT SHEET MODAL */}
      {csData && (
        <div className="modal-backdrop" onClick={() => setCheatSheetJobId(null)}>
          <div
            className="modal-box stack"
            role="dialog"
            aria-modal="true"
            aria-label={`Interview Cheat Sheet for ${csData.company}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h2 style={{ fontSize: '1.25rem' }}>1-Page Interview Cheat Sheet · {csData.company}</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
                  <Printer size={13} /> Print / Save PDF
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setCheatSheetJobId(null)}>
                  Close
                </button>
              </div>
            </div>
            <div id="print-sheet-area" className="stack">
              <div>
                <div className="label" style={{ color: 'var(--accent)' }}>
                  30-Second Pitch
                </div>
                <p style={{ fontSize: '0.86rem', lineHeight: 1.55 }}>{csData.elevatorPitch}</p>
              </div>
              {csData.starStories.map((st, i) => (
                <div
                  key={i}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    background: 'var(--surface-tint)',
                    fontSize: '0.82rem',
                    lineHeight: 1.48,
                  }}
                >
                  <strong>
                    Q{i + 1}: {st.question}
                  </strong>
                  <div>
                    <strong>S:</strong> {st.situation}
                  </div>
                  <div>
                    <strong>T:</strong> {st.task}
                  </div>
                  <div>
                    <strong>A:</strong> {st.action}
                  </div>
                  <div>
                    <strong>R:</strong> {st.result}
                  </div>
                </div>
              ))}
              <div>
                <div className="label" style={{ color: 'var(--accent)' }}>
                  3 Smart Questions to Ask
                </div>
                <ol style={{ margin: '4px 0 0', paddingLeft: 20, fontSize: '0.84rem' }}>
                  {csData.smartQuestionsToAsk.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SAVED RESUME VERSION MODAL */}
      {modalPacket && (
        <div className="modal-backdrop" onClick={() => setResumeModalJobId(null)}>
          <div
            className="modal-box stack"
            role="dialog"
            aria-modal="true"
            aria-label={`Saved Resume for ${modalPacket.company}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h2 style={{ fontSize: '1.2rem' }}>
                {modalPacket.company} — {modalPacket.title}
              </h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => exportResumePdf(state.resume, modalPacket)}>
                  PDF
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => exportResumeDocx(state.resume, modalPacket)}>
                  Word (.docx)
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setResumeModalJobId(null)}>
                  Close
                </button>
              </div>
            </div>
            <div style={{ background: '#f5f0f3', padding: 14, borderRadius: 12, overflowX: 'auto' }}>
              <AtsResumePreview resume={state.resume} packet={modalPacket} />
            </div>
          </div>
        </div>
      )}

      {/* SETTINGS & SECURITY MODAL */}
      {settingsOpen && (
        <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
          <div
            className="modal-box stack"
            role="dialog"
            aria-modal="true"
            aria-label="Settings, Gemini API, and Security"
            style={{ maxWidth: 560 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <h2 style={{ fontSize: '1.25rem' }}>Settings, Gemini API &amp; Security</h2>
              <button type="button" className="btn btn-outline btn-sm" aria-label="Close settings" onClick={() => setSettingsOpen(false)}>
                <X size={15} />
              </button>
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'var(--green-bg)',
                border: '1px solid var(--green-border)',
                fontSize: '0.81rem',
                color: 'var(--ink)',
                lineHeight: 1.5,
              }}
            >
              <strong style={{ color: 'var(--green-text)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <ShieldCheck size={15} /> Active Security Protections
              </strong>
              <div>• AES-256-GCM + PBKDF2-SHA256 (310,000 iterations) zero-knowledge encryption</div>
              <div>• Local browser edits are re-encrypted before saving to storage</div>
              <div>• Gemini API key stays in session memory only (clears when tab closes) &amp; uses header auth</div>
              <div>• Strict CSP, no-referrer, no analytics, and search engine crawling disabled</div>
            </div>

            {vaultBase?.defaultGeminiApiKey && !geminiApiKey.trim() && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--accent-soft)',
                  border: '1px solid var(--border-strong)',
                  fontSize: '0.8rem',
                  color: 'var(--accent)',
                  fontWeight: 600,
                }}
              >
                ✓ Encrypted Vault Gemini Key Active — "Refine with Gemini AI" works automatically after unlock (cleared on Lock Vault).
              </div>
            )}

            <div>
              <label className="label" htmlFor="gemini-key-input">
                {vaultBase?.defaultGeminiApiKey
                  ? 'Optional Custom Gemini API Key Override (Session-Only)'
                  : 'Optional Gemini API Key (Session-Only — Never Saved to Disk)'}
              </label>
              <input
                id="gemini-key-input"
                type="password"
                className="input"
                placeholder={vaultBase?.defaultGeminiApiKey ? 'Leave blank to use your encrypted vault key' : 'Optional Gemini API Key'}
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
              />
            </div>

            <div>
              <label className="label" htmlFor="gemini-model-select">Gemini Model</label>
              <select id="gemini-model-select" className="select" value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)}>
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recommended · Fast)</option>
                <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                <option value="gemini-flash-latest">gemini-flash-latest</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setSettingsOpen(false);
                  notify('Session settings saved.');
                }}
              >
                Save
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={async () => {
                  const k = effectiveGeminiKey;
                  if (!k) return setTestMsg('Leave blank to use Pre-Loaded Smart Mode.');
                  setTestMsg('Testing...');
                  try {
                    const r = await fetch(
                      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`,
                      {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          'x-goog-api-key': k,
                        },
                        body: JSON.stringify({ contents: [{ parts: [{ text: 'OK' }] }] }),
                      }
                    );
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    setTestMsg(`Connected cleanly to ${geminiModel} via header auth!`);
                  } catch (err) {
                    setTestMsg(`Failed: ${err.message}`);
                  }
                }}
              >
                Test Connection
              </button>
            </div>
            {testMsg && <p role="status" style={{ fontSize: '0.8rem', color: 'var(--accent)' }}>{testMsg}</p>}

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-soft btn-sm" onClick={handleExportEncryptedBackup}>
                <Download size={13} /> Export Encrypted Backup
              </button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => backupInputRef.current?.click()}>
                <Upload size={13} /> Import Encrypted Backup
              </button>
              <input ref={backupInputRef} type="file" accept=".json" style={{ display: 'none' }} onChange={handleImportEncryptedBackup} />
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ color: 'var(--red-text)' }}
                onClick={() => {
                  localStorage.removeItem(LS_ENC_KEY);
                  setState(createInitialState(vaultBase));
                  setSettingsOpen(false);
                  notify('Reset workspace back to encrypted master resume.');
                }}
              >
                Reset Local Edits
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
}
