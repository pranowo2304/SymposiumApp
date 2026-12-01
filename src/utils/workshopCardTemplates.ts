import {
  IdentityCardLayoutConfig,
  Participant,
  Session,
  SymposiumInfo,
  WorkshopIdentityCardTemplate,
} from '../types';
import { SESSIONS_DATA } from '../data/symposiumData';
import { normalizeIdentityCardLayout } from './identityCardLayout';
import { getWorkshopTypeLabel } from './materialAccess';

export interface WorkshopCardSlot {
  workshopKey: string;
  workshopLabel: string;
  shortLabel: string;
  sessionCount: number;
  roomLabel?: string;
}

export interface ResolvedIdentityCardOption {
  key: string; // 'default' or workshopKey
  label: string;
  shortLabel: string;
  isWorkshop: boolean;
  templateUrl: string;
  layout: IdentityCardLayoutConfig;
  fileSlugSuffix: string;
}

export interface ParticipantCardResolution {
  defaultOptionKey: string;
  options: ResolvedIdentityCardOption[];
  ticketLabel: string;
  matchMode:
    | 'specific_workshop'
    | 'bundling'
    | 'workshop_full'
    | 'all_access'
    | 'symposium_only';
}

const WORKSHOP_STOPWORDS = new Set([
  'workshop',
  'ws',
  'pass',
  'only',
  'saja',
  'full',
  'all',
  'access',
  'semua',
  'simposium',
  'symposium',
  'munas',
  'kongres',
  'congress',
  'bundling',
  'bundle',
  'dan',
  'and',
  'with',
  'plus',
  'paket',
  'tiket',
  'ticket',
  'hands',
  'on',
  'handson',
  'sesi',
  'session',
  'track',
  'peserta',
  'member',
  'regular',
  'reguler',
  'vip',
  'speaker',
  'pembicara',
  'panitia',
  'untuk',
  'khusus',
]);

const NEGATIVE_FIELD_VALUES = new Set([
  '',
  '-',
  '0',
  'no',
  'none',
  'tidak',
  'belum',
  'false',
  'n/a',
  'na',
]);

function normalizeWords(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toWorkshopTemplateKey(workshopLabel: string): string {
  const slug = workshopLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
  return slug || 'workshop_custom';
}

function makeShortWorkshopLabel(workshopLabel: string): string {
  const trimmed = workshopLabel.trim();
  const dashSplit = trimmed.split(/\s+[-–—]\s+/);
  if (dashSplit.length > 1 && dashSplit[0].length >= 8) {
    return dashSplit[0].trim();
  }
  return trimmed.length <= 28 ? trimmed : `${trimmed.slice(0, 26).trim()}…`;
}

/**
 * Extracts the dedicated workshop template slots (the 2 primary pre-congress workshop types
 * such as "Workshop Versus - MASS Hunt" & "Workshop Vet Nurse - Nurse Excellence", plus any
 * additional workshop categories created on Workshop day or already saved as custom templates).
 */
export function getWorkshopCardSlots(
  sessions?: Session[],
  existingTemplates?: Record<string, WorkshopIdentityCardTemplate>
): WorkshopCardSlot[] {
  const source = sessions && sessions.length > 0 ? sessions : SESSIONS_DATA;
  const map = new Map<string, WorkshopCardSlot>();

  // 1. Primary workshop tracks (day or category explicitly marked Workshop)
  source.forEach((s) => {
    const dayLower = (s.day || '').toLowerCase();
    const catLower = (s.category || '').toLowerCase();
    const isPrimaryWorkshop = dayLower.includes('workshop') || catLower.includes('workshop');
    if (!isPrimaryWorkshop) return;

    const label = getWorkshopTypeLabel(s);
    const key = toWorkshopTemplateKey(label);
    const existing = map.get(key);
    if (existing) {
      existing.sessionCount += 1;
    } else {
      map.set(key, {
        workshopKey: key,
        workshopLabel: label,
        shortLabel: makeShortWorkshopLabel(label),
        sessionCount: 1,
        roomLabel: s.room || undefined,
      });
    }
  });

  // Fallback if an admin removed all primary workshop day names: include any Workshop Hands-On
  if (map.size === 0) {
    source.forEach((s) => {
      if (s.type !== 'Workshop Hands-On') return;
      const label = getWorkshopTypeLabel(s);
      const key = toWorkshopTemplateKey(label);
      const existing = map.get(key);
      if (existing) {
        existing.sessionCount += 1;
      } else {
        map.set(key, {
          workshopKey: key,
          workshopLabel: label,
          shortLabel: makeShortWorkshopLabel(label),
          sessionCount: 1,
          roomLabel: s.room || undefined,
        });
      }
    });
  }

  // Fallback to default event workshops if active sessions contain only Symposium sessions
  if (map.size === 0 && source !== SESSIONS_DATA) {
    SESSIONS_DATA.forEach((s) => {
      const dayLower = (s.day || '').toLowerCase();
      const catLower = (s.category || '').toLowerCase();
      if (!dayLower.includes('workshop') && !catLower.includes('workshop')) return;
      const label = getWorkshopTypeLabel(s);
      const key = toWorkshopTemplateKey(label);
      const existing = map.get(key);
      if (existing) {
        existing.sessionCount += 1;
      } else {
        map.set(key, {
          workshopKey: key,
          workshopLabel: label,
          shortLabel: makeShortWorkshopLabel(label),
          sessionCount: 0,
          roomLabel: s.room || undefined,
        });
      }
    });
  }

  // Ensure any previously saved custom workshop templates stay visible so admin can edit/delete them
  if (existingTemplates && typeof existingTemplates === 'object') {
    Object.values(existingTemplates).forEach((tpl) => {
      if (!tpl || !tpl.workshopKey) return;
      if (!map.has(tpl.workshopKey)) {
        const label = tpl.workshopLabel || tpl.workshopKey;
        map.set(tpl.workshopKey, {
          workshopKey: tpl.workshopKey,
          workshopLabel: label,
          shortLabel: makeShortWorkshopLabel(label),
          sessionCount: 0,
        });
      }
    });
  }

  return Array.from(map.values());
}

function getWorkshopDistinctiveTokens(workshopLabel: string): string[] {
  return Array.from(
    new Set(
      normalizeWords(workshopLabel)
        .split(' ')
        .filter((tok) => tok.length >= 3 && !WORKSHOP_STOPWORDS.has(tok))
    )
  );
}

function expandTicketAliases(normalizedText: string): string {
  if (!normalizedText) return '';
  const extras: string[] = [];
  if (/perawat\s+hewan|paramedis\s+veteriner|paramedik\s+veteriner/i.test(normalizedText)) {
    extras.push('vet nurse');
  }
  return extras.length > 0 ? `${normalizedText} ${extras.join(' ')}` : normalizedText;
}

function scoreParticipantTextForWorkshop(
  normalizedText: string,
  workshopLabel: string,
  sharedTokens?: Set<string>
): number {
  if (!normalizedText) return 0;
  const expandedText = expandTicketAliases(normalizedText);
  const padded = ` ${expandedText} `;
  const compactText = expandedText.replace(/\s+/g, '');
  const core = normalizeWords(workshopLabel).replace(/^workshop\s+/, '').trim();
  const compactCore = core.replace(/\s+/g, '');

  if (core.length >= 4 && padded.includes(` ${core} `)) {
    return 100 + core.length;
  }
  if (compactCore.length >= 5 && compactText.includes(compactCore)) {
    return 95 + compactCore.length;
  }

  const allTokens = getWorkshopDistinctiveTokens(workshopLabel);
  const tokens =
    sharedTokens && sharedTokens.size > 0
      ? allTokens.filter((tok) => !sharedTokens.has(tok))
      : allTokens;
  const effectiveTokens = tokens.length > 0 ? tokens : allTokens;
  if (effectiveTokens.length === 0) return 0;

  let matches = 0;
  for (const tok of effectiveTokens) {
    if (padded.includes(` ${tok} `)) {
      matches += 1;
    } else if (tok.length >= 4 && compactText.includes(tok)) {
      // Handle concatenated ticket labels such as "VetNurse", "WS Vetnurse", or "MassHunt"
      matches += 0.85;
    }
  }
  if (matches === 0) return 0;
  return matches * 10 + (matches / effectiveTokens.length) * 5;
}

function isNegativeOrSymposiumOnlyValue(val: string): boolean {
  const lower = val.trim().toLowerCase();
  if (!lower || NEGATIVE_FIELD_VALUES.has(lower)) return true;
  if (/^(?:tidak|tdk|ga|gak|nggak|bukan|tanpa|non|no|none|belum|without)\b/i.test(lower)) {
    return true;
  }
  if (/^(?:hanya\s+)?(?:simposium|symposium|munas)(?:\s+(?:only|saja|full\s*pass))?$/i.test(lower)) {
    return true;
  }
  return false;
}

function stripNegatedWorkshopPhrases(input: string): string {
  return input.replace(
    /(?:tidak|tdk|ga|gak|nggak|bukan|tanpa|non|no|without)\s+(?:ikut\s+|mengikuti\s+|termasuk\s+|ada\s+)?(?:workshop|\bws\b|hands[\s-]*on|wetlab|drylab)[^,+;/|()]*/gi,
    ' '
  );
}

function buildParticipantTicketContext(participant: Participant): {
  ticketLabel: string;
  combinedNormalized: string;
  ticketLower: string;
  isAllAccessTicket: boolean;
  isWorkshopFullPass: boolean;
  isGenericWorkshopOnlyTicket: boolean;
  hasExplicitSymposiumKeyword: boolean;
  hasSymposiumTicket: boolean;
  hasGenericWorkshopKeyword: boolean;
} {
  const ticketRaw = (participant.ticketType || '').trim();
  const ticketStripped = stripNegatedWorkshopPhrases(ticketRaw).trim();
  const ticketLower = ticketStripped.toLowerCase();
  const roleLower = (participant.role || '').trim().toLowerCase();

  const customWorkshopParts: string[] = [];
  let hasAffirmativeWorkshopField = false;

  if (participant.customFields && typeof participant.customFields === 'object') {
    Object.entries(participant.customFields).forEach(([key, val]) => {
      const cleaned = String(val ?? '').trim();
      if (!cleaned) return;

      const isExplicitWorkshopColumn = /workshop|\bws\b|hands[\s-]*on|wetlab|drylab/i.test(key);
      const isTicketColumn =
        /(?:paket|tiket|ticket|pass|track)/i.test(key) &&
        !/(?:status|bayar|pembayaran|harga|biaya|nominal|jumlah|total|tanggal|bukti)/i.test(key);

      if (isExplicitWorkshopColumn) {
        if (!isNegativeOrSymposiumOnlyValue(cleaned)) {
          hasAffirmativeWorkshopField = true;
          customWorkshopParts.push(cleaned);
        }
      } else if (isTicketColumn) {
        const cleanedNoNeg = stripNegatedWorkshopPhrases(cleaned).trim();
        if (
          cleanedNoNeg &&
          !isNegativeOrSymposiumOnlyValue(cleanedNoNeg) &&
          /workshop|\bws\b|hands[\s-]*on|wetlab|drylab|vet\s*nurse|perawat\s*hewan|versus|mass\s*hunt|all[\s-]*access|full[\s-]*access|paket\s*lengkap/i.test(
            cleanedNoNeg
          )
        ) {
          customWorkshopParts.push(cleanedNoNeg);
        }
      }
    });
  }

  const combinedRaw = `${ticketStripped} ${customWorkshopParts.join(' ')}`.trim();
  const combinedLower = combinedRaw.toLowerCase();
  const combinedNormalized = normalizeWords(combinedRaw);

  const hasExplicitSymposiumKeyword =
    /simposium|symposium|munas|kongres|congress|plenary|kivnahk|\bsimpo\b/i.test(combinedLower);

  const isWorkshopFullPass =
    /workshop\s*full\s*pass|semua\s*workshop|all\s*workshop|full\s*workshop/i.test(combinedLower);

  const isExplicitAllAccessTicket =
    /all[\s-]*access|full[\s-]*access|paket\s*lengkap|bundl(?:e|ing)?\s*(?:lengkap|semua|all)/i.test(
      combinedLower
    );

  const isPrivilegedTicket =
    /\bvip\b|\bspeaker\b|\bpembicara\b|\bnarasumber\b|\bpanitia\b|\bcommittee\b/i.test(ticketLower);

  const isPrivilegedRole =
    /(panitia|admin|committee|speaker|pembicara|narasumber|moderator|instruktur|vip)/i.test(
      roleLower
    );

  const hasGenericWorkshopKeyword =
    hasAffirmativeWorkshopField ||
    /workshop|\bws\b|hands[\s-]*on|wetlab|drylab|vet\s*nurse|perawat\s*hewan|versus|mass\s*hunt/i.test(
      combinedLower
    );

  const isWorkshopOnlyStrict =
    (/\bonly\b|\bsaja\b|\bkhusus\s*workshop\b/i.test(combinedLower) || isWorkshopFullPass) &&
    !hasExplicitSymposiumKeyword &&
    !isExplicitAllAccessTicket;

  const isGenericWorkshopOnlyTicket =
    /^(?:peserta\s+|member\s+)?(?:workshop|ws|hands[\s-]*on|wetlab|drylab)(?:\s+(?:only|saja|pass|umum|pre[\s-]*congress|full\s*pass))?$/i.test(
      ticketLower
    );

  // Only treat role as All-Access when the participant has no restrictive ticket overriding it
  const isAllAccessTicket =
    isExplicitAllAccessTicket ||
    (isPrivilegedTicket && !hasGenericWorkshopKeyword && !hasExplicitSymposiumKeyword) ||
    (!ticketRaw && isPrivilegedRole);

  // Strict ticket-based Symposium entitlement:
  // Workshop-only tickets (e.g. "Peserta Workshop Vet Nurse", "Workshop Versus Full Pass") must NOT
  // falsely receive the Symposium card unless Symposium / Bundling / All-Access is explicitly present.
  const hasSymposiumTicket = isWorkshopOnlyStrict
    ? false
    : hasExplicitSymposiumKeyword || isAllAccessTicket
      ? true
      : hasGenericWorkshopKeyword
        ? false
        : true;

  return {
    ticketLabel: ticketRaw || 'Simposium Full Pass',
    combinedNormalized,
    ticketLower,
    isAllAccessTicket,
    isWorkshopFullPass,
    isGenericWorkshopOnlyTicket,
    hasExplicitSymposiumKeyword,
    hasSymposiumTicket,
    hasGenericWorkshopKeyword,
  };
}

/**
 * Resolves which ID Card template(s) and field layout(s) should be used for a given participant
 * strictly based on their registered ticketType/customFields and the uploaded templates.
 */
export function resolveParticipantCardTemplates(
  participant: Participant,
  eventInfo: SymposiumInfo
): ParticipantCardResolution {
  const ctx = buildParticipantTicketContext(participant);
  const defaultLayout = normalizeIdentityCardLayout(eventInfo.identityCardLayout);
  const hasCustomDefaultTemplate = Boolean(
    eventInfo.customIdentityCardUrl && eventInfo.customIdentityCardUrl.trim()
  );
  const defaultOption: ResolvedIdentityCardOption = {
    key: 'default',
    label: 'Kartu Utama (Simposium)',
    shortLabel: 'Simposium',
    isWorkshop: false,
    templateUrl: eventInfo.customIdentityCardUrl || '',
    layout: defaultLayout,
    fileSlugSuffix: '',
  };

  const uploadedWorkshopTemplates = Object.values(
    eventInfo.workshopIdentityCardTemplates || {}
  ).filter((tpl) => Boolean(tpl && tpl.workshopKey && tpl.templateUrl));

  if (uploadedWorkshopTemplates.length === 0) {
    return {
      defaultOptionKey: 'default',
      options: [defaultOption],
      ticketLabel: ctx.ticketLabel,
      matchMode: 'symposium_only',
    };
  }

  // Detect tokens shared across ALL uploaded workshop templates (if >1) so shared words never misroute
  const sharedTokens = new Set<string>();
  if (uploadedWorkshopTemplates.length > 1) {
    const tokenSets = uploadedWorkshopTemplates.map(
      (tpl) => new Set(getWorkshopDistinctiveTokens(tpl.workshopLabel))
    );
    tokenSets[0].forEach((tok) => {
      if (tokenSets.every((set) => set.has(tok))) {
        sharedTokens.add(tok);
      }
    });
  }

  // Score each uploaded workshop template against the participant's ticket/customFields
  const scored = uploadedWorkshopTemplates.map((tpl) => ({
    tpl,
    score: scoreParticipantTextForWorkshop(ctx.combinedNormalized, tpl.workshopLabel, sharedTokens),
  }));

  // Include every workshop template that genuinely matches distinctive token(s) in the ticket
  // (supports both single-workshop tickets and multi-workshop / bundling tickets)
  const matchedTemplates = scored
    .filter((item) => item.score >= 8.5)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.tpl);

  const toOption = (tpl: WorkshopIdentityCardTemplate): ResolvedIdentityCardOption => ({
    key: tpl.workshopKey,
    label: tpl.workshopLabel,
    shortLabel: makeShortWorkshopLabel(tpl.workshopLabel),
    isWorkshop: true,
    templateUrl: tpl.templateUrl,
    layout: tpl.layout ? normalizeIdentityCardLayout(tpl.layout) : defaultLayout,
    fileSlugSuffix: `-${tpl.workshopKey.replace(/_/g, '-')}`,
  });

  // Case 1: Participant ticket specifically matches one or more uploaded workshop templates
  if (matchedTemplates.length > 0) {
    const wsOptions = matchedTemplates.map(toOption);
    if (ctx.hasSymposiumTicket) {
      // Bundling (e.g. "Bundling Simposium + Workshop Versus"): offer both Symposium & matched Workshop(s)
      const options = hasCustomDefaultTemplate
        ? [defaultOption, ...wsOptions]
        : [...wsOptions, defaultOption];
      return {
        defaultOptionKey: hasCustomDefaultTemplate ? 'default' : wsOptions[0].key,
        options,
        ticketLabel: ctx.ticketLabel,
        matchMode: 'bundling',
      };
    }
    // Strict Workshop-only ticket (e.g. "Workshop Vet Nurse - Nurse Excellence Pass"): ONLY matched workshop(s)
    return {
      defaultOptionKey: wsOptions[0].key,
      options: wsOptions,
      ticketLabel: ctx.ticketLabel,
      matchMode: 'specific_workshop',
    };
  }

  // Case 2: Workshop Full Pass or generic Workshop Only (no specific workshop name in ticket)
  if (ctx.isWorkshopFullPass || ctx.isGenericWorkshopOnlyTicket) {
    const wsOptions = uploadedWorkshopTemplates.map(toOption);
    if (ctx.hasSymposiumTicket) {
      return {
        defaultOptionKey: hasCustomDefaultTemplate ? 'default' : wsOptions[0].key,
        options: hasCustomDefaultTemplate
          ? [defaultOption, ...wsOptions]
          : [...wsOptions, defaultOption],
        ticketLabel: ctx.ticketLabel,
        matchMode: 'all_access',
      };
    }
    return {
      defaultOptionKey: wsOptions[0].key,
      options: wsOptions,
      ticketLabel: ctx.ticketLabel,
      matchMode: 'workshop_full',
    };
  }

  // Case 3: All-Access / VIP / Speaker / Panitia OR Bundling Simposium + generic "Workshop"
  if (
    ctx.isAllAccessTicket ||
    (ctx.hasExplicitSymposiumKeyword && ctx.hasGenericWorkshopKeyword)
  ) {
    const wsOptions = uploadedWorkshopTemplates.map(toOption);
    return {
      defaultOptionKey: hasCustomDefaultTemplate ? 'default' : wsOptions[0].key,
      options: hasCustomDefaultTemplate
        ? [defaultOption, ...wsOptions]
        : [...wsOptions, defaultOption],
      ticketLabel: ctx.ticketLabel,
      matchMode: 'all_access',
    };
  }

  // Case 4: Generic workshop keyword without Symposium (e.g. custom generic workshop label)
  if (ctx.hasGenericWorkshopKeyword && !ctx.hasSymposiumTicket) {
    const wsOptions = uploadedWorkshopTemplates.map(toOption);
    return {
      defaultOptionKey: wsOptions[0].key,
      options: wsOptions,
      ticketLabel: ctx.ticketLabel,
      matchMode: 'workshop_full',
    };
  }

  // Case 5: Symposium-only participant (e.g. "Simposium Full Pass", "Symposium Munas 5", "Regular")
  return {
    defaultOptionKey: 'default',
    options: [defaultOption],
    ticketLabel: ctx.ticketLabel,
    matchMode: 'symposium_only',
  };
}
