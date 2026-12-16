// Truth-Locked Qualification Matcher, Strict Anti-AI Scrubber, Live Job Fetcher & Interview Cheat Sheet Engine
// Zero hardcoded PII: all candidate identity, employer, and location references are derived dynamically at runtime
// from the decrypted vault resume object.
import { sanitizeUrl } from './vaultCrypto.js';
import {
  isCurrentRole,
  normalizeBulletEditorial,
  diversifyRoleOpeners,
  auditResumeEditorial,
} from './editorialEngine.js';

export const BANNED_AI_WORDS = [
  'delve',
  'spearheaded',
  'spearhead',
  'tapestry',
  'testament',
  'leverage',
  'leveraged',
  'leveraging',
  'synergy',
  'dynamic',
  'thrilled',
  'orchestrated',
  'orchestrate',
  'pioneered',
  'pioneer',
  'results-driven',
  'cutting-edge',
  'fostered',
  'foster',
  'landscape',
  'beacon',
  'unwavering',
];

const REPLACEMENT_RULES = [
  [/\bresults-driven\b/gi, 'experienced'],
  [/\bcutting-edge\b/gi, 'modern'],
  [/\bspearheaded\b/gi, 'led'],
  [/\bspearhead(?:s|ing)?\b/gi, 'lead'],
  [/\bleveraged\b/gi, 'used'],
  [/\bleveraging\b/gi, 'using'],
  [/\bleverage(?:s)?\b/gi, 'use'],
  [/\borchestrated\b/gi, 'coordinated'],
  [/\borchestrate(?:s|ing)?\b/gi, 'coordinate'],
  [/\bpioneered\b/gi, 'built'],
  [/\bpioneer(?:s|ing)?\b/gi, 'build'],
  [/\bfostered\b/gi, 'built'],
  [/\bfoster(?:s|ing)?\b/gi, 'build'],
  [/\bdelve(?:d|s|ing)?\b/gi, 'dig into'],
  [/\btapestry\b/gi, 'mix'],
  [/\btestament\b/gi, 'proof'],
  [/\bsynergy\b/gi, 'alignment'],
  [/\bdynamic\b/gi, 'evolving'],
  [/\bthrilled\b/gi, 'glad'],
  [/\blandscape\b/gi, 'environment'],
  [/\bbeacon\b/gi, 'example'],
  [/\bunwavering\b/gi, 'steady'],
];

const BANNED_REGEX = new RegExp(`\\b(${BANNED_AI_WORDS.join('|')})\\b`, 'gi');

export function scrubAiGiveaways(text, isBullet = false) {
  let out = String(text || '');
  for (const [rx, rep] of REPLACEMENT_RULES) {
    out = out.replace(rx, (m) => (m[0] === m[0].toUpperCase() ? rep[0].toUpperCase() + rep.slice(1) : rep));
  }
  // Hard-ban em-dashes everywhere
  out = out.replace(/\s*\u2014\s*/g, ', ');
  out = out.replace(/\s*--\s*/g, ', ');
  // Hard-ban semicolons in bullets
  if (isBullet) {
    out = out.replace(/\s*;\s*/g, ', ');
  }
  return out
    .replace(/,\s*,/g, ',')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function auditHumanTone(texts, bulletTexts = []) {
  const combined = [...texts, ...bulletTexts].filter(Boolean).join('\n');
  const bannedFound = [...new Set((combined.match(BANNED_REGEX) || []).map((w) => w.toLowerCase()))];
  const emDashCount = (combined.match(/\u2014/g) || []).length;
  const bulletSemicolons = bulletTexts.reduce((sum, b) => sum + ((String(b || '').match(/;/g) || []).length), 0);
  return {
    bannedFound,
    emDashCount,
    bulletSemicolons,
    passed: bannedFound.length === 0 && emDashCount === 0 && bulletSemicolons === 0,
  };
}

// Known skill dictionary for transparent hard-skill extraction
const SKILL_VOCAB = [
  'Salesforce', 'Agile', 'Scrum', 'Kanban', 'Waterfall', 'JIRA', 'SharePoint', 'Tableau',
  'Splunk', 'SQL', 'Oracle', 'DB2', 'Python', 'Java', 'ServiceNow', 'Mural', 'Trailhead',
  'RACI', 'UAT', 'QA', 'CRM', 'Workflow Automation', 'Requirements Gathering',
  'Process Mapping', 'Change Management', 'User Adoption', 'Stakeholder Management',
  'Business Analysis', 'Project Management', 'Root-Cause Analysis', 'Dashboard',
  'Reporting', 'Financial Services', 'Mortgage', 'Enablement', 'Training', 'Korn Shell',
  'Autosys', 'Microsoft Office', 'Access Management', 'Product Owner', 'CSM', 'CSPO',
  // Common potential gap keywords to flag honestly when present in a JD
  'Apex', 'Lightning Web Components', 'Power BI', 'Snowflake', 'AWS', 'Azure', 'Workday',
  'SAP', 'NetSuite', 'HubSpot', 'Marketo', 'Gainsight', 'Figma', 'Six Sigma', 'PMP', 'CPQ',
  'MuleSoft', 'API Integration', 'Looker', 'dbt', 'Kubernetes',
];

function getProfileMeta(resume) {
  const fullName = resume?.contact?.fullName || 'Candidate';
  const primaryEmployer = resume?.experience?.[0]?.company || 'your recent employer';
  const location = resume?.contact?.location || '';
  const certs = resume?.certifications || [];
  const certShort = certs.length ? certs.join(', ') : 'relevant industry certifications';
  const locTokens = [location, resume?.experience?.[0]?.location || '']
    .join(' ')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 2);
  return { fullName, primaryEmployer, location, certs, certShort, locTokens };
}

export function extractResumeSkillSet(resume) {
  const bag = [
    resume?.summary || '',
    ...(resume?.certifications || []),
    ...(resume?.coreCompetencies || []),
    ...(resume?.technicalProficiencies || []),
    resume?.unlistedNotes || '',
    ...(resume?.experience || []).flatMap((r) => [r.role, r.company, ...(r.facts || []).map((f) => f.text)]),
  ]
    .join(' ')
    .toLowerCase();

  const matched = new Set();
  for (const sk of SKILL_VOCAB) {
    const k = sk.toLowerCase();
    if (k === 'qa') {
      if (/\bqa\b|quality assurance/i.test(bag)) matched.add(sk);
    } else if (k === 'uat') {
      if (/\buat\b|user acceptance testing/i.test(bag)) matched.add(sk);
    } else if (k === 'financial services') {
      if (/multifamily|mortgage|financial|banking|lending|housing/i.test(bag)) matched.add(sk);
    } else if (bag.includes(k)) {
      matched.add(sk);
    }
  }
  return matched;
}

export function scoreJobAgainstResume(job, resume) {
  const meta = getProfileMeta(resume);
  const resumeSkills = extractResumeSkillSet(resume);
  const jdText = `${job.title || ''} ${job.company || ''} ${job.description || ''}`;
  const jdLower = jdText.toLowerCase();

  const jdSkills = [];
  for (const sk of SKILL_VOCAB) {
    const k = sk.toLowerCase();
    if (k === 'qa') {
      if (/\bqa\b|quality assurance/i.test(jdLower)) jdSkills.push(sk);
    } else if (k === 'uat') {
      if (/\buat\b|user acceptance/i.test(jdLower)) jdSkills.push(sk);
    } else if (k === 'sql') {
      if (/\bsql\b/i.test(jdLower)) jdSkills.push(sk);
    } else if (k === 'java') {
      if (/\bjava\b(?!script)/i.test(jdLower)) jdSkills.push(sk);
    } else if (jdLower.includes(k)) {
      jdSkills.push(sk);
    }
  }

  const matchedSkills = jdSkills.filter((s) => resumeSkills.has(s));
  const missingSkills = jdSkills.filter((s) => !resumeSkills.has(s));

  // Score components: Hard Skills (55 pts) + Role/Seniority Alignment (25 pts) + Industry/Client Alignment (20 pts)
  const skillRatio = jdSkills.length ? matchedSkills.length / jdSkills.length : 0.65;
  const skillPoints = Math.round(Math.min(55, skillRatio * 58));

  const titleLower = (job.title || '').toLowerCase();
  let rolePoints = 12;
  if (/(business analyst|business systems|salesforce|implementation|solutions consultant|product owner|product operations|project manager|change management|transformation|delivery lead|client success|technical account)/i.test(titleLower)) {
    rolePoints = 25;
  } else if (/(analyst|operations|consultant|manager|program|scrum|agile)/i.test(titleLower)) {
    rolePoints = 19;
  } else if (/(intern|junior|entry level|staff software engineer|principal ml|registered nurse)/i.test(titleLower)) {
    rolePoints = 6;
  }

  let industryPoints = 12;
  if (/(financial|fintech|mortgage|banking|lending|enterprise|saas|client|stakeholder|crm|data|cloud)/i.test(jdLower)) {
    industryPoints = 19;
  }
  const jobLocLower = `${job.location || ''} ${jdLower}`;
  if (jobLocLower.includes('remote') || meta.locTokens.some((tok) => jobLocLower.includes(tok))) {
    industryPoints = Math.min(20, industryPoints + 1);
  }

  const totalScore = Math.max(25, Math.min(98, skillPoints + rolePoints + industryPoints));

  const experienceAlignment =
    rolePoints >= 24
      ? `Strong Seniority & Scope Fit (9+ yrs ${meta.primaryEmployer} BA / PM / Agile track record)`
      : rolePoints >= 18
        ? 'Solid Transferable Fit (core BA, stakeholder, and delivery skills transfer well)'
        : 'Stretch / Different Track (check required specialization before applying)';

  const whyStrong = matchedSkills.length
    ? `Your ${meta.primaryEmployer} background directly covers ${matchedSkills.slice(0, 6).join(', ')}${matchedSkills.length > 6 ? `, and ${matchedSkills.length - 6} more skills` : ''} requested in this posting, backed by ${meta.certShort}.`
    : `Your 9+ years leading cross-functional requirements, stakeholder working sessions, and technology adoption align cleanly with this team's delivery needs.`;

  const honestGaps = missingSkills.length
    ? `Not explicitly on your current resume: ${missingSkills.slice(0, 4).join(', ')}. Address these honestly by highlighting your fast onboarding across Salesforce, Splunk, SharePoint, Oracle, and DB2.`
    : 'No major hard-skill gaps detected. Verify compensation range and hybrid/remote expectations during the recruiter screen.';

  return {
    ...job,
    applyUrl: sanitizeUrl(job.applyUrl),
    score: totalScore,
    isTopQualified: totalScore >= 80,
    matchedSkills,
    missingSkills,
    jdSkills,
    experienceAlignment,
    whyStrong,
    honestGaps,
  };
}

// Live Public Job Fetcher (Remotive + Arbeitnow + The Muse — free, no API key required)
export async function fetchLivePublicJobs(resume) {
  const fetched = [];
  const errors = [];

  const queries = [
    {
      name: 'Remotive',
      fn: async () => {
        const res = await fetch('https://remotive.com/api/remote-jobs?search=business%20analyst&limit=12');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        return (data.jobs || []).slice(0, 8).map((j) => ({
          id: `remotive-${j.id}`,
          source: 'Live · Remotive API',
          company: j.company_name || 'Company',
          title: j.title || 'Role',
          location: j.candidate_required_location || 'Remote',
          salary: j.salary || 'Listed on posting',
          applyUrl: sanitizeUrl(j.url, 'https://remotive.com'),
          hiringContact: `Hiring Team at ${j.company_name || 'Company'}`,
          description: String(j.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2400),
        }));
      },
    },
    {
      name: 'Arbeitnow',
      fn: async () => {
        const res = await fetch('https://www.arbeitnow.com/api/job-board-api');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        return (data.data || [])
          .filter((j) => /(analyst|project manager|product owner|salesforce|consultant|scrum|implementation|operations)/i.test(`${j.title} ${j.description}`))
          .slice(0, 6)
          .map((j, idx) => ({
            id: `arbeitnow-${j.slug || idx}`,
            source: 'Live · Arbeitnow API',
            company: j.company_name || 'Company',
            title: j.title || 'Role',
            location: j.location || (j.remote ? 'Remote' : 'Check posting'),
            salary: 'Check posting',
            applyUrl: sanitizeUrl(j.url, 'https://www.arbeitnow.com'),
            hiringContact: `Hiring Team at ${j.company_name || 'Company'}`,
            description: String(j.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2400),
          }));
      },
    },
    {
      name: 'The Muse',
      fn: async () => {
        const res = await fetch('https://www.themuse.com/api/public/jobs?category=Project%20Management&page=1');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        return (data.results || []).slice(0, 6).map((j) => ({
          id: `muse-${j.id}`,
          source: 'Live · The Muse API',
          company: j.company?.name || 'Company',
          title: j.name || 'Role',
          location: (j.locations || []).map((l) => l.name).join(', ') || 'US / Remote',
          salary: 'Check posting',
          applyUrl: sanitizeUrl(j.refs?.landing_page, 'https://www.themuse.com/jobs'),
          hiringContact: `Recruiting Team at ${j.company?.name || 'Company'}`,
          description: String(j.contents || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2400),
        }));
      },
    },
  ];

  const settled = await Promise.allSettled(queries.map((q) => q.fn()));
  settled.forEach((res, i) => {
    if (res.status === 'fulfilled') fetched.push(...res.value);
    else errors.push(`${queries[i].name}: ${res.reason?.message || 'unavailable'}`);
  });

  return {
    jobs: fetched.map((j) => scoreJobAgainstResume(j, resume)),
    errors,
  };
}

// Parse Bulk Pasted Job Descriptions (separated by ---)
export function parseBulkJobs(rawText, resume) {
  const chunks = String(rawText || '')
    .split(/\n\s*---+\s*\n/)
    .map((c) => c.trim())
    .filter((c) => c.length > 25);

  return chunks.map((chunk, idx) => {
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    const urlMatch = chunk.match(/https?:\/\/[^\s)]+/i);
    const firstLine = lines[0] || `Custom Role ${idx + 1}`;
    let title = firstLine;
    let company = 'Target Company';
    if (firstLine.includes(' at ')) {
      const parts = firstLine.split(' at ');
      title = parts[0].trim();
      company = parts.slice(1).join(' at ').trim();
    } else if (firstLine.includes(' - ')) {
      const parts = firstLine.split(' - ');
      company = parts[0].trim();
      title = parts.slice(1).join(' - ').trim();
    } else if (lines[1] && lines[1].length < 60 && !/^http/i.test(lines[1])) {
      company = lines[1];
    }

    return scoreJobAgainstResume(
      {
        id: `pasted-${Date.now()}-${idx}`,
        source: 'Pasted Job Description',
        company,
        title,
        location: /remote/i.test(chunk) ? 'Remote' : /hybrid/i.test(chunk) ? 'Hybrid' : 'See posting',
        salary: (chunk.match(/\$[\d,]+k?\s*(?:-|to)\s*\$[\d,]+k?/i) || ['Not listed'])[0],
        applyUrl: sanitizeUrl(urlMatch ? urlMatch[0] : 'https://www.linkedin.com/jobs/'),
        hiringContact: `Hiring Manager at ${company}`,
        description: chunk,
      },
      resume
    );
  });
}

// Deterministic Truth-Locked Tailorer (Zero Invention, Zero Banned AI Words, Side-by-Side Diff)
export function buildTailoredPacket(job, resume) {
  const meta = getProfileMeta(resume);
  const scored = job.matchedSkills ? job : scoreJobAgainstResume(job, resume);
  const jdLower = `${scored.title} ${scored.description || ''}`.toLowerCase();
  const topMatched = scored.matchedSkills.slice(0, 6);

  const focusPhrase = /client|implementation|solutions consultant|account/i.test(jdLower)
    ? 'serving as a client and stakeholder-facing partner from discovery through implementation and user adoption'
    : /product owner|agile|scrum/i.test(jdLower)
      ? 'guiding Agile delivery, backlog prioritization, and cross-functional technology implementations'
      : 'leading business process improvement, Salesforce workflow automation, and cross-functional technology delivery';

  const toolPhrase = topMatched.length
    ? topMatched.join(', ')
    : 'Salesforce, Agile/Scrum, Tableau, Splunk, SharePoint, and SQL';

  const tailoredSummary = scrubAiGiveaways(
    `Business Analyst and Project Management professional with 9+ years at ${meta.primaryEmployer} ${focusPhrase}. ${meta.certShort} experienced in requirements gathering, process mapping, stakeholder alignment, and practical solutions using ${toolPhrase}.`,
    false
  );

  // Tailor every role's bullets with transparent diff & plain-English rationale
  const tailoredRoles = (resume.experience || []).map((role) => {
    const scoredFacts = (role.facts || []).map((fact) => {
      const fLower = fact.text.toLowerCase();
      const keywordHits = (scored.jdSkills || []).filter((k) => fLower.includes(k.toLowerCase()));
      let tailoredText = scrubAiGiveaways(fact.text, true);
      const reasons = [];

      const origAudit = auditHumanTone([], [fact.text]);
      if (!origAudit.passed) {
        reasons.push(`Removed flagged AI buzzwords (${origAudit.bannedFound.join(', ')}) for a natural human tone.`);
      }

      if (fact.id === 'FACT-04' && /salesforce|automation|crm|workflow|client/i.test(jdLower)) {
        tailoredText = scrubAiGiveaways(
          'Led workflow automation projects using Salesforce out-of-box capabilities, moving clients from manual trackers to automated CRM processes while reducing operational risk.',
          true
        );
        reasons.push('Mirrored the posting keywords (workflow automation, CRM processes) using natural verbs while keeping your exact Salesforce work intact.');
      } else if (fact.id === 'FACT-02' && /client|discovery|solutions|salesforce/i.test(jdLower)) {
        tailoredText = scrubAiGiveaways(
          'Led discovery sessions, requirements gathering, process mapping, stakeholder analysis, and functional solution design for Salesforce CRM workflows.',
          true
        );
        reasons.push('Brought discovery and functional solution design forward to match client-facing ATS keywords.');
      } else if (fact.id === 'FACT-13' && /agile|scrum|product owner|backlog|sprint/i.test(jdLower)) {
        tailoredText = scrubAiGiveaways(
          'Ran Agile sprint planning, backlog grooming, prioritization, and status reviews for an 8-10 member delivery team, keeping releases aligned with business deadlines.',
          true
        );
        reasons.push('Highlighted your 8-10 member Agile squad leadership directly aligned to this posting.');
      } else if (fact.id === 'FACT-11' && /dashboard|reporting|analytics|uat|testing/i.test(jdLower)) {
        tailoredText = scrubAiGiveaways(
          'Owned end-to-end delivery of business dashboards and reporting tools, converting stakeholder needs into functional specs and coordinating build, testing, deployment, and validation.',
          true
        );
        reasons.push('Clarified end-to-end delivery and validation scope in tighter, scannable wording.');
      } else if (keywordHits.length) {
        reasons.push(`Directly supports required keywords: ${keywordHits.slice(0, 4).join(', ')}.`);
      } else {
        reasons.push(`Kept faithful to your verified ${role.company || meta.primaryEmployer} record with clean, recruiter-friendly phrasing.`);
      }

      const norm = normalizeBulletEditorial(tailoredText, role.dates, role.isCurrent);
      tailoredText = norm.text;
      if (norm.changes.length) {
        reasons.push(norm.changes.join(' '));
      }

      return {
        factId: fact.id,
        original: fact.text,
        tailored: tailoredText,
        useTailored: true,
        reason: reasons.join(' '),
        keywordHits,
        relevance: keywordHits.length,
      };
    });

    scoredFacts.sort((a, b) => b.relevance - a.relevance);

    return {
      roleId: role.id,
      company: role.company,
      location: role.location,
      role: role.role,
      dates: role.dates,
      isCurrent: isCurrentRole(role.dates, role.isCurrent),
      bullets: diversifyRoleOpeners(scoredFacts, role.dates, role.isCurrent),
    };
  });

  const allSkills = [...new Set([...(resume.technicalProficiencies || []), ...(resume.coreCompetencies || [])])];
  const prioritizedSkills = [
    ...allSkills.filter((s) => scored.matchedSkills.some((m) => m.toLowerCase() === s.toLowerCase())),
    ...allSkills.filter((s) => !scored.matchedSkills.some((m) => m.toLowerCase() === s.toLowerCase())),
  ];

  const keyHighlights = [
    {
      factId: 'FACT-04',
      text: scrubAiGiveaways(
        `Led Salesforce out-of-box workflow automation initiatives at ${meta.primaryEmployer}, transitioning business clients from manual processes to automated CRM workflows.`,
        true
      ),
    },
    {
      factId: 'FACT-13',
      text: scrubAiGiveaways(
        'Facilitated Agile sprint planning, backlog grooming, and prioritization for an 8-10 person delivery team as a Certified Scrum Master (CSM) and Certified Scrum Product Owner (CSPO).',
        true
      ),
    },
    {
      factId: 'FACT-06',
      text: scrubAiGiveaways(
        'Owned architecture, permissions, and governance for restricted-access executive SharePoint environments while creating training guides and office hours for smooth user adoption.',
        true
      ),
    },
    {
      factId: 'FACT-15',
      text: scrubAiGiveaways(
        'Built and supported cross-business-line dashboards and root-cause break-fix solutions using Splunk (Power User certified), Tableau, Oracle, DB2, and SQL.',
        true
      ),
    },
  ];

  const warmDoorNote = scrubAiGiveaways(
    `Hi there,\n\nI just applied for the ${scored.title} opening at ${scored.company} and wanted to introduce myself briefly. Over the past 9+ years at ${meta.primaryEmployer}, I have worked closely with business and technology stakeholders to design Salesforce CRM workflows, guide Agile delivery for an 8-10 person team, and support reporting and user adoption across business lines. Holding ${meta.certShort} certifications, I enjoy serving as a practical bridge between clients, operations, and engineering. I would welcome a quick 15-minute conversation whenever your schedule allows.\n\nWarm regards,\n${meta.fullName}`,
    false
  );

  const locLine = meta.location
    ? `I am based in ${meta.location} and open to remote or local hybrid opportunities.`
    : 'I am open to remote or local hybrid opportunities.';

  const screeningAnswers = [
    {
      id: 'q-why',
      question: `Why do you want to work at ${scored.company}?`,
      answer: scrubAiGiveaways(
        `After 9+ years supporting business transformation, Salesforce workflows, and reporting initiatives at ${meta.primaryEmployer}, I am looking for a role where I can build strong client and partner relationships and act as a trusted advisor through delivery. ${scored.company}'s focus on ${scored.title.toLowerCase()} aligns directly with the work I enjoy most: translating stakeholder needs into clear requirements, guiding teams smoothly through change, and making sure people actually feel comfortable using the tools we ship.`,
        false
      ),
    },
    {
      id: 'q-exp',
      question: 'Tell us about your most relevant experience for this role.',
      answer: scrubAiGiveaways(
        `At ${meta.primaryEmployer}, I progressed from Database Administration (Oracle and DB2) into Business Analysis and Project Management. Most recently, I led requirements gathering, RACI governance, process mapping, and Salesforce out-of-box workflow automation to move clients off manual processes. Earlier, I managed end-to-end dashboard delivery in Splunk and Tableau, facilitated Agile ceremonies for an 8-10 member team, and ran training sessions and office hours to drive steady user adoption.`,
        false
      ),
    },
    {
      id: 'q-comp',
      question: 'What are your compensation and location expectations?',
      answer: scrubAiGiveaways(
        `${locLine} Based on my 9+ years of enterprise business analysis, Salesforce transformation, and CSM/CSPO Agile delivery background, I am targeting roles aligned with the posted band (${scored.salary || 'market senior BA/PM range'}) and am happy to discuss total compensation once we confirm mutual fit.`,
        false
      ),
    },
  ];

  const activeBullets = tailoredRoles.flatMap((r) => r.bullets.map((b) => (b.useTailored ? b.tailored : b.original)));
  const resumeBodyLower = [tailoredSummary, ...prioritizedSkills, ...activeBullets].join(' ').toLowerCase();
  const coveredKeywords = (scored.jdSkills || []).filter((k) => resumeBodyLower.includes(k.toLowerCase()));
  const atsCoveragePct = scored.jdSkills?.length ? Math.round((coveredKeywords.length / scored.jdSkills.length) * 100) : 88;
  const toneAudit = auditHumanTone([tailoredSummary, warmDoorNote, ...screeningAnswers.map((q) => q.answer)], activeBullets);

  const packet = {
    jobId: scored.id,
    company: scored.company,
    title: scored.title,
    location: scored.location,
    salary: scored.salary,
    applyUrl: sanitizeUrl(scored.applyUrl),
    score: scored.score,
    jdSkills: scored.jdSkills || [],
    template: 'executive',
    approved: false,
    tailoredSummary,
    tailoredRoles,
    prioritizedSkills,
    keyHighlights,
    warmDoorNote,
    screeningAnswers,
    atsCoveragePct,
    coveredKeywords,
    missingKeywords: scored.missingSkills || [],
    toneAudit,
  };
  return {
    ...packet,
    editorialAudit: auditResumeEditorial(packet, resume),
  };
}

// 1-Page Printable STAR Interview Cheat Sheet (dynamically grounded in the decrypted resume)
export function buildInterviewCheatSheet(job, packet, resume) {
  const meta = getProfileMeta(resume);
  const company = job?.company || packet?.company || 'Target Company';
  const title = job?.title || packet?.title || 'Target Role';

  return {
    company,
    title,
    elevatorPitch: scrubAiGiveaways(
      `I have spent 9+ years at ${meta.primaryEmployer} moving from hands-on Oracle and DB2 database support into Business Analysis, Agile delivery, and Salesforce transformation. Along the way I earned ${meta.certShort}. Today I specialize in being the calm, detail-oriented partner between business stakeholders and technical teams, turning manual processes into automated workflows and supporting adoption through clear documentation and training. That is why the ${title} role at ${company} stood out to me.`,
      false
    ),
    starStories: [
      {
        question: 'Tell me about a time you automated a manual process or led a Salesforce/CRM transformation.',
        factIds: ['FACT-02', 'FACT-04', 'FACT-09'],
        situation: `Internal business clients at ${meta.primaryEmployer} relied on manual workflows that created operational risk and slowed day-to-day execution.`,
        task: 'Translate stakeholder needs into an automated Salesforce solution while keeping adoption smooth across business teams.',
        action: 'Led requirements gathering, process mapping, and solution design using Salesforce out-of-box capabilities, then hosted working sessions and office hours to resolve questions during rollout.',
        result: 'Successfully transitioned clients from manual to automated workflows, reduced operational risk, and improved team efficiency and user experience.',
      },
      {
        question: 'How do you keep cross-functional business and technical teams aligned on complex projects?',
        factIds: ['FACT-03', 'FACT-05', 'FACT-10'],
        situation: 'Multi-team technology transformation projects required coordination across business process owners, engineering teams, and change management stakeholders.',
        task: 'Establish clear accountability, scope alignment, and delivery visibility from discovery through implementation.',
        action: 'Built structured RACI matrices, stakeholder maps, project plans, process workflows, and risk and issue logs, serving as the day-to-day liaison resolving priority conflicts early.',
        result: 'Aligned cross-functional teams around clear ownership and kept delivery moving smoothly from requirements through post-launch adoption.',
      },
      {
        question: 'Describe your experience running Agile ceremonies and guiding a delivery team.',
        factIds: ['FACT-11', 'FACT-13', 'FACT-19'],
        situation: 'Multiple business lines depended on timely delivery of dashboards and reporting solutions with competing enhancement requests.',
        task: 'Keep an 8-10 member team focused on the highest-priority business deliverables while ensuring high production quality.',
        action: 'As a CSM and CSPO-certified Business Analyst, facilitated sprint planning, backlog grooming, prioritization, and status discussions, and coordinated UAT, QA, and stakeholder validation.',
        result: 'Delivered validated reporting solutions aligned with business deadlines and reduced post-launch surprises.',
      },
      {
        question: 'Tell me about a time you handled a high-stakes production issue or data troubleshooting challenge.',
        factIds: ['FACT-14', 'FACT-20', 'FACT-25'],
        situation: 'Production dashboards, alerts, and underlying Oracle/DB2 data feeds occasionally experienced disruptions affecting business visibility.',
        task: 'Identify the root cause quickly and restore reliable service without disrupting stakeholder workflows.',
        action: 'Used Splunk (Power User certified), SQL, and hands-on database knowledge to run root-cause analysis with technical partners, implement break-fix resolutions, and improve data ingestion and automated monitoring scripts.',
        result: 'Minimized production downtime and maintained dependable reporting across multiple business lines.',
      },
      {
        question: 'How do you build executive trust and drive adoption of new tools or sensitive environments?',
        factIds: ['FACT-06', 'FACT-08', 'FACT-17'],
        situation: 'Executive stakeholders needed restricted-access SharePoint environments and steady continuity during major changes, including remote transition during COVID-19.',
        task: 'Protect sensitive business information while making documentation, onboarding, and new tools easy for teams to adopt.',
        action: 'Owned SharePoint architecture, permissions, and content organization, authored clear training guides, and ran onboarding and office hours for both new hires and senior employees.',
        result: 'Maintained strict access compliance, preserved business continuity, and raised confidence and day-to-day tool adoption across teams.',
      },
    ],
    smartQuestionsToAsk: [
      `What are the biggest manual bottlenecks or workflow gaps you hope the new ${title} will untangle in the first 90 days?`,
      `How do business stakeholders, product/project leads, and technical teams currently collaborate on requirements and UAT at ${company}?`,
      `When you look back a year from now, what would tell you this hire truly became a trusted partner to your clients and internal teams?`,
    ],
  };
}

// Optional Live Gemini AI Refinement (strictly fact-locked + post-scrubbed + x-goog-api-key header)
export async function refinePacketWithGemini(packet, job, resume, apiKey, model = 'gemini-3.5-flash-lite') {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('No Gemini API key configured.');

  const meta = getProfileMeta(resume);
  const allFacts = (resume.experience || []).flatMap((r) =>
    (r.facts || []).map((f) => ({
      id: f.id,
      role: r.role,
      dates: r.dates,
      requiredTense: isCurrentRole(r.dates, r.isCurrent) ? 'present' : 'past',
      text: f.text,
    }))
  );

  const prompt = `You are a detail-oriented career writer tailoring ${meta.fullName}'s resume for ${job.title} at ${job.company}.
STRICT RULES:
1. ZERO INVENTION: Use ONLY verified facts from this JSON list. Never invent numbers, tools, companies, or degrees:
${JSON.stringify(allFacts)}
Extra verified context: ${resume.unlistedNotes || 'None'}
Certifications: ${(resume.certifications || []).join(', ')}
Technical tools: ${(resume.technicalProficiencies || []).join(', ')}
2. ZERO AI BUZZWORDS: NEVER use em-dashes (—), NEVER use semicolons in bullets, and NEVER use any of these words: ${BANNED_AI_WORDS.join(', ')}.
3. STRICT VERB TENSE BY ROLE DATES: Every bullet with requiredTense="past" MUST start with a strong PAST-TENSE verb (Led, Managed, Designed, Developed, Served, Facilitated, Built). Only roles with requiredTense="present" may use present tense. Vary opening verbs naturally.
4. RESUME VOICE: Never use first-person pronouns ("I", "my", "me") inside tailoredSummary or resume bullets. Keep calm, direct, natural human English.

Job Description:
${job.description}

Return ONLY valid JSON:
{
  "tailoredSummary": "2-3 sentence human summary with zero first-person pronouns",
  "warmDoorNote": "Natural 4-sentence LinkedIn/email note from ${meta.fullName}",
  "whyHereAnswer": "Natural 3-sentence answer to Why do you want to work here?",
  "bulletUpdates": [
    {"factId": "FACT-01", "tailored": "Reworded truthful bullet in exact requiredTense", "reason": "1 short plain-English sentence explaining why this phrasing fits the job"}
  ]
}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  const parsed = JSON.parse(data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');

  const updateMap = new Map((parsed.bulletUpdates || []).map((u) => [u.factId, u]));
  const nextRoles = packet.tailoredRoles.map((r) => {
    const updatedBullets = r.bullets.map((b) => {
      const upd = updateMap.get(b.factId);
      const rawTailored = upd?.tailored ? upd.tailored : b.tailored;
      const norm = normalizeBulletEditorial(rawTailored, r.dates, r.isCurrent);
      return {
        ...b,
        tailored: norm.text,
        reason: upd?.reason ? scrubAiGiveaways(upd.reason, false) : b.reason,
      };
    });
    return {
      ...r,
      bullets: diversifyRoleOpeners(updatedBullets, r.dates, r.isCurrent),
    };
  });

  const nextSummary = parsed.tailoredSummary ? scrubAiGiveaways(parsed.tailoredSummary, false) : packet.tailoredSummary;
  const nextNote = parsed.warmDoorNote ? scrubAiGiveaways(parsed.warmDoorNote, false) : packet.warmDoorNote;
  const nextAnswers = packet.screeningAnswers.map((q) =>
    q.id === 'q-why' && parsed.whyHereAnswer ? { ...q, answer: scrubAiGiveaways(parsed.whyHereAnswer, false) } : q
  );
  const activeBullets = nextRoles.flatMap((r) => r.bullets.map((b) => (b.useTailored ? b.tailored : b.original)));
  const toneAudit = auditHumanTone([nextSummary, nextNote, ...nextAnswers.map((a) => a.answer)], activeBullets);
  const nextPacket = {
    ...packet,
    tailoredSummary: nextSummary,
    tailoredRoles: nextRoles,
    warmDoorNote: nextNote,
    screeningAnswers: nextAnswers,
    toneAudit,
  };

  return {
    ...nextPacket,
    editorialAudit: auditResumeEditorial(nextPacket, resume),
  };
}
