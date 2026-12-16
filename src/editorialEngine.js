// Deep Editorial Checker, Verb Tense Normalizer & 6-Pillar Resume Quality Grader
// Strictly truth-locked (zero hardcoded PII, zero fabrication).
import { BANNED_AI_WORDS, scrubAiGiveaways, auditHumanTone } from './jobEngine.js';

// Comprehensive dictionary of [presentBase, pastTense] resume action verbs
const VERB_PAIRS = [
  ['lead', 'led'],
  ['serve', 'served'],
  ['design', 'designed'],
  ['optimize', 'optimized'],
  ['develop', 'developed'],
  ['facilitate', 'facilitated'],
  ['collaborate', 'collaborated'],
  ['manage', 'managed'],
  ['partner', 'partnered'],
  ['maintain', 'maintained'],
  ['coordinate', 'coordinated'],
  ['support', 'supported'],
  ['earn', 'earned'],
  ['conduct', 'conducted'],
  ['oversee', 'oversaw'],
  ['provide', 'provided'],
  ['automate', 'automated'],
  ['act', 'acted'],
  ['build', 'built'],
  ['run', 'ran'],
  ['own', 'owned'],
  ['create', 'created'],
  ['deliver', 'delivered'],
  ['drive', 'drove'],
  ['guide', 'guided'],
  ['direct', 'directed'],
  ['plan', 'planned'],
  ['execute', 'executed'],
  ['implement', 'implemented'],
  ['improve', 'improved'],
  ['reduce', 'reduced'],
  ['streamline', 'streamlined'],
  ['transition', 'transitioned'],
  ['translate', 'translated'],
  ['establish', 'established'],
  ['align', 'aligned'],
  ['enhance', 'enhanced'],
  ['resolve', 'resolved'],
  ['troubleshoot', 'troubleshot'],
  ['identify', 'identified'],
  ['analyze', 'analyzed'],
  ['monitor', 'monitored'],
  ['document', 'documented'],
  ['configure', 'configured'],
  ['deploy', 'deployed'],
  ['track', 'tracked'],
  ['prioritize', 'prioritized'],
  ['train', 'trained'],
  ['onboard', 'onboarded'],
  ['advise', 'advised'],
  ['write', 'wrote'],
  ['author', 'authored'],
  ['present', 'presented'],
  ['prepare', 'prepared'],
  ['review', 'reviewed'],
  ['audit', 'audited'],
  ['migrate', 'migrated'],
  ['validate', 'validated'],
  ['launch', 'launched'],
  ['govern', 'governed'],
  ['define', 'defined'],
  ['standardize', 'standardized'],
  ['modernize', 'modernized'],
  ['scale', 'scaled'],
  ['expand', 'expanded'],
  ['simplify', 'simplified'],
  ['convert', 'converted'],
  ['produce', 'produced'],
  ['ensure', 'ensured'],
  ['enable', 'enabled'],
  ['mitigate', 'mitigated'],
  ['resolve', 'resolved'],
  ['host', 'hosted'],
  ['teach', 'taught'],
  ['mentor', 'mentored'],
];

const PRESENT_TO_PAST = new Map();
const PAST_TO_PRESENT = new Map();
const THIRD_PERSON_TO_BASE = new Map();

for (const [pres, past] of VERB_PAIRS) {
  PRESENT_TO_PAST.set(pres, past);
  PAST_TO_PRESENT.set(past, pres);
  const third = pres.endsWith('y') && !/[aeiou]y$/.test(pres)
    ? pres.slice(0, -1) + 'ies'
    : /(?:s|sh|ch|x|z|o)$/.test(pres)
      ? pres + 'es'
      : pres + 's';
  THIRD_PERSON_TO_BASE.set(third, pres);
}

const WEAK_OPENER_RULES = [
  [/^responsible for\s+([a-z]+)ing\b/i, (m, stem) => capitalize(PRESENT_TO_PAST.get(stem.toLowerCase()) || stem + 'ed')],
  [/^responsible for\s+/i, () => 'Managed '],
  [/^duties included\s+/i, () => 'Managed '],
  [/^tasked with\s+/i, () => 'Managed '],
  [/^helped\s+(?:to\s+|with\s+)?/i, () => 'Supported '],
  [/^assisted\s+(?:with\s+|in\s+)?/i, () => 'Supported '],
  [/^worked on\s+/i, () => 'Delivered '],
];

const WEAK_OPENER_TEST = /^(responsible for|duties included|tasked with|helped|assisted|worked on|participated in)\b/i;
const FIRST_PERSON_REGEX = /\b(I|I'm|I've|I'd|I'll|me|my|mine|myself)\b/g;

function capitalize(word) {
  if (!word) return '';
  return word[0].toUpperCase() + word.slice(1);
}

// A role is current if explicitly marked Current OR if its dates mention Present/Current/Ongoing/Now
export function isCurrentRole(dates, isCurrentFlag = null) {
  if (typeof isCurrentFlag === 'boolean') return isCurrentFlag;
  return /\b(present|current|ongoing|now)\b/i.test(String(dates || ''));
}

function toTargetTenseWord(word, wantCurrent) {
  const low = word.toLowerCase();
  const baseFromThird = THIRD_PERSON_TO_BASE.get(low);
  if (wantCurrent) {
    if (PAST_TO_PRESENT.has(low)) return { changed: true, next: PAST_TO_PRESENT.get(low) };
    if (baseFromThird) return { changed: true, next: baseFromThird };
    return { changed: false, next: low };
  }
  // Want past tense
  if (PRESENT_TO_PAST.has(low)) return { changed: true, next: PRESENT_TO_PAST.get(low) };
  if (baseFromThird && PRESENT_TO_PAST.has(baseFromThird)) {
    return { changed: true, next: PRESENT_TO_PAST.get(baseFromThird) };
  }
  return { changed: false, next: low };
}

// Inspects opening verb (and compound "Verb1 and verb2") for tense match against role status/dates
export function inspectBulletTense(text, roleDates, isCurrentFlag = null) {
  const s = String(text || '').trim();
  const wantCurrent = isCurrentRole(roleDates, isCurrentFlag);
  const expectedTense = wantCurrent ? 'present' : 'past';
  const m = s.match(/^([A-Za-z]+)(\s+and\s+([A-Za-z]+))?\b/);
  if (!m) return { ok: true, expectedTense, foundVerb: '', suggestedVerb: '' };

  const firstWord = m[1];
  const secondWord = m[3] || '';
  const firstCheck = toTargetTenseWord(firstWord, wantCurrent);
  const secondCheck = secondWord ? toTargetTenseWord(secondWord, wantCurrent) : { changed: false, next: '' };

  if (firstCheck.changed || secondCheck.changed) {
    const foundPhrase = secondWord ? `${firstWord} and ${secondWord}` : firstWord;
    const suggestedPhrase = secondWord
      ? `${capitalize(firstCheck.next)} and ${secondCheck.next}`
      : capitalize(firstCheck.next);
    return {
      ok: false,
      expectedTense,
      foundVerb: foundPhrase,
      suggestedVerb: suggestedPhrase,
    };
  }
  return { ok: true, expectedTense, foundVerb: firstWord, suggestedVerb: firstWord };
}

const PAST_CLAUSE_FIXES = [
  [/\bthat improve\b/gi, 'that improved'],
  [/\bthat enhance\b/gi, 'that enhanced'],
  [/\bthat reduce\b/gi, 'that reduced'],
  [/\bthat streamline\b/gi, 'that streamlined'],
  [/\bthat support\b/gi, 'that supported'],
  [/\bthat enable\b/gi, 'that enabled'],
];

// Truth-locked deterministic normalizer for a single resume bullet
export function normalizeBulletEditorial(text, roleDates, isCurrentFlag = null) {
  let out = scrubAiGiveaways(text, true);
  const changes = [];
  const wantCurrent = isCurrentRole(roleDates, isCurrentFlag);

  // 1. Clean weak/passive openers
  if (WEAK_OPENER_TEST.test(out)) {
    for (const [rx, rep] of WEAK_OPENER_RULES) {
      if (rx.test(out)) {
        out = out.replace(rx, rep);
        changes.push('Replaced passive opener with a direct action verb.');
        break;
      }
    }
  }

  // 2. Fix opening verb tense (including compound "Design and optimize" -> "Designed and optimized")
  const m = out.match(/^([A-Za-z]+)(\s+and\s+([A-Za-z]+))?\b/);
  if (m) {
    const firstWord = m[1];
    const secondWord = m[3] || '';
    const firstCheck = toTargetTenseWord(firstWord, wantCurrent);
    const secondCheck = secondWord ? toTargetTenseWord(secondWord, wantCurrent) : { changed: false, next: '' };
    if (firstCheck.changed || secondCheck.changed) {
      const replacement = secondWord
        ? `${capitalize(firstCheck.next)} and ${secondCheck.next}`
        : capitalize(firstCheck.next);
      out = replacement + out.slice(m[0].length);
      changes.push(
        wantCurrent
          ? `Converted verb to present tense ("${replacement}") for a current role.`
          : `Converted verb to past tense ("${replacement}") for a completed role.`
      );
    }
  }

  // 2b. Fix present-tense relative clauses in completed roles (e.g. "that improve" -> "that improved")
  if (!wantCurrent) {
    for (const [rx, rep] of PAST_CLAUSE_FIXES) {
      if (rx.test(out)) {
        out = out.replace(rx, rep);
        changes.push('Aligned relative-clause verb to past tense.');
      }
    }
  }

  // 3. Ensure uppercase first letter and clean single trailing period
  if (out && /^[a-z]/.test(out)) {
    out = out[0].toUpperCase() + out.slice(1);
    changes.push('Capitalized bullet start.');
  }
  out = out.replace(/\s{2,}/g, ' ').replace(/\.{2,}$/, '.').trim();
  if (out && !/[.!?]$/.test(out)) {
    out += '.';
    changes.push('Added consistent trailing period.');
  }

  return { text: out, changes };
}

// Truthfully vary over-repeated opening verbs within a single role (only swaps synonymous non-AI verbs)
const VARIETY_SWAPS_PAST = {
  led: ['Directed', 'Guided', 'Drove', 'Coordinated'],
  served: ['Acted', 'Operated'],
  managed: ['Directed', 'Oversaw', 'Owned'],
  supported: ['Enabled', 'Guided', 'Backed'],
};
const VARIETY_SWAPS_PRESENT = {
  lead: ['Direct', 'Guide', 'Drive', 'Coordinate'],
  serve: ['Act', 'Operate'],
  manage: ['Direct', 'Oversee', 'Own'],
  support: ['Enable', 'Guide'],
};

export function diversifyRoleOpeners(bullets, roleDates, isCurrentFlag = null) {
  const wantCurrent = isCurrentRole(roleDates, isCurrentFlag);
  const swapMap = wantCurrent ? VARIETY_SWAPS_PRESENT : VARIETY_SWAPS_PAST;
  const counts = new Map();

  return bullets.map((b) => {
    const text = b.useTailored ? b.tailored : b.original;
    const m = String(text || '').match(/^([A-Za-z]+)\b/);
    if (!m) return b;
    const opener = m[1].toLowerCase();
    const seen = (counts.get(opener) || 0) + 1;
    counts.set(opener, seen);

    if (seen >= 3 && swapMap[opener]) {
      const alts = swapMap[opener];
      const candidate = alts[(seen - 3) % alts.length];
      // Avoid awkward grammar like "Operated as a" -> only use "Acted" before "as"
      if (opener === 'served' && /^served\s+as\b/i.test(text)) {
        const nextText = 'Acted' + text.slice(m[1].length);
        const note = `Varied repeated opener ("Served" -> "Acted") for sharper recruiter readability.`;
        return {
          ...b,
          tailored: nextText,
          useTailored: true,
          reason: b.reason?.includes('Varied repeated opener') ? b.reason : `${b.reason ? b.reason + ' ' : ''}${note}`,
        };
      }
      if (opener === 'serve' && /^serve\s+as\b/i.test(text)) {
        const nextText = 'Act' + text.slice(m[1].length);
        const note = `Varied repeated opener ("Serve" -> "Act") for sharper recruiter readability.`;
        return {
          ...b,
          tailored: nextText,
          useTailored: true,
          reason: b.reason?.includes('Varied repeated opener') ? b.reason : `${b.reason ? b.reason + ' ' : ''}${note}`,
        };
      }
      if (opener !== 'served' && opener !== 'serve') {
        const nextText = candidate + text.slice(m[1].length);
        const note = `Varied repeated opener ("${m[1]}" -> "${candidate}") so bullets stay engaging.`;
        return {
          ...b,
          tailored: nextText,
          useTailored: true,
          reason: b.reason?.includes('Varied repeated opener') ? b.reason : `${b.reason ? b.reason + ' ' : ''}${note}`,
        };
      }
    }
    return b;
  });
}

// 6-Pillar Deep Editorial Audit & Resume Quality Grader (0-100 + Letter Grade A+ to D)
export function auditResumeEditorial(packet, resume) {
  const issues = [];
  const roles = packet?.tailoredRoles || [];
  const summary = String(packet?.tailoredSummary || resume?.summary || '').trim();
  const activeBullets = [];

  // 1. Verb Tense Consistency (25 pts)
  let tenseErrors = 0;
  for (const role of roles) {
    const current = isCurrentRole(role.dates, role.isCurrent);
    for (const b of role.bullets || []) {
      const text = String(b.useTailored ? b.tailored : b.original || '').trim();
      activeBullets.push({ text, factId: b.factId, role: role.role, dates: role.dates });
      const check = inspectBulletTense(text, role.dates, role.isCurrent);
      if (!check.ok) {
        tenseErrors += 1;
        issues.push({
          id: `tense-${b.factId}`,
          severity: 'high',
          category: 'Verb Tense',
          location: `${b.factId} · ${role.role} (${role.dates})`,
          message: current
            ? `Uses past-tense opener "${check.foundVerb}" in a current role.`
            : `Uses present-tense opener "${check.foundVerb}" in a past role (${role.dates}).`,
          suggestion: `Change "${check.foundVerb}" to "${check.suggestedVerb}".`,
        });
      }
    }
  }
  const tenseScore = Math.max(0, 25 - tenseErrors * 5);

  // 2. Human Tone & Zero AI Trace (20 pts)
  const bulletTexts = activeBullets.map((x) => x.text);
  const tone = auditHumanTone([summary], bulletTexts);
  const summaryFirstPerson = summary.match(FIRST_PERSON_REGEX) || [];
  const bulletFirstPerson = activeBullets.filter((b) => FIRST_PERSON_REGEX.test(b.text));
  FIRST_PERSON_REGEX.lastIndex = 0;

  let toneDeductions = 0;
  if (tone.bannedFound.length) {
    toneDeductions += Math.min(12, tone.bannedFound.length * 4);
    issues.push({
      id: 'tone-banned',
      severity: 'high',
      category: 'AI Buzzwords',
      location: 'Resume Copy',
      message: `Contains flagged AI buzzword(s): ${tone.bannedFound.join(', ')}.`,
      suggestion: 'Run Auto-Fix or replace with concrete human verbs.',
    });
  }
  if (tone.emDashCount > 0) {
    toneDeductions += 4;
    issues.push({
      id: 'tone-emdash',
      severity: 'medium',
      category: 'Punctuation',
      location: 'Resume Copy',
      message: `Contains ${tone.emDashCount} em-dash(es) (—), a common AI formatting tell.`,
      suggestion: 'Replace em-dashes with commas or concise phrasing.',
    });
  }
  if (tone.bulletSemicolons > 0) {
    toneDeductions += 4;
    issues.push({
      id: 'tone-semi',
      severity: 'medium',
      category: 'Punctuation',
      location: 'Work Experience Bullets',
      message: `Contains ${tone.bulletSemicolons} semicolon(s) inside resume bullets.`,
      suggestion: 'Use clean commas or shorter single-thought bullets.',
    });
  }
  if (summaryFirstPerson.length || bulletFirstPerson.length) {
    toneDeductions += 4;
    issues.push({
      id: 'tone-pronouns',
      severity: 'medium',
      category: 'Resume Style',
      location: summaryFirstPerson.length ? 'Professional Summary' : bulletFirstPerson[0].factId,
      message: 'Uses first-person pronouns ("I", "my", "me") inside resume copy.',
      suggestion: 'Use implied first-person resume voice (start directly with strong action verbs or role titles).',
    });
  }
  const humanToneScore = Math.max(0, 20 - toneDeductions);

  // 3. Action-Verb Strength & Variety (15 pts)
  let verbDeductions = 0;
  for (const b of activeBullets) {
    if (WEAK_OPENER_TEST.test(b.text)) {
      verbDeductions += 3;
      issues.push({
        id: `weak-${b.factId}`,
        severity: 'medium',
        category: 'Weak Opener',
        location: `${b.factId} · ${b.role}`,
        message: `Starts with a passive phrase ("${b.text.split(/\s+/).slice(0, 3).join(' ')}...").`,
        suggestion: 'Start directly with a concrete ownership verb (Led, Managed, Built, Designed).',
      });
    }
  }
  for (const role of roles) {
    const openerCounts = new Map();
    for (const b of role.bullets || []) {
      const t = String(b.useTailored ? b.tailored : b.original || '').trim();
      const first = (t.match(/^([A-Za-z]+)/) || [])[1]?.toLowerCase();
      if (first) openerCounts.set(first, (openerCounts.get(first) || 0) + 1);
    }
    for (const [verb, count] of openerCounts.entries()) {
      if (count >= 3) {
        verbDeductions += 2;
        issues.push({
          id: `repeat-${role.roleId}-${verb}`,
          severity: 'low',
          category: 'Verb Variety',
          location: `${role.role} (${role.dates})`,
          message: `Opens with "${capitalize(verb)}" ${count} times in the same role.`,
          suggestion: `Keep "${capitalize(verb)}" at most twice and vary the rest (e.g., Directed, Guided, Built, Owned).`,
        });
      }
    }
  }
  const verbStrengthScore = Math.max(0, 15 - Math.min(15, verbDeductions));

  // 4. Clarity, Conciseness & Mechanics (15 pts)
  let clarityDeductions = 0;
  let longBullets = 0;
  let missingPeriods = 0;
  for (const b of activeBullets) {
    const words = b.text.split(/\s+/).filter(Boolean).length;
    if (words > 34) {
      longBullets += 1;
      if (longBullets <= 3) {
        issues.push({
          id: `long-${b.factId}`,
          severity: 'low',
          category: 'Conciseness',
          location: `${b.factId} (${words} words)`,
          message: `Bullet is ${words} words long — recruiters scan 15–28 word bullets fastest.`,
          suggestion: 'Trim filler phrases or run Deep AI Editorial Polish to tighten while preserving all facts.',
        });
      }
    } else if (words > 0 && words < 7) {
      clarityDeductions += 2;
      issues.push({
        id: `short-${b.factId}`,
        severity: 'low',
        category: 'Detail',
        location: `${b.factId} (${words} words)`,
        message: 'Very short bullet may lack outcome or scope context.',
        suggestion: 'Ensure the bullet states what was done and why it mattered (from verified facts only).',
      });
    }
    if (b.text && /^[a-z]/.test(b.text)) {
      clarityDeductions += 2;
      issues.push({
        id: `case-${b.factId}`,
        severity: 'medium',
        category: 'Capitalization',
        location: b.factId,
        message: 'Bullet starts with a lowercase letter.',
        suggestion: 'Capitalize the opening verb.',
      });
    }
    if (b.text && !/[.!?]$/.test(b.text)) missingPeriods += 1;
  }
  if (longBullets > 0) clarityDeductions += Math.min(6, longBullets * 1.5);
  if (missingPeriods > 0 && missingPeriods < activeBullets.length) {
    clarityDeductions += 2;
    issues.push({
      id: 'punct-inconsistent',
      severity: 'low',
      category: 'Punctuation',
      location: 'Work Experience Bullets',
      message: `${missingPeriods} bullet(s) are missing a trailing period while others end with periods.`,
      suggestion: 'Keep trailing punctuation 100% consistent across every bullet.',
    });
  }
  const clarityScore = Math.max(0, Math.round(15 - Math.min(15, clarityDeductions)));

  // 5. ATS Keyword & Role Alignment (15 pts)
  const atsPct = Number(packet?.atsCoveragePct ?? 85);
  const atsScore = Math.max(0, Math.min(15, Math.round((atsPct / 100) * 15)));

  // 6. Concrete Evidence & Impact Specificity (10 pts)
  const combinedBody = [summary, ...bulletTexts, ...(resume?.certifications || [])].join(' ');
  const hasQuant = /\b\d+(?:\+|\s*-\s*\d+)?\b/.test(combinedBody);
  const namedTools = (resume?.technicalProficiencies || []).filter((t) =>
    combinedBody.toLowerCase().includes(t.toLowerCase())
  ).length;
  const hasOutcomes = /\b(reduc|improv|mitigat|enhanc|streamlin|minimiz|efficien|adopt|continuity|deliver|autom)/i.test(combinedBody);
  const specificityScore = Math.min(10, (hasQuant ? 4 : 1) + Math.min(3, Math.floor(namedTools / 2)) + (hasOutcomes ? 3 : 1));

  const score = Math.max(0, Math.min(100, tenseScore + humanToneScore + verbStrengthScore + clarityScore + atsScore + specificityScore));

  let grade = 'D';
  let verdict = 'Major editorial revisions recommended before sending.';
  if (score >= 96) {
    grade = 'A+';
    verdict = 'Executive-ready. Consistent tense, clean human voice, strong verbs, and tight ATS alignment.';
  } else if (score >= 92) {
    grade = 'A';
    verdict = 'Polished and recruiter-ready. Zero major editorial issues detected.';
  } else if (score >= 88) {
    grade = 'A-';
    verdict = 'Very strong resume. Only light optional polish items remain.';
  } else if (score >= 83) {
    grade = 'B+';
    verdict = 'Solid draft — review the flagged notes below for a sharper final polish.';
  } else if (score >= 75) {
    grade = 'B';
    verdict = 'Good foundation, but fix verb tense or style items before exporting.';
  } else if (score >= 65) {
    grade = 'C';
    verdict = 'Noticeable editorial issues detected — run Auto-Fix or Deep AI Editorial Polish.';
  }

  const pillars = [
    { id: 'tense', label: 'Verb Tense Accuracy', score: tenseScore, max: 25 },
    { id: 'tone', label: 'Human Tone & Zero AI Trace', score: humanToneScore, max: 20 },
    { id: 'verbs', label: 'Action Verbs & Variety', score: verbStrengthScore, max: 15 },
    { id: 'clarity', label: 'Clarity & Mechanics', score: clarityScore, max: 15 },
    { id: 'ats', label: 'ATS Keyword Alignment', score: atsScore, max: 15 },
    { id: 'evidence', label: 'Evidence & Specificity', score: specificityScore, max: 10 },
  ];

  // Sort findings by severity (high -> medium -> low)
  const sevRank = { high: 0, medium: 1, low: 2 };
  issues.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  return {
    score,
    grade,
    verdict,
    pillars,
    issues,
    tenseErrors,
    highCount: issues.filter((i) => i.severity === 'high').length,
    mediumCount: issues.filter((i) => i.severity === 'medium').length,
    lowCount: issues.filter((i) => i.severity === 'low').length,
    passed: score >= 90 && tenseErrors === 0 && tone.passed,
  };
}

// Normalize Master Profile work history facts to match each role's Past vs Current status
export function normalizeResumeRolesTense(resume) {
  return {
    ...resume,
    experience: (resume.experience || []).map((role) => {
      const current = isCurrentRole(role.dates, role.isCurrent);
      return {
        ...role,
        isCurrent: current,
        facts: (role.facts || []).map((f) => ({
          ...f,
          text: normalizeBulletEditorial(f.text, role.dates, current).text,
        })),
      };
    }),
  };
}

// 1-Click Local Truth-Locked Auto-Fixer (fixes tense, weak openers, repeated verbs, punctuation, and first-person summary pronouns)
export function autoFixEditorialIssues(packet, resume) {
  let fixedSummary = scrubAiGiveaways(packet.tailoredSummary || resume.summary || '', false);
  fixedSummary = fixedSummary
    .replace(/\bSeeking opportunities where I can\b/gi, 'Focused on opportunities to')
    .replace(/\bwhere I can\b/gi, 'to')
    .replace(/\bI have\b/gi, 'Experienced with')
    .replace(/\bI am\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const resumeRoleMap = new Map((resume?.experience || []).map((r) => [r.id, r]));
  const fixedRoles = (packet.tailoredRoles || []).map((role) => {
    const srcRole = resumeRoleMap.get(role.roleId);
    const roleIsCurrent = typeof srcRole?.isCurrent === 'boolean' ? srcRole.isCurrent : role.isCurrent;
    const normalizedBullets = (role.bullets || []).map((b) => {
      const currentText = b.useTailored ? b.tailored : b.original;
      const { text, changes } = normalizeBulletEditorial(currentText, role.dates, roleIsCurrent);
      const nextReason = changes.length
        ? `${b.reason && !b.reason.includes(changes[0]) ? b.reason + ' ' : ''}${changes.join(' ')}`
        : b.reason;
      return {
        ...b,
        tailored: text,
        useTailored: true,
        reason: nextReason,
      };
    });
    return {
      ...role,
      isCurrent: isCurrentRole(role.dates, roleIsCurrent),
      bullets: diversifyRoleOpeners(normalizedBullets, role.dates, roleIsCurrent),
    };
  });

  const updated = {
    ...packet,
    tailoredSummary: fixedSummary,
    tailoredRoles: fixedRoles,
  };
  return {
    ...updated,
    editorialAudit: auditResumeEditorial(updated, resume),
  };
}

// Deep AI Editorial Polish Pass using Gemini (enforces tense by role status/dates, tighter wording, verb variety, 0 invention)
export async function runGeminiEditorialPolish(packet, job, resume, apiKey, model = 'gemini-3.5-flash-lite') {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('No Gemini API key configured.');

  const currentAudit = auditResumeEditorial(packet, resume);
  const roleContext = (packet.tailoredRoles || []).map((r) => ({
    role: r.role,
    dates: r.dates,
    requiredTense: isCurrentRole(r.dates, r.isCurrent) ? 'PRESENT TENSE (current job)' : 'PAST TENSE (completed job)',
    bullets: (r.bullets || []).map((b) => ({
      factId: b.factId,
      verifiedOriginal: b.original,
      currentDraft: b.useTailored ? b.tailored : b.original,
    })),
  }));

  const prompt = `You are a senior executive resume editor performing a deep line-by-line editorial polish for ${job.title} at ${job.company}.

EDITORIAL RULES (NON-NEGOTIABLE):
1. ZERO FABRICATION: Every bullet must remain 100% grounded in its "verifiedOriginal" text. NEVER invent metrics, percentages, tools, companies, or degrees.
2. STRICT VERB TENSE BY ROLE DATES:
   - For EVERY role marked "PAST TENSE (completed job)", EVERY bullet MUST begin with a strong PAST-TENSE verb (e.g., Led, Managed, Designed, Developed, Facilitated, Built, Served, Coordinated, Delivered). NEVER use present tense like "Lead", "Serve", "Design", "Manage".
   - For any role marked "PRESENT TENSE (current job)", EVERY bullet MUST begin with a strong PRESENT-TENSE verb.
3. VARIED ACTION VERBS: Never start more than 2 bullets in the same role with the same opening verb.
4. CRISP, SCANNABLE LENGTH: Keep bullets concise (ideally 16–28 words), active voice, single trailing period, zero first-person pronouns ("I", "my", "me").
5. ZERO AI TRACE: NEVER use em-dashes (—), NEVER use semicolons in bullets, and NEVER use any of these banned words: ${BANNED_AI_WORDS.join(', ')}.

Current Editorial Findings to Resolve (${currentAudit.issues.length} items):
${JSON.stringify(currentAudit.issues.slice(0, 14))}

Current Summary:
${packet.tailoredSummary}

Roles & Bullets:
${JSON.stringify(roleContext)}

Return ONLY valid JSON:
{
  "polishedSummary": "Concise 2-3 sentence executive summary with zero first-person pronouns and zero banned words",
  "editorSummaryNote": "1-2 plain-English sentences summarizing the editorial improvements made",
  "bulletEdits": [
    {"factId": "FACT-01", "polished": "Polished truthful bullet in exact required verb tense", "editNote": "Short reason (e.g., Fixed past tense and tightened phrasing)"}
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

  const editMap = new Map((parsed.bulletEdits || []).map((e) => [e.factId, e]));
  const nextRoles = (packet.tailoredRoles || []).map((role) => {
    const updatedBullets = (role.bullets || []).map((b) => {
      const ed = editMap.get(b.factId);
      const rawText = ed?.polished || (b.useTailored ? b.tailored : b.original);
      const norm = normalizeBulletEditorial(rawText, role.dates, role.isCurrent);
      const note = ed?.editNote ? scrubAiGiveaways(ed.editNote, false) : b.reason;
      return {
        ...b,
        tailored: norm.text,
        useTailored: true,
        reason: note,
      };
    });
    return {
      ...role,
      bullets: diversifyRoleOpeners(updatedBullets, role.dates, role.isCurrent),
    };
  });

  const nextSummary = scrubAiGiveaways(parsed.polishedSummary || packet.tailoredSummary, false);
  const activeBullets = nextRoles.flatMap((r) => r.bullets.map((b) => (b.useTailored ? b.tailored : b.original)));
  const toneAudit = auditHumanTone([nextSummary, packet.warmDoorNote, ...(packet.screeningAnswers || []).map((a) => a.answer)], activeBullets);
  const nextPacket = {
    ...packet,
    tailoredSummary: nextSummary,
    tailoredRoles: nextRoles,
    toneAudit,
    lastEditorialNote: scrubAiGiveaways(parsed.editorSummaryNote || 'Deep AI editorial polish applied.', false),
  };

  return {
    ...nextPacket,
    editorialAudit: auditResumeEditorial(nextPacket, resume),
  };
}
