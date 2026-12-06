import { createHash } from 'node:crypto';
import {
  classifyBillTopics,
  classifyNodeTopics,
} from '../../src/shared/topics.js';
import type {
  BillItem,
  BillLatestVote,
  BillPartyVote,
  BillSupporterMp,
  BillSupportersDetail,
  CountryGovernmentData,
  DataSourceMeta,
  GovChangeEvent,
  GovEvent,
  GovNode,
  MemberCareerHistory,
  MemberHistoryRole,
  NewsItem,
} from '../../src/shared/types.js';
import { TtlCache } from '../cache.js';
import {
  getCountrySnapshot,
  getMemberHistoryCache,
  getSourceValidator,
  listChangeEvents,
  saveChangeEvents,
  saveCountrySnapshot,
  saveMemberHistoryCache,
  saveSourceValidator,
  touchCountryCheckedAt,
} from '../db.js';
import { computeSnapshotDiff, deriveHistoricalBillEvents } from '../diff.js';
import {
  fetchTextWithTimeout,
  parseRssItems,
  type RssItem,
} from '../http.js';
import {
  CANADA_BASELINE_BILLS,
  CANADA_BASELINE_EVENTS,
  CANADA_BASELINE_NEWS,
  CANADA_BASELINE_NODES,
} from './canada-baseline.js';

export const CANADA_ENDPOINTS = {
  ministryXml: 'https://www.ourcommons.ca/members/en/ministry/xml',
  mpsXml: 'https://www.ourcommons.ca/Members/en/search/xml',
  houseOfficersXml: 'https://www.ourcommons.ca/Members/en/house-officers/xml',
  parliamentarySecretariesXml:
    'https://www.ourcommons.ca/Members/en/parliamentary-secretaries/xml',
  memberRolesXml: (personId: string) =>
    `https://www.ourcommons.ca/members/en/${encodeURIComponent(personId)}/roles/xml`,
  legisinfoBillsJson: 'https://www.parl.ca/legisinfo/en/bills/json',
  legisinfoBillsRss: 'https://www.parl.ca/legisinfo/en/bills/rss',
  canadaNewsApi: (sinceIsoDate: string) =>
    `https://api.io.canada.ca/io-server/gc/news/en/v2?publishedDate%3E=${sinceIsoDate}`,
  openParliamentVotes: (session: string = '45-1') =>
    `https://api.openparliament.ca/votes/?session=${encodeURIComponent(session)}&format=json&limit=100`,
  openParliamentBills: (session: string = '45-1') =>
    `https://api.openparliament.ca/bills/?session=${encodeURIComponent(session)}&format=json&limit=200`,
  openParliamentBillDetail: (session: string, billNumber: string) =>
    `https://api.openparliament.ca/bills/${encodeURIComponent(session)}/${encodeURIComponent(billNumber.toUpperCase())}/?format=json`,
  openParliamentVoteDetail: (session: string, voteNumber: number) =>
    `https://api.openparliament.ca/votes/${encodeURIComponent(session)}/${voteNumber}/?format=json`,
  openParliamentVoteBallots: (session: string, voteNumber: number, limit: number = 25) =>
    `https://api.openparliament.ca/votes/ballots/?vote=${encodeURIComponent(`/votes/${session}/${voteNumber}/`)}&ballot=Yes&format=json&limit=${limit}`,
} as const;

function decodeXmlText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function getXmlField(block: string, tag: string): string {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
  return match ? decodeXmlText(match[1]) : '';
}

function toIsoDate(value: string, fallback: string = '2025-04-28'): string {
  if (!value) return fallback;
  const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return fallback;
}

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(Right Hon\.|Hon\.|Rt\. Hon\.|Dr\.|Mr\.|Ms\.|Mrs\.)\s+/i, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseMinistryXml(xml: string): GovNode[] {
  const nodes: GovNode[] = [];
  const blockRegex = /<Minister\b[^>]*>([\s\S]*?)<\/Minister>/gi;
  let match: RegExpExecArray | null;
  let pmId = 'ca-pm-mark-carney';

  while ((match = blockRegex.exec(xml)) !== null) {
    const block = match[1];
    const toDate = getXmlField(block, 'ToDateTime');
    if (toDate) continue; // skip former ministers if present

    const personId = getXmlField(block, 'PersonId');
    const honorific = getXmlField(block, 'PersonShortHonorific');
    const first = getXmlField(block, 'PersonOfficialFirstName');
    const last = getXmlField(block, 'PersonOfficialLastName');
    const title = getXmlField(block, 'Title');
    const province = getXmlField(block, 'ProvinceTerritoryName');
    const precedenceRaw = getXmlField(block, 'OrderOfPrecedence');
    const fromDate = toIsoDate(getXmlField(block, 'FromDateTime'), '2025-03-14');

    const fullName = [honorific, first, last].filter(Boolean).join(' ').trim();
    if (!fullName || !title) continue;

    const isPm = title.toLowerCase() === 'prime minister';
    const parsedRank = precedenceRaw ? Number.parseInt(precedenceRaw, 10) : Number.NaN;
    const precedenceRank =
      Number.isFinite(parsedRank) && parsedRank > 0 ? parsedRank : isPm ? 1 : undefined;
    const powerRole = isPm
      ? 'Head of Government'
      : precedenceRank !== undefined && precedenceRank >= 2 && precedenceRank <= 10
        ? 'Senior Cabinet'
        : 'Cabinet Minister';

    const id = isPm ? 'ca-pm-mark-carney' : `ca-cabinet-${personId || nodes.length + 1}`;
    if (isPm) pmId = id;

    nodes.push({
      id,
      name: fullName,
      title,
      roleType: isPm ? 'executive' : 'cabinet',
      parentId: isPm ? 'ca-governor-general' : pmId,
      ridingOrRegion: province || undefined,
      ...(precedenceRank !== undefined ? { precedenceRank } : {}),
      powerRole,
      officialUrl: personId
        ? `https://www.ourcommons.ca/members/en/${personId}`
        : 'https://www.ourcommons.ca/members/en/ministry',
      tenure: {
        startDate: fromDate,
        maxTermYears: 5,
        termBasis: isPm
          ? 'Confidence of the House of Commons (max 5-year Parliament)'
          : 'Holds office at the pleasure of the Prime Minister / Crown',
      },
    });
  }

  nodes.sort(
    (a, b) =>
      (a.precedenceRank ?? Number.MAX_SAFE_INTEGER) -
      (b.precedenceRank ?? Number.MAX_SAFE_INTEGER)
  );

  return nodes;
}

export function parseMpsXml(xml: string, limit: number = 350): GovNode[] {
  const nodes: GovNode[] = [];
  const blockRegex = /<MemberOfParliament\b[^>]*>([\s\S]*?)<\/MemberOfParliament>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(xml)) !== null && nodes.length < limit) {
    const block = match[1];
    const toDate = getXmlField(block, 'ToDateTime');
    if (toDate) continue;

    const personId = getXmlField(block, 'PersonId');
    const honorific = getXmlField(block, 'PersonShortHonorific');
    const first = getXmlField(block, 'PersonOfficialFirstName');
    const last = getXmlField(block, 'PersonOfficialLastName');
    const constituency = getXmlField(block, 'ConstituencyName');
    const province = getXmlField(block, 'ConstituencyProvinceTerritoryName');
    const caucus = getXmlField(block, 'CaucusShortName');
    const fromDate = toIsoDate(getXmlField(block, 'FromDateTime'), '2025-04-28');

    const fullName = [honorific, first, last].filter(Boolean).join(' ').trim();
    if (!fullName) continue;

    const riding = [constituency, province].filter(Boolean).join(', ');
    nodes.push({
      id: `ca-mp-${personId || nodes.length + 1}`,
      name: fullName,
      title: constituency ? `Member of Parliament — ${constituency}` : 'Member of Parliament',
      roleType: 'legislature_lower',
      parentId: 'ca-house-of-commons',
      party: caucus || undefined,
      ridingOrRegion: riding || undefined,
      officialUrl: personId
        ? `https://www.ourcommons.ca/members/en/${personId}`
        : 'https://www.ourcommons.ca/members/en',
      tenure: {
        startDate: fromDate,
        maxTermYears: 5,
        termBasis: 'Maximum 5-year term between general elections (Constitution Act, 1982, s. 4)',
      },
    });
  }

  return nodes;
}

function parseRoleXmlByPersonId(
  xml: string,
  tagName: string,
  checkToDate: boolean
): Map<string, string[]> {
  const rolesByPersonId = new Map<string, string[]>();
  const blockRegex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(xml)) !== null) {
    const block = match[1];
    if (checkToDate) {
      const toDate = getXmlField(block, 'ToDateTime');
      if (toDate) continue;
    }

    const personId = getXmlField(block, 'PersonId').trim();
    const title = getXmlField(block, 'Title').trim();
    if (!personId || !title) continue;

    const existing = rolesByPersonId.get(personId) ?? [];
    if (!existing.includes(title)) {
      existing.push(title);
      rolesByPersonId.set(personId, existing);
    }
  }

  return rolesByPersonId;
}

export function parseHouseOfficersXml(xml: string): Map<string, string[]> {
  return parseRoleXmlByPersonId(xml, 'HouseOfficer', true);
}

export function parseParliamentarySecretariesXml(xml: string): Map<string, string[]> {
  return parseRoleXmlByPersonId(xml, 'ParliamentarySecretary', false);
}

interface RawLegisinfoBill {
  Id?: number | string;
  NumberCode?: string;
  LongTitleEn?: string;
  ShortTitleEn?: string;
  BillDocumentTypeNameEn?: string;
  OriginatingChamberNameEn?: string;
  StatusNameEn?: string;
  LatestCompletedMajorStageNameEn?: string;
  OngoingStageNameEn?: string;
  LatestCompletedBillStageDateTime?: string;
  ParliamentNumber?: number;
  SessionNumber?: number;
  SponsorPersonId?: number | string;
  SponsorPersonName?: string;
  SponsorPersonShortHonorificEn?: string;
  SponsorPersonOfficialFirstName?: string;
  SponsorPersonOfficialLastName?: string;
  SponsorAffiliationTitleEn?: string;
  SponsorAffiliationRoleNameEn?: string;
  SponsorConstituencyNameEn?: string;
  IsGovernmentBill?: boolean;
  PassedHouseFirstReadingDateTime?: string;
  PassedHouseSecondReadingDateTime?: string;
  PassedHouseThirdReadingDateTime?: string;
  PassedSenateFirstReadingDateTime?: string;
  PassedSenateSecondReadingDateTime?: string;
  PassedSenateThirdReadingDateTime?: string;
  ReceivedRoyalAssentDateTime?: string;
  DidReinstateFromPreviousSession?: boolean;
  ReinstatedFromBillNumberCode?: string;
}

const ROYAL_ASSENT_LABEL = 'Governor General / Crown (Royal Assent)';
const DEFAULT_GG_NODE_ID = 'ca-governor-general';
const sponsorPersonIdByBill = new WeakMap<BillItem, string>();
const sponsorSlugByBill = new WeakMap<BillItem, string>();

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function buildAdministrationLabel(parliamentNumber: number): string {
  const ordinal = formatOrdinal(parliamentNumber);
  if (parliamentNumber === 45) return `${ordinal} Parliament (Carney Ministry)`;
  if (parliamentNumber === 44) return `${ordinal} Parliament (Trudeau Ministry)`;
  return `${ordinal} Parliament`;
}

function buildBillMilestones(b: RawLegisinfoBill): Array<{ label: string; date: string }> {
  const candidates: Array<{ label: string; raw?: string }> = [
    { label: 'House 1st Reading', raw: b.PassedHouseFirstReadingDateTime },
    { label: 'House 2nd Reading', raw: b.PassedHouseSecondReadingDateTime },
    { label: 'House 3rd Reading', raw: b.PassedHouseThirdReadingDateTime },
    { label: 'Senate 1st Reading', raw: b.PassedSenateFirstReadingDateTime },
    { label: 'Senate 2nd Reading', raw: b.PassedSenateSecondReadingDateTime },
    { label: 'Senate 3rd Reading', raw: b.PassedSenateThirdReadingDateTime },
    { label: 'Royal Assent', raw: b.ReceivedRoyalAssentDateTime },
  ];

  const milestones: Array<{ label: string; date: string }> = [];
  for (const item of candidates) {
    if (!item.raw) continue;
    const date = toIsoDate(String(item.raw), '');
    if (date) {
      milestones.push({ label: item.label, date });
    }
  }

  return milestones.sort((a, bMilestone) => a.date.localeCompare(bMilestone.date));
}

export function parseLegisinfoBillsJson(rawText: string, limit: number = 250): BillItem[] {
  const parsed = JSON.parse(rawText) as unknown;
  if (!Array.isArray(parsed)) return [];

  const bills: BillItem[] = [];
  for (const item of parsed.slice(0, limit)) {
    const b = item as RawLegisinfoBill;
    const number = String(b.NumberCode ?? '').trim();
    const title = String(b.ShortTitleEn || b.LongTitleEn || '').trim();
    if (!number || !title) continue;

    const parl = b.ParliamentNumber ?? 45;
    const sess = b.SessionNumber ?? 1;
    const parliamentSession = `${parl}-${sess}`;
    const lastUpdated = toIsoDate(String(b.LatestCompletedBillStageDateTime ?? ''), '2025-05-27');
    const composedSponsor = [
      b.SponsorPersonShortHonorificEn,
      b.SponsorPersonOfficialFirstName,
      b.SponsorPersonOfficialLastName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    const sponsorName = String(b.SponsorPersonName ?? '').trim() || composedSponsor || undefined;
    const sponsorRoleRaw = String(
      b.SponsorAffiliationTitleEn || b.SponsorAffiliationRoleNameEn || ''
    ).trim();
    const longTitle = b.LongTitleEn ? String(b.LongTitleEn).trim() || undefined : undefined;
    const billType = b.BillDocumentTypeNameEn
      ? String(b.BillDocumentTypeNameEn).trim() || undefined
      : undefined;
    const originatingChamber = b.OriginatingChamberNameEn
      ? String(b.OriginatingChamberNameEn).trim() || undefined
      : undefined;
    const sponsorConstituency = b.SponsorConstituencyNameEn
      ? String(b.SponsorConstituencyNameEn).trim() || undefined
      : undefined;
    const enactedDate = b.ReceivedRoyalAssentDateTime
      ? toIsoDate(String(b.ReceivedRoyalAssentDateTime), '') || undefined
      : undefined;
    const administration = buildAdministrationLabel(parl);
    const reinstatedFrom = b.DidReinstateFromPreviousSession
      ? String(b.ReinstatedFromBillNumberCode ?? '').trim() || 'Previous Session'
      : undefined;
    const milestones = buildBillMilestones(b);
    const summary = b.LongTitleEn && b.ShortTitleEn ? String(b.LongTitleEn).trim() : undefined;
    const isGovernmentBill =
      b.IsGovernmentBill === true || /\bgovernment bill\b/i.test(billType ?? '');

    const bill: BillItem = {
      id: `ca-bill-${parliamentSession}-${number.toLowerCase()}`,
      number,
      title,
      ...(longTitle ? { longTitle } : {}),
      ...(billType ? { billType } : {}),
      ...(originatingChamber ? { originatingChamber } : {}),
      status: String(b.StatusNameEn ?? 'Active').trim(),
      stage: String(b.OngoingStageNameEn || b.LatestCompletedMajorStageNameEn || 'Introduced').trim(),
      parliamentSession,
      administration,
      ...(reinstatedFrom ? { reinstatedFrom } : {}),
      sponsorName,
      ...(sponsorRoleRaw ? { sponsorRole: sponsorRoleRaw } : {}),
      ...(sponsorConstituency ? { sponsorConstituency } : {}),
      ...(isGovernmentBill || typeof b.IsGovernmentBill === 'boolean'
        ? { isGovernmentBill }
        : {}),
      introducedDate: milestones[0]?.date ?? lastUpdated,
      lastUpdated,
      ...(enactedDate
        ? {
            enactedDate,
            enactedBy: ROYAL_ASSENT_LABEL,
            enactedByNodeId: DEFAULT_GG_NODE_ID,
          }
        : {}),
      officialUrl: `https://www.parl.ca/legisinfo/en/bill/${parliamentSession}/${number.toLowerCase()}`,
      summary,
      ...(milestones.length > 0 ? { milestones } : {}),
    };
    bill.topics = classifyBillTopics(bill);

    if (b.SponsorPersonId !== undefined && b.SponsorPersonId !== null && String(b.SponsorPersonId).trim()) {
      sponsorPersonIdByBill.set(bill, String(b.SponsorPersonId).trim());
    }

    bills.push(bill);
  }

  return bills;
}

export function mapRssToGovEvents(items: RssItem[]): GovEvent[] {
  return items.map((item, index) => ({
    id: `ca-event-rss-${index + 1}`,
    title: item.title,
    date: toIsoDate(item.pubDate, new Date().toISOString().slice(0, 10)),
    category: 'legislation',
    description: item.description || 'Parliamentary legislative update from LEGISinfo.',
    officialUrl: item.link,
  }));
}

interface RawCanadaNewsEntry {
  title?: string;
  teaser?: string;
  publishedDate?: string;
  link?: string | { href?: string };
}

export function parseCanadaNewsJson(rawText: string, limit: number = 25): NewsItem[] {
  const parsed = JSON.parse(rawText) as { feed?: { entry?: RawCanadaNewsEntry[] } };
  const entries = parsed?.feed?.entry;
  if (!Array.isArray(entries)) return [];

  const news: NewsItem[] = [];
  for (const entry of entries.slice(0, limit)) {
    const title = String(entry.title ?? '').trim();
    const url =
      typeof entry.link === 'string'
        ? entry.link.trim()
        : String(entry.link?.href ?? '').trim();
    if (!title || !url) continue;

    news.push({
      id: `ca-news-${news.length + 1}`,
      title,
      source: 'Canada.ca Official News',
      publishedAt: toIsoDate(String(entry.publishedDate ?? ''), new Date().toISOString().slice(0, 10)),
      url,
      summary: entry.teaser ? String(entry.teaser).trim() : undefined,
    });
  }

  return news;
}

function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scoreBillsByActivity(
  bills: BillItem[],
  news: NewsItem[] = []
): BillItem[] {
  const preparedNews = news.map((item) => ({
    lowerTitle: item.title.toLowerCase(),
    paddedNormalizedTitle: ` ${normalizeSearchText(item.title)} `,
  }));

  return bills.map((bill) => {
    const normalizedBillTitle = normalizeSearchText(bill.title);
    const hasBillNumber = bill.number.trim().length > 0;
    const billNumberPattern = new RegExp(
      `(?:^|[^a-z0-9])${escapeRegExp(bill.number.toLowerCase())}(?:$|[^a-z0-9])`
    );

    let newsMatchCount = 0;
    for (const item of preparedNews) {
      const mentionsNumber = hasBillNumber && billNumberPattern.test(item.lowerTitle);
      const mentionsTitle =
        normalizedBillTitle.length >= 12 &&
        item.paddedNormalizedTitle.includes(` ${normalizedBillTitle} `);
      if (mentionsNumber || mentionsTitle) {
        newsMatchCount += 1;
      }
    }
    const newsBoost = Math.min(30, newsMatchCount * 15);

    const popularityScore =
      (bill.supporters?.latestVote ? 25 : 0) +
      newsBoost +
      (bill.isGovernmentBill ? 12 : 0) +
      (bill.enactedDate ? 10 : 0) +
      (bill.milestones?.length ?? 0) * 3;

    return {
      ...bill,
      popularityScore,
    };
  });
}

interface RawOpenParliamentVote {
  bill_url?: string | null;
  session?: string;
  number?: number;
  date?: string;
  description?: { en?: string; fr?: string } | string;
  result?: string;
  yea_total?: number;
  nay_total?: number;
  paired_total?: number;
  url?: string;
}

export function parseOpenParliamentVotesJson(rawText: string): Map<string, BillLatestVote> {
  const votesByBill = new Map<string, BillLatestVote>();
  const parsed = JSON.parse(rawText) as { objects?: RawOpenParliamentVote[] };
  if (!Array.isArray(parsed?.objects)) return votesByBill;

  for (const v of parsed.objects) {
    if (!v.bill_url || typeof v.number !== 'number') continue;
    const match = /^\/bills\/([^/]+)\/([^/]+)\/?$/i.exec(v.bill_url.trim());
    if (!match) continue;

    const session = match[1];
    const billNumber = match[2].toUpperCase();
    const key = `${session}:${billNumber}`;

    const existing = votesByBill.get(key);
    if (existing && existing.voteNumber >= v.number) continue;

    const description =
      typeof v.description === 'string'
        ? v.description
        : String(v.description?.en ?? `Vote #${v.number}`).trim();
    const votePath = v.url?.startsWith('/') ? v.url : `/votes/${session}/${v.number}/`;

    votesByBill.set(key, {
      voteNumber: v.number,
      date: toIsoDate(String(v.date ?? ''), new Date().toISOString().slice(0, 10)),
      description,
      result: String(v.result ?? 'Recorded').trim(),
      yeaTotal: Number(v.yea_total ?? 0),
      nayTotal: Number(v.nay_total ?? 0),
      pairedTotal: Number(v.paired_total ?? 0),
      officialVoteUrl: `https://openparliament.ca${votePath}`,
    });
  }

  return votesByBill;
}

interface RawOpenParliamentBillListEntry {
  number?: string;
  session?: string;
  introduced?: string;
  url?: string;
}

export function parseOpenParliamentBillsListJson(rawText: string): Map<string, string> {
  const introducedByBill = new Map<string, string>();
  const parsed = JSON.parse(rawText) as { objects?: RawOpenParliamentBillListEntry[] };
  if (!Array.isArray(parsed?.objects)) return introducedByBill;

  for (const item of parsed.objects) {
    const introduced = item.introduced ? toIsoDate(String(item.introduced), '') : '';
    if (!introduced) continue;

    let session = item.session ? String(item.session).trim() : '';
    let billNumber = item.number ? String(item.number).trim().toUpperCase() : '';
    if ((!session || !billNumber) && item.url) {
      const match = /^\/bills\/([^/]+)\/([^/]+)\/?$/i.exec(item.url.trim());
      if (match) {
        session = session || match[1];
        billNumber = billNumber || match[2].toUpperCase();
      }
    }
    if (!session || !billNumber) continue;

    introducedByBill.set(`${session}:${billNumber}`, introduced);
  }

  return introducedByBill;
}

interface RawOpenParliamentBillDetail {
  introduced?: string;
  sponsor_politician_url?: string | null;
}

function formatPoliticianSlugAsName(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function extractSlugFromPoliticianUrl(politicianUrl?: string | null): string | undefined {
  if (!politicianUrl) return undefined;
  const match = /\/politicians\/([^/]+)\/?$/i.exec(politicianUrl.trim());
  return match ? match[1] : undefined;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current]);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function selectPriorityBillsForSponsorLookup(
  bills: BillItem[],
  votesByBill: Map<string, BillLatestVote>,
  limit: number = 80
): BillItem[] {
  const candidates = bills.filter((bill) => !bill.sponsorName);
  const scored = candidates.map((bill, index) => {
    const voteKey = `${bill.parliamentSession}:${bill.number.toUpperCase()}`;
    const upperNum = bill.number.toUpperCase();
    let priority = 5;
    if (bill.isGovernmentBill) priority = 0;
    else if (votesByBill.has(voteKey)) priority = 1;
    else if (bill.enactedDate) priority = 2;
    else if (upperNum.startsWith('C-')) priority = 3;
    else if (upperNum.startsWith('S-')) priority = 4;
    return { bill, priority, index };
  });

  scored.sort((a, b) => a.priority - b.priority || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.bill);
}

function buildBackingSummary(bill: BillItem, latestVote?: BillLatestVote): string {
  if (latestVote) {
    const pairedPart = latestVote.pairedTotal > 0 ? `, ${latestVote.pairedTotal} Paired` : '';
    return `${latestVote.result} (${latestVote.yeaTotal} Yea, ${latestVote.nayTotal} Nay${pairedPart}) on ${latestVote.date}`;
  }
  if (bill.isGovernmentBill) {
    const partyPart = bill.sponsorParty ? ` (${bill.sponsorParty})` : '';
    const rolePart = bill.sponsorRole ? ` — ${bill.sponsorRole}` : '';
    return `Government bill${partyPart}${rolePart}`;
  }
  if (bill.sponsorName) {
    const partyPart = bill.sponsorParty ? ` (${bill.sponsorParty})` : '';
    return `Sponsored by ${bill.sponsorName}${partyPart}`;
  }
  return 'Awaiting recorded vote';
}

function extractNodePersonId(node: GovNode): string | undefined {
  const urlMatch = node.officialUrl ? /\/members\/en\/(\d+)/i.exec(node.officialUrl) : null;
  if (urlMatch) return urlMatch[1];
  const idMatch = /^ca-(?:cabinet|minister|mp|senator)-(\d+)$/i.exec(node.id);
  return idMatch ? idMatch[1] : undefined;
}

function isExecutiveOrCabinetNode(node: GovNode): boolean {
  return node.roleType === 'executive' || node.roleType === 'cabinet';
}

function isLegislatureNode(node: GovNode): boolean {
  return node.roleType === 'legislature_lower' || node.roleType === 'legislature_upper';
}

function formatLinkedRoleLabel(counterpart: GovNode): string {
  if (counterpart.roleType === 'legislature_lower') {
    const titleRiding = /Member of Parliament\s*[—-]\s*(.+)$/i.exec(counterpart.title)?.[1]?.trim();
    const regionRiding = counterpart.ridingOrRegion?.split(',')[0]?.trim();
    const riding = titleRiding || regionRiding;
    return riding ? `MP: ${riding}` : 'MP';
  }
  if (counterpart.roleType === 'legislature_upper') {
    const region = counterpart.ridingOrRegion?.split(',')[0]?.trim();
    return region ? `Senator: ${region}` : 'Senator';
  }
  if (counterpart.roleType === 'cabinet') {
    return `Cabinet: ${counterpart.title}`;
  }
  return `Executive: ${counterpart.title}`;
}

function nodeMatchPriority(node: GovNode): number {
  if (node.roleType === 'executive' || node.roleType === 'cabinet') return 0;
  if (node.roleType === 'legislature_lower' || node.roleType === 'legislature_upper') return 1;
  return 2;
}

function pickPreferredNode(existing: GovNode | undefined, candidate: GovNode): GovNode {
  if (!existing) return candidate;
  return nodeMatchPriority(candidate) < nodeMatchPriority(existing) ? candidate : existing;
}

function buildDraftedBy(bill: BillItem): string | undefined {
  if (bill.draftedBy) return bill.draftedBy;
  const sponsorDetails = [bill.sponsorName, bill.sponsorParty].filter(Boolean).join(', ');
  if (bill.isGovernmentBill) {
    if (sponsorDetails) return `Cabinet / Government (${sponsorDetails})`;
    if (bill.sponsorRole) return `Cabinet / Government (${bill.sponsorRole})`;
    return 'Cabinet / Government';
  }
  const isSenate =
    bill.originatingChamber === 'Senate' ||
    Boolean(bill.billType?.toLowerCase().includes('senate')) ||
    bill.number.toUpperCase().startsWith('S-');
  if (isSenate) {
    if (sponsorDetails) return `Senate Sponsor (${sponsorDetails})`;
    if (bill.sponsorRole) return `Senate Sponsor (${bill.sponsorRole})`;
    return 'Senate Sponsor';
  }
  if (bill.sponsorName || bill.billType?.toLowerCase().includes('private')) {
    if (sponsorDetails) return `Private Member (${sponsorDetails})`;
    if (bill.sponsorRole) return `Private Member (${bill.sponsorRole})`;
    return 'Private Member';
  }
  return undefined;
}

function toFirstInitialLastNameKey(normalizedName: string): string | undefined {
  const parts = normalizedName.split(' ').filter(Boolean);
  if (parts.length < 2) return undefined;
  const firstInitial = parts[0][0];
  const lastName = parts[parts.length - 1];
  return firstInitial && lastName ? `${firstInitial}:${lastName}` : undefined;
}

function isHouseOfCommonsMpNode(node: GovNode): boolean {
  return (
    node.roleType === 'legislature_lower' &&
    node.id !== 'ca-house-of-commons' &&
    !node.id.startsWith('ca-caucus-')
  );
}

function toCaucusSlug(party: string): string {
  return (
    party
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'independent'
  );
}

function buildCaucusHierarchy(nodes: GovNode[]): {
  caucusNodes: GovNode[];
  caucusIdByParty: Map<string, string>;
  governingParty?: string;
  officialOppositionParty?: string;
} {
  const countsByParty = new Map<string, number>();
  let totalMps = 0;

  for (const node of nodes) {
    if (!isHouseOfCommonsMpNode(node)) continue;
    const party = node.party?.trim() || 'Independent';
    countsByParty.set(party, (countsByParty.get(party) ?? 0) + 1);
    totalMps += 1;
  }

  if (totalMps === 0) {
    return {
      caucusNodes: [],
      caucusIdByParty: new Map(),
    };
  }

  const sorted = Array.from(countsByParty.entries()).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0].localeCompare(b[0]);
  });

  const majorityThreshold = Math.floor(totalMps / 2) + 1;
  const governingParty = sorted[0]?.[0];
  const officialOppositionParty = sorted[1]?.[0];
  const caucusIdByParty = new Map<string, string>();

  const caucusNodes: GovNode[] = sorted.map(([party, seatCount], idx) => {
    const caucusId = `ca-caucus-${toCaucusSlug(party)}`;
    caucusIdByParty.set(party, caucusId);
    const pct = Math.round((seatCount / totalMps) * 100);

    let powerRole: string;
    if (idx === 0) {
      powerRole =
        seatCount >= majorityThreshold
          ? `Governing Party · Majority (+${seatCount - majorityThreshold})`
          : 'Governing Party · Minority';
    } else if (idx === 1) {
      powerRole = 'Official Opposition';
    } else {
      powerRole = 'Opposition / Other';
    }

    return {
      id: caucusId,
      name: `${party} Caucus`,
      title: `${seatCount} seats (${pct}%)`,
      roleType: 'legislature_lower',
      parentId: 'ca-house-of-commons',
      seatCount,
      party,
      powerRole,
      tenure: {
        startDate: '2025-04-28',
        maxTermYears: 5,
        termBasis: 'House of Commons parliamentary caucus',
      },
    };
  });

  return {
    caucusNodes,
    caucusIdByParty,
    governingParty,
    officialOppositionParty,
  };
}

export function enrichNodesAndBills(
  rawNodes: GovNode[],
  rawBills: BillItem[],
  votesByBill: Map<string, BillLatestVote>,
  houseOfficersByPersonId: Map<string, string[]> = new Map(),
  parlSecsByPersonId: Map<string, string[]> = new Map()
): { nodes: GovNode[]; bills: BillItem[] } {
  const partyByName = new Map<string, string>();
  const partyByPersonId = new Map<string, string>();
  const bestNodeByName = new Map<string, GovNode>();
  const bestNodeByPersonId = new Map<string, GovNode>();
  const uniqueNodeByInitialLast = new Map<string, GovNode | null>();
  const execByPersonId = new Map<string, GovNode>();
  const execByName = new Map<string, GovNode>();
  const legByPersonId = new Map<string, GovNode>();
  const legByName = new Map<string, GovNode>();

  for (const node of rawNodes) {
    const key = normalizeName(node.name);
    const personId = extractNodePersonId(node);

    if (key) {
      bestNodeByName.set(key, pickPreferredNode(bestNodeByName.get(key), node));
      const initialLastKey = toFirstInitialLastNameKey(key);
      if (initialLastKey) {
        const existing = uniqueNodeByInitialLast.get(initialLastKey);
        if (existing === undefined) {
          uniqueNodeByInitialLast.set(initialLastKey, node);
        } else if (existing !== null) {
          const existingKey = normalizeName(existing.name);
          const existingPersonId = extractNodePersonId(existing);
          const isSamePerson =
            existingKey === key || (Boolean(personId) && personId === existingPersonId);
          uniqueNodeByInitialLast.set(
            initialLastKey,
            isSamePerson ? pickPreferredNode(existing, node) : null
          );
        }
      }
    }
    if (personId) {
      bestNodeByPersonId.set(personId, pickPreferredNode(bestNodeByPersonId.get(personId), node));
    }
    if (isExecutiveOrCabinetNode(node)) {
      if (personId && !execByPersonId.has(personId)) execByPersonId.set(personId, node);
      if (key && !execByName.has(key)) execByName.set(key, node);
    } else if (isLegislatureNode(node)) {
      if (personId && !legByPersonId.has(personId)) legByPersonId.set(personId, node);
      if (key && !legByName.has(key)) legByName.set(key, node);
    }
    if (node.party) {
      if (key && !partyByName.has(key)) {
        partyByName.set(key, node.party);
      }
      if (personId && !partyByPersonId.has(personId)) {
        partyByPersonId.set(personId, node.party);
      }
    }
  }

  const ggNodeId =
    rawNodes.find((n) => n.id === DEFAULT_GG_NODE_ID || n.id === 'ca-gg')?.id ?? DEFAULT_GG_NODE_ID;

  const bills = rawBills.map((bill) => {
    const sponsorPersonId = sponsorPersonIdByBill.get(bill);
    const sponsorSlug = sponsorSlugByBill.get(bill);
    const sponsorKey = bill.sponsorName
      ? normalizeName(bill.sponsorName)
      : sponsorSlug
        ? normalizeName(sponsorSlug.replace(/-/g, ' '))
        : '';
    const sponsorInitialLast = sponsorKey ? toFirstInitialLastNameKey(sponsorKey) : undefined;
    const matchedNode =
      (sponsorPersonId ? bestNodeByPersonId.get(sponsorPersonId) : undefined) ??
      (sponsorKey ? bestNodeByName.get(sponsorKey) : undefined) ??
      (sponsorInitialLast
        ? (uniqueNodeByInitialLast.get(sponsorInitialLast) ?? undefined)
        : undefined);

    const sponsorNodeId = bill.sponsorNodeId ?? matchedNode?.id;
    const sponsorParty =
      bill.sponsorParty ??
      matchedNode?.party ??
      (sponsorPersonId ? partyByPersonId.get(sponsorPersonId) : undefined) ??
      (sponsorKey ? partyByName.get(sponsorKey) : undefined) ??
      (bill.isGovernmentBill ? 'Governing Party / Cabinet' : undefined);

    const voteKey = `${bill.parliamentSession}:${bill.number.toUpperCase()}`;
    const latestVote = votesByBill.get(voteKey);
    const topics = bill.topics && bill.topics.length > 0 ? bill.topics : classifyBillTopics(bill);

    const parlNumber = Number.parseInt(bill.parliamentSession.split('-')[0] ?? '', 10);
    const administration =
      bill.administration ?? (Number.isFinite(parlNumber) ? buildAdministrationLabel(parlNumber) : undefined);

    const resolvedSponsorName =
      bill.sponsorName ?? matchedNode?.name ?? (sponsorSlug ? formatPoliticianSlugAsName(sponsorSlug) : undefined);
    const resolvedSponsorRole = bill.sponsorRole ?? matchedNode?.title;

    const enrichedBill: BillItem = {
      ...bill,
      ...(resolvedSponsorName ? { sponsorName: resolvedSponsorName } : {}),
      ...(resolvedSponsorRole ? { sponsorRole: resolvedSponsorRole } : {}),
      ...(administration ? { administration } : {}),
      ...(sponsorNodeId ? { sponsorNodeId } : {}),
      ...(sponsorParty ? { sponsorParty } : {}),
      ...(bill.enactedDate
        ? {
            enactedBy: bill.enactedBy ?? ROYAL_ASSENT_LABEL,
            enactedByNodeId: bill.enactedByNodeId ?? ggNodeId,
          }
        : {}),
      topics,
    };

    const draftedBy = buildDraftedBy(enrichedBill);
    if (draftedBy) {
      enrichedBill.draftedBy = draftedBy;
    }

    enrichedBill.supporters = {
      backingSummary: buildBackingSummary(enrichedBill, latestVote),
      ...(sponsorParty ? { sponsorParty } : {}),
      ...(latestVote ? { latestVote } : {}),
    };

    return enrichedBill;
  });

  const billsByNodeId = new Map<string, string[]>();
  for (const bill of bills) {
    if (!bill.sponsorNodeId) continue;
    const list = billsByNodeId.get(bill.sponsorNodeId) ?? [];
    list.push(bill.id);
    billsByNodeId.set(bill.sponsorNodeId, list);
  }

  const baseNodes = rawNodes.filter((node) => !node.id.startsWith('ca-caucus-'));
  const rawNodesById = new Map(baseNodes.map((node) => [node.id, node]));
  const { caucusNodes, caucusIdByParty, governingParty, officialOppositionParty } =
    buildCaucusHierarchy(baseNodes);

  const mpTierById = new Map<string, { tier: number; subRank: number }>();

  const enrichedBaseNodes = baseNodes.map((node) => {
    const key = normalizeName(node.name);
    const personId = extractNodePersonId(node);
    const matchedBills = billsByNodeId.get(node.id);
    const matchedParty =
      node.party ??
      (personId ? partyByPersonId.get(personId) : undefined) ??
      (key ? partyByName.get(key) : undefined);
    const topics = node.topics && node.topics.length > 0 ? node.topics : classifyNodeTopics(node);

    let linkedCounterpart: GovNode | undefined;
    if (isExecutiveOrCabinetNode(node)) {
      linkedCounterpart =
        (personId ? legByPersonId.get(personId) : undefined) ?? (key ? legByName.get(key) : undefined);
    } else if (isLegislatureNode(node)) {
      linkedCounterpart =
        (personId ? execByPersonId.get(personId) : undefined) ?? (key ? execByName.get(key) : undefined);
    }

    const linkedNodeId = node.linkedNodeId ?? linkedCounterpart?.id;
    const linkedRoleLabel =
      node.linkedRoleLabel ?? (linkedCounterpart ? formatLinkedRoleLabel(linkedCounterpart) : undefined);

    let parentId = node.parentId;
    let powerRole = node.powerRole;
    let title = node.title;

    if (isHouseOfCommonsMpNode(node)) {
      const mpParty = matchedParty?.trim() || 'Independent';
      const caucusParentId = caucusIdByParty.get(mpParty);
      if (caucusParentId) {
        parentId = caucusParentId;
      }

      const linkedExecTarget =
        linkedCounterpart ?? (linkedNodeId ? rawNodesById.get(linkedNodeId) : undefined);
      const hasCabinetLink = Boolean(linkedExecTarget && isExecutiveOrCabinetNode(linkedExecTarget));
      const officerTitles = personId ? (houseOfficersByPersonId.get(personId) ?? []) : [];
      const parlSecTitles = personId ? (parlSecsByPersonId.get(personId) ?? []) : [];

      const isSpeaker = officerTitles.some((t) => /\bspeaker\b/i.test(t));
      const isHouseLeader = officerTitles.some((t) =>
        /\bhouse\s+leader\b|\bleader of the government in the house\b/i.test(t)
      );
      const isLeader =
        !isHouseLeader && officerTitles.some((t) => /\bleader of\b/i.test(t));
      const officialRoleTitle = officerTitles[0] ?? parlSecTitles[0];

      if (officialRoleTitle && !title.toLowerCase().includes(officialRoleTitle.toLowerCase())) {
        title = `${officialRoleTitle} · ${title}`;
      }

      if (isSpeaker) {
        powerRole = 'Speaker';
        mpTierById.set(node.id, { tier: 0, subRank: 0 });
      } else if (isLeader) {
        powerRole = 'Party Leader';
        mpTierById.set(node.id, { tier: 0, subRank: 1 });
      } else if (hasCabinetLink) {
        powerRole = 'Governing Cabinet';
        mpTierById.set(node.id, { tier: 1, subRank: linkedExecTarget?.precedenceRank ?? 999 });
      } else if (officerTitles.length > 0) {
        powerRole = 'House Officer';
        mpTierById.set(node.id, { tier: 2, subRank: 0 });
      } else if (parlSecTitles.length > 0) {
        powerRole = 'Parliamentary Secretary';
        mpTierById.set(node.id, { tier: 3, subRank: 0 });
      } else {
        if (governingParty && mpParty === governingParty) {
          powerRole = 'Governing Backbench';
        } else if (officialOppositionParty && mpParty === officialOppositionParty) {
          powerRole = 'Official Opposition';
        } else {
          powerRole = 'Opposition MP';
        }
        const billCount = matchedBills?.length ?? 0;
        if (billCount > 0) {
          mpTierById.set(node.id, { tier: 4, subRank: -billCount });
        } else {
          mpTierById.set(node.id, { tier: 5, subRank: 0 });
        }
      }
    }

    return {
      ...node,
      title,
      parentId,
      ...(powerRole ? { powerRole } : {}),
      ...(matchedParty ? { party: matchedParty } : {}),
      ...(matchedBills && matchedBills.length > 0 ? { billsSponsoredIds: matchedBills } : {}),
      ...(linkedNodeId ? { linkedNodeId } : {}),
      ...(linkedRoleLabel ? { linkedRoleLabel } : {}),
      topics,
    };
  });

  // Sort MPs within each caucus by intra-caucus power tier and assign sequential precedenceRank
  const nonCaucusNodes: GovNode[] = [];
  const mpsByCaucus = new Map<string, GovNode[]>();

  for (const node of enrichedBaseNodes) {
    if (node.parentId?.startsWith('ca-caucus-')) {
      const list = mpsByCaucus.get(node.parentId) ?? [];
      list.push(node);
      mpsByCaucus.set(node.parentId, list);
    } else {
      nonCaucusNodes.push(node);
    }
  }

  const rankedCaucusMps: GovNode[] = [];
  for (const caucus of caucusNodes) {
    const members = mpsByCaucus.get(caucus.id) ?? [];
    members.sort((a, b) => {
      const rankA = mpTierById.get(a.id) ?? { tier: 5, subRank: 0 };
      const rankB = mpTierById.get(b.id) ?? { tier: 5, subRank: 0 };
      if (rankA.tier !== rankB.tier) return rankA.tier - rankB.tier;
      if (rankA.subRank !== rankB.subRank) return rankA.subRank - rankB.subRank;
      const dateDiff = a.tenure.startDate.localeCompare(b.tenure.startDate);
      if (dateDiff !== 0) return dateDiff;
      return a.name.localeCompare(b.name);
    });
    members.forEach((member, index) => {
      rankedCaucusMps.push({
        ...member,
        precedenceRank: index + 1,
      });
    });
  }

  const enrichedCaucusNodes = caucusNodes.map((caucus) => ({
    ...caucus,
    topics: classifyNodeTopics(caucus),
  }));

  const hocIndex = nonCaucusNodes.findIndex((node) => node.id === 'ca-house-of-commons');
  const nodes =
    hocIndex >= 0
      ? [
          ...nonCaucusNodes.slice(0, hocIndex + 1),
          ...enrichedCaucusNodes,
          ...rankedCaucusMps,
          ...nonCaucusNodes.slice(hocIndex + 1),
        ]
      : [...nonCaucusNodes, ...enrichedCaucusNodes, ...rankedCaucusMps];

  return { nodes, bills };
}

function getRecentDateIso(daysAgo: number): string {
  const date = new Date(Date.now() - daysAgo * 86_400_000);
  return date.toISOString().slice(0, 10);
}

const CONDITIONAL_USER_AGENT = 'cmp-gov-org-chart/0.1 (civic-data-explorer)';

export interface ConditionalFetchResult {
  status: 'not_modified' | 'ok';
  changed: boolean;
  text?: string;
  etag: string | null;
  lastModified: string | null;
  contentHash: string | null;
}

export function computeContentHash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export async function fetchWithValidators(
  url: string,
  timeoutMs: number = 8000
): Promise<ConditionalFetchResult> {
  const existing = getSourceValidator(url);
  const headers: Record<string, string> = {
    'User-Agent': CONDITIONAL_USER_AGENT,
  };
  if (existing?.etag) {
    headers['If-None-Match'] = existing.etag;
  }
  if (existing?.lastModified) {
    headers['If-Modified-Since'] = existing.lastModified;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers,
    });

    if (response.status === 304) {
      return {
        status: 'not_modified',
        changed: false,
        etag: response.headers?.get?.('etag') ?? existing?.etag ?? null,
        lastModified: response.headers?.get?.('last-modified') ?? existing?.lastModified ?? null,
        contentHash: existing?.contentHash ?? null,
      };
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
    }

    const text = await response.text();
    const contentHash = computeContentHash(text);
    const etag = response.headers?.get?.('etag') ?? null;
    const lastModified = response.headers?.get?.('last-modified') ?? null;
    const changed = !existing?.contentHash || existing.contentHash !== contentHash;

    saveSourceValidator(url, {
      etag,
      lastModified,
      contentHash,
    });

    return {
      status: 'ok',
      changed,
      text,
      etag,
      lastModified,
      contentHash,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextAndRecordValidator(
  url: string,
  timeoutMs: number = 8000
): Promise<string> {
  const text = await fetchTextWithTimeout(url, { timeoutMs });
  const existing = getSourceValidator(url);
  saveSourceValidator(url, {
    etag: existing?.etag ?? null,
    lastModified: existing?.lastModified ?? null,
    contentHash: computeContentHash(text),
  });
  return text;
}

interface CanadaFeedUrls {
  newsUrl: string;
  votesUrl: string;
  opBillsUrl: string;
}

function getCanadaFeedUrls(): CanadaFeedUrls {
  return {
    newsUrl: CANADA_ENDPOINTS.canadaNewsApi(getRecentDateIso(30)),
    votesUrl: CANADA_ENDPOINTS.openParliamentVotes('45-1'),
    opBillsUrl: CANADA_ENDPOINTS.openParliamentBills('45-1'),
  };
}

export async function fetchCanadaGovernmentData(): Promise<CountryGovernmentData> {
  const nowIso = new Date().toISOString();
  const urls = getCanadaFeedUrls();

  const settled = await Promise.allSettled([
    fetchTextAndRecordValidator(CANADA_ENDPOINTS.ministryXml),
    fetchTextAndRecordValidator(CANADA_ENDPOINTS.mpsXml),
    fetchTextAndRecordValidator(CANADA_ENDPOINTS.legisinfoBillsJson),
    fetchTextAndRecordValidator(CANADA_ENDPOINTS.legisinfoBillsRss),
    fetchTextAndRecordValidator(urls.newsUrl),
    fetchTextAndRecordValidator(urls.votesUrl),
    fetchTextAndRecordValidator(urls.opBillsUrl),
    fetchTextAndRecordValidator(CANADA_ENDPOINTS.houseOfficersXml),
    fetchTextAndRecordValidator(CANADA_ENDPOINTS.parliamentarySecretariesXml),
  ]);

  return buildCanadaGovernmentData(nowIso, settled, urls);
}

async function buildCanadaGovernmentData(
  nowIso: string,
  settled: [
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
    PromiseSettledResult<string>,
  ],
  { newsUrl, votesUrl }: CanadaFeedUrls
): Promise<CountryGovernmentData> {
  const [
    ministryRes,
    mpsRes,
    billsRes,
    eventsRssRes,
    newsRes,
    votesRes,
    opBillsRes,
    houseOfficersRes,
    parlSecsRes,
  ] = settled;

  const dataSources: DataSourceMeta[] = [
    {
      id: 'ca-baseline',
      name: 'Constitutional & Judicial Baseline (Crown, GG, Senate, Supreme Court)',
      url: 'https://www.scc-csc.ca/about-apropos/judges-juges/',
      kind: 'baseline',
      status: 'live',
      fetchedAt: nowIso,
    },
  ];

  // Merge baseline nodes with live Cabinet & MPs
  const nodeMap = new Map<string, GovNode>();
  for (const baseNode of CANADA_BASELINE_NODES) {
    nodeMap.set(baseNode.id, baseNode);
  }

  if (ministryRes.status === 'fulfilled') {
    const cabinetNodes = parseMinistryXml(ministryRes.value);
    for (const node of cabinetNodes) {
      nodeMap.set(node.id, node);
    }
    dataSources.push({
      id: 'ca-ministry-xml',
      name: 'House of Commons Ministry (PM & Cabinet)',
      url: CANADA_ENDPOINTS.ministryXml,
      kind: 'xml',
      status: cabinetNodes.length > 0 ? 'live' : 'fallback',
      fetchedAt: nowIso,
    });
  } else {
    dataSources.push({
      id: 'ca-ministry-xml',
      name: 'House of Commons Ministry (PM & Cabinet)',
      url: CANADA_ENDPOINTS.ministryXml,
      kind: 'xml',
      status: 'fallback',
      fetchedAt: nowIso,
      error: ministryRes.reason instanceof Error ? ministryRes.reason.message : 'Fetch failed',
    });
  }

  if (mpsRes.status === 'fulfilled') {
    const mpNodes = parseMpsXml(mpsRes.value);
    for (const node of mpNodes) {
      nodeMap.set(node.id, node);
    }
    dataSources.push({
      id: 'ca-mps-xml',
      name: 'House of Commons Members (MPs)',
      url: CANADA_ENDPOINTS.mpsXml,
      kind: 'xml',
      status: mpNodes.length > 0 ? 'live' : 'fallback',
      fetchedAt: nowIso,
    });
  } else {
    dataSources.push({
      id: 'ca-mps-xml',
      name: 'House of Commons Members (MPs)',
      url: CANADA_ENDPOINTS.mpsXml,
      kind: 'xml',
      status: 'fallback',
      fetchedAt: nowIso,
      error: mpsRes.reason instanceof Error ? mpsRes.reason.message : 'Fetch failed',
    });
  }

  let bills: BillItem[] = CANADA_BASELINE_BILLS.map((b) => ({ ...b }));
  if (billsRes.status === 'fulfilled') {
    const parsedBills = parseLegisinfoBillsJson(billsRes.value);
    if (parsedBills.length > 0) {
      bills = parsedBills;
    }
    dataSources.push({
      id: 'ca-legisinfo-bills',
      name: 'Parliament of Canada LEGISinfo Bills',
      url: CANADA_ENDPOINTS.legisinfoBillsJson,
      kind: 'api',
      status: parsedBills.length > 0 ? 'live' : 'fallback',
      fetchedAt: nowIso,
    });
  } else {
    dataSources.push({
      id: 'ca-legisinfo-bills',
      name: 'Parliament of Canada LEGISinfo Bills',
      url: CANADA_ENDPOINTS.legisinfoBillsJson,
      kind: 'api',
      status: 'fallback',
      fetchedAt: nowIso,
      error: billsRes.reason instanceof Error ? billsRes.reason.message : 'Fetch failed',
    });
  }

  let events = CANADA_BASELINE_EVENTS;
  if (eventsRssRes.status === 'fulfilled') {
    const rssEvents = mapRssToGovEvents(parseRssItems(eventsRssRes.value, 15));
    if (rssEvents.length > 0) {
      events = [...rssEvents, ...CANADA_BASELINE_EVENTS];
    }
    dataSources.push({
      id: 'ca-legisinfo-rss',
      name: 'Parliament of Canada LEGISinfo Activity RSS',
      url: CANADA_ENDPOINTS.legisinfoBillsRss,
      kind: 'rss',
      status: rssEvents.length > 0 ? 'live' : 'fallback',
      fetchedAt: nowIso,
    });
  } else {
    dataSources.push({
      id: 'ca-legisinfo-rss',
      name: 'Parliament of Canada LEGISinfo Activity RSS',
      url: CANADA_ENDPOINTS.legisinfoBillsRss,
      kind: 'rss',
      status: 'fallback',
      fetchedAt: nowIso,
      error: eventsRssRes.reason instanceof Error ? eventsRssRes.reason.message : 'Fetch failed',
    });
  }

  let news = CANADA_BASELINE_NEWS;
  if (newsRes.status === 'fulfilled') {
    const parsedNews = parseCanadaNewsJson(newsRes.value);
    if (parsedNews.length > 0) {
      news = parsedNews;
    }
    dataSources.push({
      id: 'ca-news-api',
      name: 'Government of Canada Official News API v2',
      url: newsUrl,
      kind: 'api',
      status: parsedNews.length > 0 ? 'live' : 'fallback',
      fetchedAt: nowIso,
    });
  } else {
    dataSources.push({
      id: 'ca-news-api',
      name: 'Government of Canada Official News API v2',
      url: newsUrl,
      kind: 'api',
      status: 'fallback',
      fetchedAt: nowIso,
      error: newsRes.reason instanceof Error ? newsRes.reason.message : 'Fetch failed',
    });
  }

  let votesByBill = new Map<string, BillLatestVote>();
  if (votesRes.status === 'fulfilled') {
    try {
      votesByBill = parseOpenParliamentVotesJson(votesRes.value);
      dataSources.push({
        id: 'ca-openparliament-votes',
        name: 'OpenParliament Recorded Votes (45-1)',
        url: votesUrl,
        kind: 'api',
        status: votesByBill.size > 0 ? 'live' : 'fallback',
        fetchedAt: nowIso,
      });
    } catch (err) {
      dataSources.push({
        id: 'ca-openparliament-votes',
        name: 'OpenParliament Recorded Votes (45-1)',
        url: votesUrl,
        kind: 'api',
        status: 'fallback',
        fetchedAt: nowIso,
        error: err instanceof Error ? err.message : 'Parse failed',
      });
    }
  } else {
    dataSources.push({
      id: 'ca-openparliament-votes',
      name: 'OpenParliament Recorded Votes (45-1)',
      url: votesUrl,
      kind: 'api',
      status: 'fallback',
      fetchedAt: nowIso,
      error: votesRes.reason instanceof Error ? votesRes.reason.message : 'Fetch failed',
    });
  }

  if (opBillsRes.status === 'fulfilled') {
    try {
      const introducedByBill = parseOpenParliamentBillsListJson(opBillsRes.value);
      if (introducedByBill.size > 0) {
        bills = bills.map((bill) => {
          const key = `${bill.parliamentSession}:${bill.number.toUpperCase()}`;
          const introduced = introducedByBill.get(key);
          if (!introduced) return bill;
          const updated = { ...bill, introducedDate: introduced };
          const personId = sponsorPersonIdByBill.get(bill);
          if (personId) sponsorPersonIdByBill.set(updated, personId);
          return updated;
        });
      }
    } catch {
      // Ignore malformed OpenParliament bills list response; LEGISinfo dates remain.
    }
  }

  const priorityBills = selectPriorityBillsForSponsorLookup(bills, votesByBill);
  if (priorityBills.length > 0) {
    await mapWithConcurrency(priorityBills, 8, async (bill) => {
      try {
        const detailKey = `${bill.parliamentSession}:${bill.number.toUpperCase()}`;
        const cachedDetail = await billDetailCache.getOrFetch(detailKey, async () => {
          const detailUrl = CANADA_ENDPOINTS.openParliamentBillDetail(
            bill.parliamentSession,
            bill.number
          );
          const detailText = await fetchTextWithTimeout(detailUrl, { timeoutMs: 4000 });
          const detail = JSON.parse(detailText) as RawOpenParliamentBillDetail;
          const introducedDate = detail.introduced
            ? toIsoDate(String(detail.introduced), '') || undefined
            : undefined;
          const sponsorSlug = extractSlugFromPoliticianUrl(detail.sponsor_politician_url);
          return { introducedDate, sponsorSlug };
        });

        if (cachedDetail.introducedDate) {
          bill.introducedDate = cachedDetail.introducedDate;
        }
        if (cachedDetail.sponsorSlug) {
          sponsorSlugByBill.set(bill, cachedDetail.sponsorSlug);
        }
      } catch {
        // Best-effort sponsor backfill per bill; ignore 404/timeouts.
      }
    });
  }

  let houseOfficersByPersonId = new Map<string, string[]>();
  if (houseOfficersRes.status === 'fulfilled') {
    houseOfficersByPersonId = parseHouseOfficersXml(houseOfficersRes.value);
    dataSources.push({
      id: 'ca-house-officers-xml',
      name: 'House of Commons Officers (Leaders, Whips, Speaker)',
      url: CANADA_ENDPOINTS.houseOfficersXml,
      kind: 'xml',
      status: houseOfficersByPersonId.size > 0 ? 'live' : 'fallback',
      fetchedAt: nowIso,
    });
  } else {
    dataSources.push({
      id: 'ca-house-officers-xml',
      name: 'House of Commons Officers (Leaders, Whips, Speaker)',
      url: CANADA_ENDPOINTS.houseOfficersXml,
      kind: 'xml',
      status: 'fallback',
      fetchedAt: nowIso,
      error:
        houseOfficersRes.reason instanceof Error ? houseOfficersRes.reason.message : 'Fetch failed',
    });
  }

  let parlSecsByPersonId = new Map<string, string[]>();
  if (parlSecsRes.status === 'fulfilled') {
    parlSecsByPersonId = parseParliamentarySecretariesXml(parlSecsRes.value);
    dataSources.push({
      id: 'ca-parl-secs-xml',
      name: 'House of Commons Parliamentary Secretaries',
      url: CANADA_ENDPOINTS.parliamentarySecretariesXml,
      kind: 'xml',
      status: parlSecsByPersonId.size > 0 ? 'live' : 'fallback',
      fetchedAt: nowIso,
    });
  } else {
    dataSources.push({
      id: 'ca-parl-secs-xml',
      name: 'House of Commons Parliamentary Secretaries',
      url: CANADA_ENDPOINTS.parliamentarySecretariesXml,
      kind: 'xml',
      status: 'fallback',
      fetchedAt: nowIso,
      error: parlSecsRes.reason instanceof Error ? parlSecsRes.reason.message : 'Fetch failed',
    });
  }

  const enriched = enrichNodesAndBills(
    Array.from(nodeMap.values()),
    bills,
    votesByBill,
    houseOfficersByPersonId,
    parlSecsByPersonId
  );
  const scoredBills = scoreBillsByActivity(enriched.bills, news);
  const changes = mergeChanges(
    listChangeEvents('CA', 50),
    deriveHistoricalBillEvents('CA', scoredBills, 30)
  );

  return {
    countryCode: 'CA',
    countryName: 'Canada',
    lastSyncedAt: nowIso,
    dataSources,
    nodes: enriched.nodes,
    bills: scoredBills,
    events,
    news,
    changes,
  };
}

export function mergeChanges(
  persisted: GovChangeEvent[],
  derived: GovChangeEvent[],
  limit: number = 60
): GovChangeEvent[] {
  const seen = new Set<string>();
  const combined: GovChangeEvent[] = [];
  for (const item of [...persisted, ...derived]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    combined.push(item);
  }
  combined.sort((a, b) =>
    (b.effectiveDate ?? b.detectedAt).localeCompare(a.effectiveDate ?? a.detectedAt)
  );
  return combined.slice(0, limit);
}

export interface RefreshCheckResult {
  updated: boolean;
  data: CountryGovernmentData;
}

export async function checkAndRefreshIfChanged(
  code: string = 'CA'
): Promise<RefreshCheckResult> {
  const normalized = code.trim().toUpperCase();
  if (normalized !== 'CA') {
    throw new Error(`Conditional refresh is not implemented for country: ${normalized}`);
  }

  const existingSnapshot = getCountrySnapshot(normalized);
  if (!existingSnapshot) {
    const data = await fetchCanadaGovernmentData();
    saveCountrySnapshot(normalized, data, data.lastSyncedAt);
    return { updated: true, data };
  }

  const nowIso = new Date().toISOString();
  const urls = getCanadaFeedUrls();
  const feedUrlList = [
    CANADA_ENDPOINTS.ministryXml,
    CANADA_ENDPOINTS.mpsXml,
    CANADA_ENDPOINTS.legisinfoBillsJson,
    CANADA_ENDPOINTS.legisinfoBillsRss,
    urls.newsUrl,
    urls.votesUrl,
    urls.opBillsUrl,
    CANADA_ENDPOINTS.houseOfficersXml,
    CANADA_ENDPOINTS.parliamentarySecretariesXml,
  ] as const;

  const conditionalResults = await Promise.allSettled(
    feedUrlList.map((url) => fetchWithValidators(url))
  );

  const anyChanged = conditionalResults.some(
    (result) => result.status === 'fulfilled' && result.value.changed
  );

  if (!anyChanged) {
    touchCountryCheckedAt(normalized, nowIso);
    return { updated: false, data: existingSnapshot.data };
  }

  const settledTexts = await Promise.allSettled(
    feedUrlList.map(async (url, idx): Promise<string> => {
      const cond = conditionalResults[idx];
      if (cond.status === 'rejected') {
        throw cond.reason;
      }
      if (cond.value.status === 'ok' && cond.value.text !== undefined) {
        return cond.value.text;
      }
      return fetchTextWithTimeout(url);
    })
  );

  const data = await buildCanadaGovernmentData(
    nowIso,
    settledTexts as [
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
      PromiseSettledResult<string>,
    ],
    urls
  );
  const diffEvents = computeSnapshotDiff(existingSnapshot.data, data, nowIso);
  if (diffEvents.length > 0) {
    saveChangeEvents(diffEvents);
    data.changes = mergeChanges(
      listChangeEvents(normalized, 50),
      deriveHistoricalBillEvents('CA', data.bills, 30)
    );
  }
  saveCountrySnapshot(normalized, data, data.lastSyncedAt);
  return { updated: true, data };
}

interface RawOpenParliamentVoteDetail {
  party_votes?: Array<{
    vote?: string;
    disagreement?: number;
    party?: {
      name?: { en?: string };
      short_name?: { en?: string };
    };
  }>;
}

interface RawOpenParliamentBallotsResponse {
  objects?: Array<{
    politician_url?: string;
    ballot?: string;
  }>;
}

function politicianSlugToName(politicianUrl: string): string {
  const slug = politicianUrl.replace(/^\/politicians\/|\/$/g, '').trim();
  if (!slug) return 'Unknown MP';
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

interface CachedBillDetail {
  introducedDate?: string;
  sponsorSlug?: string;
}

const BILL_DETAIL_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const billDetailCache = new TtlCache<CachedBillDetail>(BILL_DETAIL_TTL_MS);

export function clearBillDetailCache(): void {
  billDetailCache.clear();
}

const supportersCache = new TtlCache<BillSupportersDetail>(10 * 60 * 1000);

export function clearSupportersCache(): void {
  supportersCache.clear();
}

export async function fetchBillSupportersDetail(
  session: string,
  billNumber: string,
  countryData?: CountryGovernmentData
): Promise<BillSupportersDetail> {
  const normalizedSession = session.trim();
  const normalizedBill = billNumber.trim().toUpperCase();
  const cacheKey = `${normalizedSession}:${normalizedBill}`;

  return supportersCache.getOrFetch(
    cacheKey,
    async () => {
      const bill = countryData?.bills.find(
        (b) =>
          b.parliamentSession.toLowerCase() === normalizedSession.toLowerCase() &&
          b.number.toUpperCase() === normalizedBill
      );

      const latestVote = bill?.supporters?.latestVote;
      if (!latestVote) {
        return {
          billNumber: bill?.number ?? normalizedBill,
          parliamentSession: bill?.parliamentSession ?? normalizedSession,
          backingSummary: bill?.supporters?.backingSummary ?? 'No recorded vote yet',
          isGovernmentBill: bill?.isGovernmentBill,
          sponsorName: bill?.sponsorName,
          sponsorRole: bill?.sponsorRole,
          sponsorParty: bill?.sponsorParty ?? bill?.supporters?.sponsorParty,
          partyVotes: [],
          sampleYeaMps: [],
          sourceStatus: 'no-vote',
        };
      }

      const nodeByName = new Map<string, GovNode>();
      for (const node of countryData?.nodes ?? []) {
        const key = normalizeName(node.name);
        if (key && !nodeByName.has(key)) {
          nodeByName.set(key, node);
        }
      }

      const [detailRes, ballotsRes] = await Promise.allSettled([
        fetchTextWithTimeout(
          CANADA_ENDPOINTS.openParliamentVoteDetail(normalizedSession, latestVote.voteNumber)
        ),
        fetchTextWithTimeout(
          CANADA_ENDPOINTS.openParliamentVoteBallots(normalizedSession, latestVote.voteNumber, 25)
        ),
      ]);

      let partyVotes: BillPartyVote[] = [];
      let sampleYeaMps: BillSupporterMp[] = [];
      let gotLive = false;

      if (detailRes.status === 'fulfilled') {
        try {
          const detail = JSON.parse(detailRes.value) as RawOpenParliamentVoteDetail;
          if (Array.isArray(detail.party_votes)) {
            partyVotes = detail.party_votes.map((pv) => ({
              partyName: pv.party?.name?.en ?? pv.party?.short_name?.en ?? 'Unknown',
              partyShortName: pv.party?.short_name?.en ?? pv.party?.name?.en ?? 'Unknown',
              vote: pv.vote ?? 'Unknown',
              disagreement: Number(pv.disagreement ?? 0),
            }));
            gotLive = true;
          }
        } catch {
          // ignore malformed JSON and fall back gracefully
        }
      }

      if (ballotsRes.status === 'fulfilled') {
        try {
          const ballots = JSON.parse(ballotsRes.value) as RawOpenParliamentBallotsResponse;
          if (Array.isArray(ballots.objects)) {
            sampleYeaMps = ballots.objects
              .filter((b) => Boolean(b.politician_url))
              .map((b) => {
                const politicianUrl = b.politician_url!;
                const displayName = politicianSlugToName(politicianUrl);
                const matchedNode = nodeByName.get(normalizeName(displayName));
                return {
                  name: matchedNode?.name ?? displayName,
                  politicianUrl: `https://openparliament.ca${politicianUrl}`,
                  party: matchedNode?.party,
                  ridingOrRegion: matchedNode?.ridingOrRegion,
                  nodeId: matchedNode?.id,
                  officialUrl: matchedNode?.officialUrl,
                };
              });
            gotLive = true;
          }
        } catch {
          // ignore malformed JSON and fall back gracefully
        }
      }

      return {
        billNumber: bill?.number ?? normalizedBill,
        parliamentSession: bill?.parliamentSession ?? normalizedSession,
        backingSummary: bill?.supporters?.backingSummary ?? buildBackingSummary(bill!, latestVote),
        isGovernmentBill: bill?.isGovernmentBill,
        sponsorName: bill?.sponsorName,
        sponsorRole: bill?.sponsorRole,
        sponsorParty: bill?.sponsorParty ?? bill?.supporters?.sponsorParty,
        latestVote,
        partyVotes,
        sampleYeaMps,
        sourceStatus: gotLive ? 'live' : 'fallback',
      };
    },
    (result) => result.sourceStatus !== 'fallback'
  );
}

const inflightMemberHistory = new Map<string, Promise<MemberCareerHistory>>();

/**
 * Parses `/members/en/{personId}/roles/xml` into chronological career roles,
 * historical caucus switches, and Cabinet/parliamentary position intervals.
 */
export function parseMemberRolesXml(
  xml: string,
  personId: string,
  name: string,
  nodeId?: string,
  fetchedAt: string = new Date().toISOString()
): MemberCareerHistory {
  const roles: MemberHistoryRole[] = [];

  const extractBlocks = (tagName: string, onBlock: (block: string) => void) => {
    const regex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(xml)) !== null) {
      onBlock(match[1]);
    }
  };

  extractBlocks('MemberOfParliamentRole', (block) => {
    const constituency = getXmlField(block, 'ConstituencyName');
    const caucus = getXmlField(block, 'CaucusShortName');
    const startDate = toIsoDate(getXmlField(block, 'FromDateTime'), '');
    const rawEnd = getXmlField(block, 'ToDateTime');
    const endDate = rawEnd ? toIsoDate(rawEnd, '') || undefined : undefined;
    if (!startDate) return;
    roles.push({
      category: 'mp',
      title: constituency ? `MP — ${constituency}` : 'Member of Parliament',
      organization: caucus || undefined,
      startDate,
      ...(endDate ? { endDate } : {}),
    });
  });

  const caucusEntries: Array<{ party: string; startDate: string }> = [];
  extractBlocks('CaucusMemberRole', (block) => {
    const caucus = getXmlField(block, 'CaucusShortName');
    const startDate = toIsoDate(getXmlField(block, 'FromDateTime'), '');
    const rawEnd = getXmlField(block, 'ToDateTime');
    const endDate = rawEnd ? toIsoDate(rawEnd, '') || undefined : undefined;
    if (!caucus || !startDate) return;
    caucusEntries.push({ party: caucus, startDate });
    roles.push({
      category: 'caucus',
      title: `${caucus} Caucus`,
      organization: caucus,
      startDate,
      ...(endDate ? { endDate } : {}),
    });
  });

  const cabinetShuffles: Array<{ title: string; startDate: string; endDate?: string }> = [];
  extractBlocks('ParliamentaryPositionRole', (block) => {
    const title = getXmlField(block, 'Title');
    const startDate = toIsoDate(getXmlField(block, 'FromDateTime'), '');
    const rawEnd = getXmlField(block, 'ToDateTime');
    const endDate = rawEnd ? toIsoDate(rawEnd, '') || undefined : undefined;
    if (!title || !startDate) return;
    roles.push({
      category: 'position',
      title,
      startDate,
      ...(endDate ? { endDate } : {}),
    });
    if (/minister|prime minister|secretary of state/i.test(title)) {
      cabinetShuffles.push({ title, startDate, ...(endDate ? { endDate } : {}) });
    }
  });

  extractBlocks('CommitteeMemberRole', (block) => {
    const committee = getXmlField(block, 'CommitteeName');
    const roleName = getXmlField(block, 'AffiliationRoleName') || 'Member';
    const startDate = toIsoDate(getXmlField(block, 'FromDateTime'), '');
    const rawEnd = getXmlField(block, 'ToDateTime');
    const endDate = rawEnd ? toIsoDate(rawEnd, '') || undefined : undefined;
    if (!committee || !startDate) return;
    roles.push({
      category: 'committee',
      title: `${roleName} — ${committee}`,
      organization: committee,
      startDate,
      ...(endDate ? { endDate } : {}),
    });
  });

  caucusEntries.sort((a, b) => a.startDate.localeCompare(b.startDate));
  const caucusChanges: Array<{ fromParty: string; toParty: string; date: string }> = [];
  for (let i = 1; i < caucusEntries.length; i++) {
    const prev = caucusEntries[i - 1];
    const curr = caucusEntries[i];
    if (prev.party !== curr.party) {
      caucusChanges.push({
        fromParty: prev.party,
        toParty: curr.party,
        date: curr.startDate,
      });
    }
  }

  roles.sort((a, b) => b.startDate.localeCompare(a.startDate));
  cabinetShuffles.sort((a, b) => b.startDate.localeCompare(a.startDate));

  return {
    personId,
    ...(nodeId ? { nodeId } : {}),
    name,
    roles,
    caucusChanges,
    cabinetShuffles,
    sourceStatus: 'live',
    fetchedAt,
  };
}

export async function fetchMemberCareerHistory(
  personId: string,
  name: string,
  nodeId?: string
): Promise<MemberCareerHistory> {
  const cleanId = personId.trim();
  const cached = getMemberHistoryCache(cleanId);
  if (cached) {
    return { ...cached, sourceStatus: 'cached' };
  }

  const existing = inflightMemberHistory.get(cleanId);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<MemberCareerHistory> => {
    const nowIso = new Date().toISOString();
    try {
      const xml = await fetchTextWithTimeout(CANADA_ENDPOINTS.memberRolesXml(cleanId), {
        timeoutMs: 8000,
      });
      const parsed = parseMemberRolesXml(xml, cleanId, name, nodeId, nowIso);
      if (parsed.roles.length > 0) {
        saveMemberHistoryCache(cleanId, parsed);
      }
      return parsed;
    } catch {
      return {
        personId: cleanId,
        ...(nodeId ? { nodeId } : {}),
        name,
        roles: [],
        caucusChanges: [],
        cabinetShuffles: [],
        sourceStatus: 'unavailable',
        fetchedAt: nowIso,
      };
    }
  })().finally(() => {
    if (inflightMemberHistory.get(cleanId) === promise) {
      inflightMemberHistory.delete(cleanId);
    }
  });

  inflightMemberHistory.set(cleanId, promise);
  return promise;
}
