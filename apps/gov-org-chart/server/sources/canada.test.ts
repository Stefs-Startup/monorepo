import { afterEach, describe, expect, it, vi } from 'vitest';
import { TtlCache } from '../cache.js';
import { parseRssItems } from '../http.js';
import type { BillItem, CountryGovernmentData, GovNode, NewsItem } from '../../src/shared/types.js';
import { CANADA_BASELINE_NODES } from './canada-baseline.js';
import {
  clearSupportersCache,
  enrichNodesAndBills,
  fetchBillSupportersDetail,
  fetchCanadaGovernmentData,
  mapRssToGovEvents,
  parseCanadaNewsJson,
  parseHouseOfficersXml,
  parseLegisinfoBillsJson,
  parseMemberRolesXml,
  parseMinistryXml,
  parseMpsXml,
  parseOpenParliamentVotesJson,
  parseParliamentarySecretariesXml,
  scoreBillsByActivity,
} from './canada.js';

describe('TtlCache', () => {
  it('returns cached value before expiry and undefined after expiry', () => {
    const cache = new TtlCache<string>(1000);
    cache.set('k', 'v', 1000, 100);
    expect(cache.get('k', 500)).toBe('v');
    expect(cache.get('k', 1100)).toBeUndefined();
  });
});

describe('parseMinistryXml', () => {
  it('parses PM and Cabinet Ministers while skipping former ministers', () => {
    const xml = `
      <ArrayOfMinister>
        <Minister>
          <PersonId>12345</PersonId>
          <OrderOfPrecedence>1</OrderOfPrecedence>
          <PersonShortHonorific>Right Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Mark</PersonOfficialFirstName>
          <PersonOfficialLastName>Carney</PersonOfficialLastName>
          <Title>Prime Minister</Title>
          <ProvinceTerritoryName>Ontario</ProvinceTerritoryName>
          <FromDateTime>2025-03-14T11:31:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </Minister>
        <Minister>
          <PersonId>67890</PersonId>
          <OrderOfPrecedence>2</OrderOfPrecedence>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>François-Philippe</PersonOfficialFirstName>
          <PersonOfficialLastName>Champagne</PersonOfficialLastName>
          <Title>Minister of Finance</Title>
          <ProvinceTerritoryName>Quebec</ProvinceTerritoryName>
          <FromDateTime>2025-03-14T11:31:00</FromDateTime>
          <ToDateTime />
        </Minister>
        <Minister>
          <PersonId>99999</PersonId>
          <PersonOfficialFirstName>Former</PersonOfficialFirstName>
          <PersonOfficialLastName>Minister</PersonOfficialLastName>
          <Title>Former Role</Title>
          <FromDateTime>2021-10-26T00:00:00</FromDateTime>
          <ToDateTime>2025-03-14T00:00:00</ToDateTime>
        </Minister>
      </ArrayOfMinister>
    `;

    const nodes = parseMinistryXml(xml);
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toMatchObject({
      id: 'ca-pm-mark-carney',
      name: 'Right Hon. Mark Carney',
      title: 'Prime Minister',
      roleType: 'executive',
      parentId: 'ca-governor-general',
      ridingOrRegion: 'Ontario',
      tenure: { startDate: '2025-03-14', maxTermYears: 5 },
    });
    expect(nodes[1]).toMatchObject({
      id: 'ca-cabinet-67890',
      name: 'Hon. François-Philippe Champagne',
      title: 'Minister of Finance',
      roleType: 'cabinet',
      parentId: 'ca-pm-mark-carney',
      ridingOrRegion: 'Quebec',
    });
  });
});

describe('parseMpsXml', () => {
  it('parses active MPs and attaches them to ca-house-of-commons', () => {
    const xml = `
      <ArrayOfMemberOfParliament>
        <MemberOfParliament>
          <PersonId>111</PersonId>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Jane</PersonOfficialFirstName>
          <PersonOfficialLastName>Doe</PersonOfficialLastName>
          <ConstituencyName>Ottawa Centre</ConstituencyName>
          <ConstituencyProvinceTerritoryName>Ontario</ConstituencyProvinceTerritoryName>
          <CaucusShortName>Liberal</CaucusShortName>
          <FromDateTime>2025-04-28T00:00:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </MemberOfParliament>
      </ArrayOfMemberOfParliament>
    `;
    const mps = parseMpsXml(xml);
    expect(mps).toHaveLength(1);
    expect(mps[0]).toMatchObject({
      id: 'ca-mp-111',
      name: 'Hon. Jane Doe',
      roleType: 'legislature_lower',
      parentId: 'ca-house-of-commons',
      party: 'Liberal',
      ridingOrRegion: 'Ottawa Centre, Ontario',
    });
  });
});

describe('parseLegisinfoBillsJson', () => {
  it('parses LEGISinfo bill JSON items into BillItem[]', () => {
    const json = JSON.stringify([
      {
        Id: 13500,
        NumberCode: 'C-2',
        ShortTitleEn: 'Strong Borders Act',
        LongTitleEn: 'An Act respecting certain measures relating to the security of the border',
        StatusNameEn: 'At Second Reading',
        OngoingStageNameEn: 'Second Reading in the House of Commons',
        LatestCompletedBillStageDateTime: '2025-06-03T14:00:00',
        ParliamentNumber: 45,
        SessionNumber: 1,
        SponsorPersonName: 'Hon. Gary Anandasangaree',
        SponsorAffiliationTitleEn: 'Minister of Public Safety',
        IsGovernmentBill: true,
      },
    ]);

    const bills = parseLegisinfoBillsJson(json);
    expect(bills).toHaveLength(1);
    expect(bills[0]).toEqual({
      id: 'ca-bill-45-1-c-2',
      number: 'C-2',
      title: 'Strong Borders Act',
      longTitle: 'An Act respecting certain measures relating to the security of the border',
      status: 'At Second Reading',
      stage: 'Second Reading in the House of Commons',
      parliamentSession: '45-1',
      administration: '45th Parliament (Carney Ministry)',
      sponsorName: 'Hon. Gary Anandasangaree',
      sponsorRole: 'Minister of Public Safety',
      isGovernmentBill: true,
      introducedDate: '2025-06-03',
      lastUpdated: '2025-06-03',
      officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-2',
      summary: 'An Act respecting certain measures relating to the security of the border',
      topics: ['justice-safety'],
    });
  });

  it('extracts billType, originatingChamber, sponsorConstituency, enacted fields, and milestones', () => {
    const json = JSON.stringify([
      {
        Id: 13600,
        NumberCode: 'C-5',
        ShortTitleEn: 'One Canadian Economy Act',
        LongTitleEn: 'An Act to remove federal barriers to internal trade',
        BillDocumentTypeNameEn: 'Government Bill',
        OriginatingChamberNameEn: 'House of Commons',
        StatusNameEn: 'Royal Assent',
        LatestCompletedMajorStageNameEn: 'Royal Assent',
        LatestCompletedBillStageDateTime: '2025-06-26T16:00:00',
        ParliamentNumber: 45,
        SessionNumber: 1,
        SponsorPersonId: 67890,
        SponsorPersonName: 'Hon. Dominic LeBlanc',
        SponsorAffiliationTitleEn: 'Minister of Intergovernmental Affairs',
        SponsorConstituencyNameEn: 'Beauséjour',
        IsGovernmentBill: true,
        PassedHouseFirstReadingDateTime: '2025-06-06T10:00:00',
        PassedHouseSecondReadingDateTime: '2025-06-12T15:00:00',
        PassedHouseThirdReadingDateTime: '2025-06-20T14:00:00',
        PassedSenateFirstReadingDateTime: '2025-06-23T11:00:00',
        PassedSenateSecondReadingDateTime: '2025-06-24T15:00:00',
        PassedSenateThirdReadingDateTime: '2025-06-26T12:00:00',
        ReceivedRoyalAssentDateTime: '2025-06-26T16:00:00',
        DidReinstateFromPreviousSession: true,
        ReinstatedFromBillNumberCode: 'C-19',
      },
    ]);

    const bills = parseLegisinfoBillsJson(json);
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({
      billType: 'Government Bill',
      originatingChamber: 'House of Commons',
      sponsorConstituency: 'Beauséjour',
      administration: '45th Parliament (Carney Ministry)',
      reinstatedFrom: 'C-19',
      introducedDate: '2025-06-06',
      enactedDate: '2025-06-26',
      enactedBy: 'Governor General / Crown (Royal Assent)',
      enactedByNodeId: 'ca-governor-general',
    });
    expect(bills[0].milestones).toEqual([
      { label: 'House 1st Reading', date: '2025-06-06' },
      { label: 'House 2nd Reading', date: '2025-06-12' },
      { label: 'House 3rd Reading', date: '2025-06-20' },
      { label: 'Senate 1st Reading', date: '2025-06-23' },
      { label: 'Senate 2nd Reading', date: '2025-06-24' },
      { label: 'Senate 3rd Reading', date: '2025-06-26' },
      { label: 'Royal Assent', date: '2025-06-26' },
    ]);
  });

  it('infers isGovernmentBill from BillDocumentTypeNameEn when IsGovernmentBill is false', () => {
    const json = JSON.stringify([
      {
        NumberCode: 'C-2',
        ShortTitleEn: 'Strong Borders Act',
        BillDocumentTypeNameEn: 'House Government Bill',
        IsGovernmentBill: false,
      },
      {
        NumberCode: 'S-2',
        LongTitleEn: 'An Act to amend the Indian Act',
        BillDocumentTypeNameEn: 'Senate Government Bill',
        IsGovernmentBill: false,
      },
      {
        NumberCode: 'C-201',
        ShortTitleEn: 'Private Proposal',
        BillDocumentTypeNameEn: "Private Member's Bill",
        IsGovernmentBill: false,
      },
    ]);

    const bills = parseLegisinfoBillsJson(json);
    expect(bills.map((b) => [b.number, b.isGovernmentBill])).toEqual([
      ['C-2', true],
      ['S-2', true],
      ['C-201', false],
    ]);
  });
});

describe('parseOpenParliamentVotesJson', () => {
  it('maps recorded votes to session:billNumber and keeps the latest vote per bill', () => {
    const json = JSON.stringify({
      objects: [
        {
          bill_url: '/bills/45-1/C-269/',
          session: '45-1',
          number: 190,
          date: '2026-11-04',
          description: { en: '2nd reading of Bill C-269' },
          result: 'Failed',
          yea_total: 152,
          nay_total: 166,
          paired_total: 12,
          url: '/votes/45-1/190/',
        },
        {
          bill_url: '/bills/45-1/C-269/',
          session: '45-1',
          number: 120,
          date: '2026-09-15',
          description: { en: 'Earlier motion on C-269' },
          result: 'Passed',
          yea_total: 180,
          nay_total: 140,
          paired_total: 0,
          url: '/votes/45-1/120/',
        },
        {
          bill_url: null,
          session: '45-1',
          number: 189,
          date: '2026-11-04',
          description: { en: 'Committee report' },
          result: 'Passed',
          yea_total: 192,
          nay_total: 126,
          paired_total: 12,
          url: '/votes/45-1/189/',
        },
      ],
    });

    const votes = parseOpenParliamentVotesJson(json);
    expect(votes.size).toBe(1);
    expect(votes.get('45-1:C-269')).toEqual({
      voteNumber: 190,
      date: '2026-11-04',
      description: '2nd reading of Bill C-269',
      result: 'Failed',
      yeaTotal: 152,
      nayTotal: 166,
      pairedTotal: 12,
      officialVoteUrl: 'https://openparliament.ca/votes/45-1/190/',
    });
  });
});

describe('parseRssItems & mapRssToGovEvents', () => {
  it('parses RSS 2.0 items and maps them to GovEvent[]', () => {
    const rss = `
      <rss version="2.0">
        <channel>
          <item>
            <title><![CDATA[Bill C-2: Second Reading]]></title>
            <link>https://www.parl.ca/legisinfo/en/bill/45-1/c-2</link>
            <pubDate>Tue, 03 Jun 2025 14:00:00 GMT</pubDate>
            <description><![CDATA[<p>Debated in the House.</p>]]></description>
          </item>
        </channel>
      </rss>
    `;
    const items = parseRssItems(rss);
    expect(items).toHaveLength(1);
    const events = mapRssToGovEvents(items);
    expect(events[0]).toMatchObject({
      title: 'Bill C-2: Second Reading',
      date: '2025-06-03',
      category: 'legislation',
      description: 'Debated in the House.',
      officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-2',
    });
  });
});

describe('parseCanadaNewsJson', () => {
  it('parses Canada.ca News API v2 feed entries', () => {
    const json = JSON.stringify({
      feed: {
        entry: [
          {
            title: 'Canada announces new infrastructure investment',
            teaser: 'Federal funding for transit.',
            publishedDate: '2026-11-10',
            link: 'https://www.canada.ca/en/news/2026/11/example.html',
          },
        ],
      },
    });
    const news = parseCanadaNewsJson(json);
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({
      title: 'Canada announces new infrastructure investment',
      source: 'Canada.ca Official News',
      publishedAt: '2026-11-10',
      url: 'https://www.canada.ca/en/news/2026/11/example.html',
    });
  });
});

describe('fetchCanadaGovernmentData fallback and enrichment behavior', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearSupportersCache();
  });

  it('gracefully falls back to baseline data when external feeds are unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('Network offline'))
    );

    const data = await fetchCanadaGovernmentData();
    expect(data.countryCode).toBe('CA');
    expect(data.countryName).toBe('Canada');
    expect(data.nodes.length).toBeGreaterThan(5);
    expect(data.bills.length).toBeGreaterThan(0);
    expect(data.events.length).toBeGreaterThan(0);
    expect(data.news.length).toBeGreaterThan(0);
    expect(data.dataSources.some((s) => s.status === 'fallback')).toBe(true);
    expect(data.nodes.every((n) => Array.isArray(n.topics))).toBe(true);
    expect(data.bills.every((b) => Array.isArray(b.topics) && Boolean(b.supporters))).toBe(true);
  });

  it('enriches bills with sponsorParty, topics, and OpenParliament latestVote', async () => {
    const mpsXml = `
      <ArrayOfMemberOfParliament>
        <MemberOfParliament>
          <PersonId>111</PersonId>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Jane</PersonOfficialFirstName>
          <PersonOfficialLastName>Doe</PersonOfficialLastName>
          <ConstituencyName>Ottawa Centre</ConstituencyName>
          <ConstituencyProvinceTerritoryName>Ontario</ConstituencyProvinceTerritoryName>
          <CaucusShortName>Liberal</CaucusShortName>
          <FromDateTime>2025-04-28T00:00:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </MemberOfParliament>
      </ArrayOfMemberOfParliament>
    `;
    const billsJson = JSON.stringify([
      {
        NumberCode: 'C-10',
        ShortTitleEn: 'Clean Energy Act',
        LongTitleEn: 'An Act respecting clean energy and emissions',
        StatusNameEn: 'At Second Reading',
        OngoingStageNameEn: 'Second Reading',
        LatestCompletedBillStageDateTime: '2026-10-01T00:00:00',
        ParliamentNumber: 45,
        SessionNumber: 1,
        SponsorPersonName: 'Hon. Jane Doe',
        SponsorAffiliationTitleEn: 'Minister of Energy',
        IsGovernmentBill: true,
      },
    ]);
    const votesJson = JSON.stringify({
      objects: [
        {
          bill_url: '/bills/45-1/C-10/',
          session: '45-1',
          number: 42,
          date: '2026-10-15',
          description: { en: '2nd reading of Bill C-10' },
          result: 'Passed',
          yea_total: 195,
          nay_total: 130,
          paired_total: 4,
          url: '/votes/45-1/42/',
        },
      ],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/Members/en/search/xml')) {
          return new Response(mpsXml, { status: 200 });
        }
        if (url.includes('/legisinfo/en/bills/json')) {
          return new Response(billsJson, { status: 200 });
        }
        if (url.includes('api.openparliament.ca/votes/')) {
          return new Response(votesJson, { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const data = await fetchCanadaGovernmentData();
    const bill = data.bills.find((b) => b.number === 'C-10');
    expect(bill).toBeDefined();
    expect(bill?.sponsorParty).toBe('Liberal');
    expect(bill?.sponsorNodeId).toBe('ca-mp-111');
    expect(bill?.draftedBy).toBe('Cabinet / Government (Hon. Jane Doe, Liberal)');
    expect(bill?.topics).toContain('environment-energy');
    expect(bill?.supporters?.latestVote?.voteNumber).toBe(42);
    expect(bill?.supporters?.backingSummary).toContain('Passed (195 Yea, 130 Nay, 4 Paired)');
  });

  it('links sponsorNodeId preferring cabinet over MP, sets draftedBy, Governing Party fallback, and enacted fields', async () => {
    const ministryXml = `
      <ArrayOfMinister>
        <Minister>
          <PersonId>111</PersonId>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Jane</PersonOfficialFirstName>
          <PersonOfficialLastName>Doe</PersonOfficialLastName>
          <Title>Minister of Energy</Title>
          <ProvinceTerritoryName>Ontario</ProvinceTerritoryName>
          <FromDateTime>2025-03-14T11:31:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </Minister>
      </ArrayOfMinister>
    `;
    const mpsXml = `
      <ArrayOfMemberOfParliament>
        <MemberOfParliament>
          <PersonId>111</PersonId>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Jane</PersonOfficialFirstName>
          <PersonOfficialLastName>Doe</PersonOfficialLastName>
          <ConstituencyName>Ottawa Centre</ConstituencyName>
          <ConstituencyProvinceTerritoryName>Ontario</ConstituencyProvinceTerritoryName>
          <CaucusShortName>Liberal</CaucusShortName>
          <FromDateTime>2025-04-28T00:00:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </MemberOfParliament>
        <MemberOfParliament>
          <PersonId>222</PersonId>
          <PersonOfficialFirstName>John</PersonOfficialFirstName>
          <PersonOfficialLastName>Smith</PersonOfficialLastName>
          <ConstituencyName>Calgary Centre</ConstituencyName>
          <ConstituencyProvinceTerritoryName>Alberta</ConstituencyProvinceTerritoryName>
          <CaucusShortName>Conservative</CaucusShortName>
          <FromDateTime>2025-04-28T00:00:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </MemberOfParliament>
      </ArrayOfMemberOfParliament>
    `;
    const billsJson = JSON.stringify([
      {
        NumberCode: 'C-10',
        ShortTitleEn: 'Clean Energy Act',
        LongTitleEn: 'An Act respecting clean energy',
        BillDocumentTypeNameEn: 'Government Bill',
        OriginatingChamberNameEn: 'House of Commons',
        StatusNameEn: 'Royal Assent',
        LatestCompletedBillStageDateTime: '2026-10-20T00:00:00',
        ParliamentNumber: 45,
        SessionNumber: 1,
        SponsorPersonId: 111,
        SponsorPersonName: 'Hon. Jane Doe',
        SponsorAffiliationTitleEn: 'Minister of Energy',
        IsGovernmentBill: true,
        PassedHouseFirstReadingDateTime: '2026-09-01T00:00:00',
        ReceivedRoyalAssentDateTime: '2026-10-20T00:00:00',
      },
      {
        NumberCode: 'C-250',
        ShortTitleEn: 'Taxpayer Fairness Act',
        LongTitleEn: 'An Act respecting taxpayer fairness',
        BillDocumentTypeNameEn: "Private Member's Bill",
        OriginatingChamberNameEn: 'House of Commons',
        StatusNameEn: 'At Second Reading',
        LatestCompletedBillStageDateTime: '2026-10-05T00:00:00',
        ParliamentNumber: 45,
        SessionNumber: 1,
        SponsorPersonId: 222,
        SponsorPersonName: 'John Smith',
        SponsorConstituencyNameEn: 'Calgary Centre',
        IsGovernmentBill: false,
      },
      {
        NumberCode: 'C-99',
        ShortTitleEn: 'Unmatched Gov Bill',
        LongTitleEn: 'An Act with unknown minister',
        BillDocumentTypeNameEn: 'Government Bill',
        StatusNameEn: 'First Reading',
        LatestCompletedBillStageDateTime: '2026-10-01T00:00:00',
        ParliamentNumber: 45,
        SessionNumber: 1,
        SponsorPersonName: 'Hon. Unknown Minister',
        IsGovernmentBill: true,
      },
    ]);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/ministry/xml')) {
          return new Response(ministryXml, { status: 200 });
        }
        if (url.includes('/Members/en/search/xml')) {
          return new Response(mpsXml, { status: 200 });
        }
        if (url.includes('/legisinfo/en/bills/json')) {
          return new Response(billsJson, { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const data = await fetchCanadaGovernmentData();

    const govBill = data.bills.find((b) => b.number === 'C-10');
    expect(govBill).toMatchObject({
      sponsorNodeId: 'ca-cabinet-111',
      sponsorParty: 'Liberal',
      draftedBy: 'Cabinet / Government (Hon. Jane Doe, Liberal)',
      enactedDate: '2026-10-20',
      enactedBy: 'Governor General / Crown (Royal Assent)',
      enactedByNodeId: 'ca-governor-general',
    });
    expect(govBill?.milestones).toEqual([
      { label: 'House 1st Reading', date: '2026-09-01' },
      { label: 'Royal Assent', date: '2026-10-20' },
    ]);

    const pmb = data.bills.find((b) => b.number === 'C-250');
    expect(pmb).toMatchObject({
      sponsorNodeId: 'ca-mp-222',
      sponsorParty: 'Conservative',
      sponsorConstituency: 'Calgary Centre',
      draftedBy: 'Private Member (John Smith, Conservative)',
    });

    const fallbackGovBill = data.bills.find((b) => b.number === 'C-99');
    expect(fallbackGovBill).toMatchObject({
      sponsorParty: 'Governing Party / Cabinet',
      draftedBy: 'Cabinet / Government (Hon. Unknown Minister, Governing Party / Cabinet)',
    });

    const cabinetNode = data.nodes.find((n) => n.id === 'ca-cabinet-111');
    const mpNode = data.nodes.find((n) => n.id === 'ca-mp-111');
    const ggNode = data.nodes.find((n) => n.id === 'ca-governor-general');
    expect(cabinetNode?.billsSponsoredIds).toEqual(['ca-bill-45-1-c-10']);
    expect(mpNode?.billsSponsoredIds).toBeUndefined();
    expect(ggNode?.billsSponsoredIds).toBeUndefined();
  });

  it('backfills introducedDate and sponsor from OpenParliament when LEGISinfo omits SponsorPersonName', async () => {
    const ministryXml = `
      <ArrayOfMinister>
        <Minister>
          <PersonId>67890</PersonId>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>François-Philippe</PersonOfficialFirstName>
          <PersonOfficialLastName>Champagne</PersonOfficialLastName>
          <Title>Minister of Finance</Title>
          <ProvinceTerritoryName>Quebec</ProvinceTerritoryName>
          <FromDateTime>2025-03-14T11:31:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </Minister>
      </ArrayOfMinister>
    `;
    const mpsXml = `
      <ArrayOfMemberOfParliament>
        <MemberOfParliament>
          <PersonId>67890</PersonId>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>François-Philippe</PersonOfficialFirstName>
          <PersonOfficialLastName>Champagne</PersonOfficialLastName>
          <ConstituencyName>Saint-Maurice—Champlain</ConstituencyName>
          <ConstituencyProvinceTerritoryName>Quebec</ConstituencyProvinceTerritoryName>
          <CaucusShortName>Liberal</CaucusShortName>
          <FromDateTime>2025-04-28T00:00:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </MemberOfParliament>
      </ArrayOfMemberOfParliament>
    `;
    const billsJson = JSON.stringify([
      {
        NumberCode: 'C-2',
        ShortTitleEn: 'Strong Borders Act',
        LongTitleEn: 'An Act respecting certain measures relating to the security of the border',
        BillDocumentTypeNameEn: 'Government Bill',
        OriginatingChamberNameEn: 'House of Commons',
        StatusNameEn: 'At Second Reading',
        LatestCompletedBillStageDateTime: '2025-10-01T00:00:00',
        ParliamentNumber: 45,
        SessionNumber: 1,
        SponsorPersonId: null,
        SponsorPersonName: '',
        IsGovernmentBill: true,
      },
    ]);
    const opBillsListJson = JSON.stringify({
      objects: [
        {
          number: 'C-2',
          session: '45-1',
          introduced: '2025-06-03',
          url: '/bills/45-1/C-2/',
        },
      ],
    });
    const opBillDetailJson = JSON.stringify({
      introduced: '2025-06-03',
      sponsor_politician_url: '/politicians/francois-philippe-champagne/',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/ministry/xml')) {
          return new Response(ministryXml, { status: 200 });
        }
        if (url.includes('/Members/en/search/xml')) {
          return new Response(mpsXml, { status: 200 });
        }
        if (url.includes('/legisinfo/en/bills/json')) {
          return new Response(billsJson, { status: 200 });
        }
        if (url.includes('api.openparliament.ca/bills/?session=45-1')) {
          return new Response(opBillsListJson, { status: 200 });
        }
        if (url.includes('api.openparliament.ca/bills/45-1/C-2/')) {
          return new Response(opBillDetailJson, { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const data = await fetchCanadaGovernmentData();
    const bill = data.bills.find((b) => b.number === 'C-2');
    expect(bill).toMatchObject({
      introducedDate: '2025-06-03',
      sponsorName: 'Hon. François-Philippe Champagne',
      sponsorNodeId: 'ca-cabinet-67890',
      sponsorParty: 'Liberal',
      sponsorRole: 'Minister of Finance',
      draftedBy: 'Cabinet / Government (Hon. François-Philippe Champagne, Liberal)',
    });

    const cabinetNode = data.nodes.find((n) => n.id === 'ca-cabinet-67890');
    const mpNode = data.nodes.find((n) => n.id === 'ca-mp-67890');
    expect(cabinetNode?.billsSponsoredIds).toEqual(['ca-bill-45-1-c-2']);
    expect(mpNode?.billsSponsoredIds).toBeUndefined();
  });
});

describe('fetchBillSupportersDetail', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearSupportersCache();
  });

  const sampleCountryData: CountryGovernmentData = {
    countryCode: 'CA',
    countryName: 'Canada',
    lastSyncedAt: '2026-11-13T00:00:00Z',
    dataSources: [],
    nodes: [
      {
        id: 'ca-mp-1',
        name: 'Ziad Aboultaif',
        title: 'Member of Parliament — Edmonton Manning',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Conservative',
        ridingOrRegion: 'Edmonton Manning, Alberta',
        officialUrl: 'https://www.ourcommons.ca/members/en/89100',
        tenure: { startDate: '2025-04-28', termBasis: 'Test' },
      },
    ],
    bills: [
      {
        id: 'ca-bill-45-1-c-269',
        number: 'C-269',
        title: 'Heat Recovery Tax Credit Act',
        status: 'Defeated',
        stage: 'Second Reading',
        parliamentSession: '45-1',
        sponsorName: 'Test MP',
        sponsorParty: 'Conservative',
        introducedDate: '2026-06-01',
        lastUpdated: '2026-11-04',
        officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-269',
        supporters: {
          backingSummary: 'Failed (152 Yea, 166 Nay, 12 Paired) on 2026-11-04',
          sponsorParty: 'Conservative',
          latestVote: {
            voteNumber: 190,
            date: '2026-11-04',
            description: '2nd reading of Bill C-269',
            result: 'Failed',
            yeaTotal: 152,
            nayTotal: 166,
            pairedTotal: 12,
            officialVoteUrl: 'https://openparliament.ca/votes/45-1/190/',
          },
        },
      },
      {
        id: 'ca-bill-45-1-s-1',
        number: 'S-1',
        title: 'Railways Act',
        status: 'Pro Forma',
        stage: 'First Reading',
        parliamentSession: '45-1',
        isGovernmentBill: true,
        introducedDate: '2025-05-27',
        lastUpdated: '2025-05-27',
        officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/s-1',
        supporters: {
          backingSummary: 'Government bill',
        },
      },
    ],
    events: [],
    news: [],
  };

  it('returns party vote breakdown and enriched Yea MPs when a recorded vote exists', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/votes/45-1/190/')) {
          return new Response(
            JSON.stringify({
              party_votes: [
                {
                  vote: 'Yes',
                  disagreement: 0,
                  party: {
                    name: { en: 'Conservative Party of Canada' },
                    short_name: { en: 'Conservative' },
                  },
                },
                {
                  vote: 'No',
                  disagreement: 0,
                  party: {
                    name: { en: 'Liberal Party of Canada' },
                    short_name: { en: 'Liberal' },
                  },
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes('/votes/ballots/')) {
          return new Response(
            JSON.stringify({
              objects: [
                {
                  politician_url: '/politicians/ziad-aboultaif/',
                  ballot: 'Yes',
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response('Not found', { status: 404 });
      })
    );

    const detail = await fetchBillSupportersDetail('45-1', 'C-269', sampleCountryData);
    expect(detail.sourceStatus).toBe('live');
    expect(detail.partyVotes).toHaveLength(2);
    expect(detail.partyVotes[0]).toEqual({
      partyName: 'Conservative Party of Canada',
      partyShortName: 'Conservative',
      vote: 'Yes',
      disagreement: 0,
    });
    expect(detail.sampleYeaMps).toEqual([
      {
        name: 'Ziad Aboultaif',
        politicianUrl: 'https://openparliament.ca/politicians/ziad-aboultaif/',
        party: 'Conservative',
        ridingOrRegion: 'Edmonton Manning, Alberta',
        nodeId: 'ca-mp-1',
        officialUrl: 'https://www.ourcommons.ca/members/en/89100',
      },
    ]);
  });

  it('returns no-vote summary when bill has no recorded vote', async () => {
    const detail = await fetchBillSupportersDetail('45-1', 'S-1', sampleCountryData);
    expect(detail.sourceStatus).toBe('no-vote');
    expect(detail.backingSummary).toBe('Government bill');
    expect(detail.partyVotes).toEqual([]);
    expect(detail.sampleYeaMps).toEqual([]);
  });
});

describe('scoreBillsByActivity', () => {
  const makeBill = (overrides: Partial<BillItem> = {}): BillItem => ({
    id: 'ca-bill-45-1-c-2',
    number: 'C-2',
    title: 'Strong Borders Act',
    longTitle: 'An Act respecting certain measures relating to the security of the border',
    status: 'At Second Reading',
    stage: 'Second Reading',
    parliamentSession: '45-1',
    introducedDate: '2025-06-03',
    lastUpdated: '2025-06-03',
    officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-2',
    ...overrides,
  });

  it('scores bills strictly on parliamentary activity signals (votes, government bill, milestones, enactedDate)', () => {
    const bills = [
      makeBill({
        id: 'ca-bill-45-1-c-2',
        number: 'C-2',
        title: 'Strong Borders Act',
        isGovernmentBill: true,
        milestones: [
          { label: 'House 1st Reading', date: '2025-06-03' },
          { label: 'House 2nd Reading', date: '2025-06-10' },
        ],
        supporters: {
          backingSummary: 'Passed',
          latestVote: {
            voteNumber: 12,
            date: '2025-06-10',
            description: '2nd reading',
            result: 'Passed',
            yeaTotal: 190,
            nayTotal: 130,
            pairedTotal: 0,
            officialVoteUrl: 'https://openparliament.ca/votes/45-1/12/',
          },
        },
      }),
      makeBill({
        id: 'ca-bill-45-1-c-5',
        number: 'C-5',
        title: 'One Canadian Economy Act',
        isGovernmentBill: true,
        enactedDate: '2025-06-26',
        milestones: [{ label: 'Royal Assent', date: '2025-06-26' }],
      }),
      makeBill({
        id: 'ca-bill-45-1-c-99',
        number: 'C-99',
        title: 'Canadian Measures Act',
      }),
    ];

    const scored = scoreBillsByActivity(bills, []);
    // C-2: 25 (latestVote) + 12 (gov) + 6 (2*3 milestones) = 43
    expect(scored[0].popularityScore).toBe(43);
    // C-5: 12 (gov) + 10 (enactedDate) + 3 (1 milestone) = 25
    expect(scored[1].popularityScore).toBe(25);
    // C-99: no signals = 0
    expect(scored[2].popularityScore).toBe(0);
  });

  it('boosts popularityScore from Canada.ca news mentions capped at +30', () => {
    const bills = [
      makeBill({
        id: 'ca-bill-45-1-c-2',
        number: 'C-2',
        title: 'Strong Borders Act',
        isGovernmentBill: true,
      }),
    ];
    const news: NewsItem[] = [
      {
        id: 'n1',
        title: 'Government introduces Bill C-2 to strengthen border security',
        source: 'Canada.ca',
        publishedAt: '2026-11-13',
        url: 'https://www.canada.ca/1',
      },
      {
        id: 'n2',
        title: 'Minister highlights Strong Borders Act in Ottawa',
        source: 'Canada.ca',
        publishedAt: '2026-11-13',
        url: 'https://www.canada.ca/2',
      },
      {
        id: 'n3',
        title: 'Update on C-2 implementation timeline',
        source: 'Canada.ca',
        publishedAt: '2026-11-13',
        url: 'https://www.canada.ca/3',
      },
    ];

    const scored = scoreBillsByActivity(bills, news);
    // 3 news matches * 15 = 45, capped at 30 + 12 (isGovernmentBill) = 42
    expect(scored[0].popularityScore).toBe(42);
  });
});

describe('enrichNodesAndBills dual-role linking', () => {
  const makeNode = (overrides: Partial<GovNode> & Pick<GovNode, 'id' | 'name' | 'title' | 'roleType'>): GovNode => ({
    parentId: null,
    tenure: {
      startDate: '2025-04-28',
      termBasis: 'Test',
    },
    ...overrides,
  });

  it('links cabinet/executive and legislature nodes symmetrically by personId suffix and normalized name', () => {
    const rawNodes: GovNode[] = [
      makeNode({
        id: 'ca-minister-123',
        name: 'Hon. Sean Fraser',
        title: 'Minister of Justice',
        roleType: 'cabinet',
        parentId: 'ca-pm-mark-carney',
        ridingOrRegion: 'Nova Scotia',
      }),
      makeNode({
        id: 'ca-mp-123',
        name: 'Hon. Sean Fraser',
        title: 'Member of Parliament — Central Nova',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        ridingOrRegion: 'Central Nova, Nova Scotia',
      }),
      makeNode({
        id: 'ca-pm-mark-carney',
        name: 'Right Hon. Mark Carney',
        title: 'Prime Minister',
        roleType: 'executive',
        parentId: 'ca-governor-general',
        ridingOrRegion: 'Ontario',
      }),
      makeNode({
        id: 'ca-mp-999',
        name: 'Mark Carney',
        title: 'Member of Parliament — Nepean',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        ridingOrRegion: 'Nepean, Ontario',
      }),
      makeNode({
        id: 'ca-mp-456',
        name: 'Jane Backbencher',
        title: 'Member of Parliament — Ottawa Centre',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        ridingOrRegion: 'Ottawa Centre, Ontario',
      }),
    ];

    const { nodes } = enrichNodesAndBills(rawNodes, [], new Map());
    const byId = new Map(nodes.map((n) => [n.id, n]));

    expect(byId.get('ca-minister-123')).toMatchObject({
      linkedNodeId: 'ca-mp-123',
      linkedRoleLabel: 'MP: Central Nova',
    });
    expect(byId.get('ca-mp-123')).toMatchObject({
      linkedNodeId: 'ca-minister-123',
      linkedRoleLabel: 'Cabinet: Minister of Justice',
    });

    expect(byId.get('ca-pm-mark-carney')).toMatchObject({
      linkedNodeId: 'ca-mp-999',
      linkedRoleLabel: 'MP: Nepean',
    });
    expect(byId.get('ca-mp-999')).toMatchObject({
      linkedNodeId: 'ca-pm-mark-carney',
      linkedRoleLabel: 'Executive: Prime Minister',
    });

    expect(byId.get('ca-mp-456')?.linkedNodeId).toBeUndefined();
    expect(byId.get('ca-mp-456')?.linkedRoleLabel).toBeUndefined();
  });

  it('matches accented sponsor names to unaccented names and uses unique first-initial + last-name fallback safely', () => {
    const rawNodes: GovNode[] = [
      makeNode({
        id: 'ca-cabinet-101',
        name: 'Hon. François-Philippe Champagne',
        title: 'Minister of Finance',
        roleType: 'cabinet',
        party: 'Liberal',
      }),
      makeNode({
        id: 'ca-cabinet-102',
        name: 'Hon. Mélanie Joly',
        title: 'Minister of Foreign Affairs',
        roleType: 'cabinet',
        party: 'Liberal',
      }),
      makeNode({
        id: 'ca-mp-201',
        name: 'John Smith',
        title: 'Member of Parliament — Alpha',
        roleType: 'legislature_lower',
        party: 'Liberal',
      }),
      makeNode({
        id: 'ca-mp-202',
        name: 'Jane Smith',
        title: 'Member of Parliament — Beta',
        roleType: 'legislature_lower',
        party: 'Conservative',
      }),
    ];

    const rawBills: BillItem[] = [
      {
        id: 'b1',
        number: 'C-10',
        title: 'Finance Act',
        status: 'At Second Reading',
        stage: 'Second Reading',
        parliamentSession: '45-1',
        sponsorName: 'Francois-Philippe Champagne',
      },
      {
        id: 'b2',
        number: 'C-11',
        title: 'Foreign Affairs Act',
        status: 'At Second Reading',
        stage: 'Second Reading',
        parliamentSession: '45-1',
        sponsorName: 'M. Joly',
      },
      {
        id: 'b3',
        number: 'C-12',
        title: 'Ambiguous Sponsor Act',
        status: 'At Second Reading',
        stage: 'Second Reading',
        parliamentSession: '45-1',
        sponsorName: 'J. Smith',
      },
    ];

    const { bills } = enrichNodesAndBills(rawNodes, rawBills, new Map());
    expect(bills[0].sponsorNodeId).toBe('ca-cabinet-101');
    expect(bills[1].sponsorNodeId).toBe('ca-cabinet-102');
    expect(bills[2].sponsorNodeId).toBeUndefined();
  });
});

describe('Power Balance & Chain-of-Command Hierarchy', () => {
  const makeNode = (overrides: Partial<GovNode> & Pick<GovNode, 'id' | 'name' | 'title' | 'roleType'>): GovNode => ({
    parentId: null,
    tenure: {
      startDate: '2025-04-28',
      termBasis: 'Test',
    },
    ...overrides,
  });

  it('parses OrderOfPrecedence, sorts ministers ascending, and assigns Cabinet powerRole', () => {
    const xml = `
      <ArrayOfMinister>
        <Minister>
          <PersonId>300</PersonId>
          <OrderOfPrecedence>14</OrderOfPrecedence>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Junior</PersonOfficialFirstName>
          <PersonOfficialLastName>Minister</PersonOfficialLastName>
          <Title>Minister of Tourism</Title>
          <FromDateTime>2025-03-14T11:31:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </Minister>
        <Minister>
          <PersonId>100</PersonId>
          <OrderOfPrecedence>1</OrderOfPrecedence>
          <PersonShortHonorific>Right Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Mark</PersonOfficialFirstName>
          <PersonOfficialLastName>Carney</PersonOfficialLastName>
          <Title>Prime Minister</Title>
          <FromDateTime>2025-03-14T11:31:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </Minister>
        <Minister>
          <PersonId>200</PersonId>
          <OrderOfPrecedence>3</OrderOfPrecedence>
          <PersonShortHonorific>Hon.</PersonShortHonorific>
          <PersonOfficialFirstName>Senior</PersonOfficialFirstName>
          <PersonOfficialLastName>Minister</PersonOfficialLastName>
          <Title>Minister of Finance</Title>
          <FromDateTime>2025-03-14T11:31:00</FromDateTime>
          <ToDateTime></ToDateTime>
        </Minister>
      </ArrayOfMinister>
    `;

    const nodes = parseMinistryXml(xml);
    expect(nodes.map((n) => n.precedenceRank)).toEqual([1, 3, 14]);
    expect(nodes[0]).toMatchObject({
      id: 'ca-pm-mark-carney',
      precedenceRank: 1,
      powerRole: 'Head of Government',
    });
    expect(nodes[1]).toMatchObject({
      id: 'ca-cabinet-200',
      precedenceRank: 3,
      powerRole: 'Senior Cabinet',
    });
    expect(nodes[2]).toMatchObject({
      id: 'ca-cabinet-300',
      precedenceRank: 14,
      powerRole: 'Cabinet Minister',
    });
  });

  it('groups House of Commons MPs into Majority/Official Opposition caucuses and tags MP powerRole', () => {
    const rawNodes: GovNode[] = [
      makeNode({
        id: 'ca-house-of-commons',
        name: 'House of Commons',
        title: 'Lower Chamber',
        roleType: 'legislature_lower',
        parentId: 'ca-governor-general',
      }),
      makeNode({
        id: 'ca-cabinet-1',
        name: 'Hon. Alice Minister',
        title: 'Minister of Finance',
        roleType: 'cabinet',
        parentId: 'ca-pm-mark-carney',
      }),
      makeNode({
        id: 'ca-mp-1',
        name: 'Hon. Alice Minister',
        title: 'Member of Parliament — Riding A',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
      }),
      makeNode({
        id: 'ca-mp-2',
        name: 'Bob Backbench',
        title: 'Member of Parliament — Riding B',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
      }),
      makeNode({
        id: 'ca-mp-3',
        name: 'Carol Gov',
        title: 'Member of Parliament — Riding C',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
      }),
      makeNode({
        id: 'ca-mp-4',
        name: 'Dan Gov',
        title: 'Member of Parliament — Riding D',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
      }),
      makeNode({
        id: 'ca-mp-5',
        name: 'Eve Opp',
        title: 'Member of Parliament — Riding E',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Conservative',
      }),
      makeNode({
        id: 'ca-mp-6',
        name: 'Frank Opp',
        title: 'Member of Parliament — Riding F',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Conservative',
      }),
      makeNode({
        id: 'ca-mp-7',
        name: 'Grace Third',
        title: 'Member of Parliament — Riding G',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Bloc Québécois',
      }),
    ];

    const { nodes } = enrichNodesAndBills(rawNodes, [], new Map());
    const byId = new Map(nodes.map((n) => [n.id, n]));

    // 7 MPs total => majorityThreshold = 4; Liberal has 4 => Majority (+0)
    const caucuses = nodes.filter((n) => n.id.startsWith('ca-caucus-'));
    expect(caucuses.map((c) => c.id)).toEqual([
      'ca-caucus-liberal',
      'ca-caucus-conservative',
      'ca-caucus-bloc-quebecois',
    ]);
    expect(byId.get('ca-caucus-liberal')).toMatchObject({
      name: 'Liberal Caucus',
      title: '4 seats (57%)',
      parentId: 'ca-house-of-commons',
      seatCount: 4,
      party: 'Liberal',
      powerRole: 'Governing Party · Majority (+0)',
    });
    expect(byId.get('ca-caucus-conservative')).toMatchObject({
      name: 'Conservative Caucus',
      title: '2 seats (29%)',
      parentId: 'ca-house-of-commons',
      seatCount: 2,
      party: 'Conservative',
      powerRole: 'Official Opposition',
    });
    expect(byId.get('ca-caucus-bloc-quebecois')).toMatchObject({
      name: 'Bloc Québécois Caucus',
      title: '1 seats (14%)',
      parentId: 'ca-house-of-commons',
      seatCount: 1,
      party: 'Bloc Québécois',
      powerRole: 'Opposition / Other',
    });

    // MP re-parenting & powerRole tagging
    expect(byId.get('ca-mp-1')).toMatchObject({
      parentId: 'ca-caucus-liberal',
      powerRole: 'Governing Cabinet',
    });
    expect(byId.get('ca-mp-2')).toMatchObject({
      parentId: 'ca-caucus-liberal',
      powerRole: 'Governing Backbench',
    });
    expect(byId.get('ca-mp-5')).toMatchObject({
      parentId: 'ca-caucus-conservative',
      powerRole: 'Official Opposition',
    });
    expect(byId.get('ca-mp-7')).toMatchObject({
      parentId: 'ca-caucus-bloc-quebecois',
      powerRole: 'Opposition MP',
    });
  });

  it('detects Minority government when largest caucus is below majorityThreshold', () => {
    const rawNodes: GovNode[] = [
      makeNode({ id: 'mp-1', name: 'MP 1', title: 'MP', roleType: 'legislature_lower', party: 'Liberal' }),
      makeNode({ id: 'mp-2', name: 'MP 2', title: 'MP', roleType: 'legislature_lower', party: 'Liberal' }),
      makeNode({ id: 'mp-3', name: 'MP 3', title: 'MP', roleType: 'legislature_lower', party: 'Conservative' }),
      makeNode({ id: 'mp-4', name: 'MP 4', title: 'MP', roleType: 'legislature_lower', party: 'Conservative' }),
      makeNode({ id: 'mp-5', name: 'MP 5', title: 'MP', roleType: 'legislature_lower', party: 'NDP' }),
    ];

    const { nodes } = enrichNodesAndBills(rawNodes, [], new Map());
    const byId = new Map(nodes.map((n) => [n.id, n]));
    // 5 MPs => majorityThreshold = 3; largest caucus has 2 seats => Minority
    expect(byId.get('ca-caucus-conservative')).toMatchObject({
      seatCount: 2,
      powerRole: 'Governing Party · Minority',
    });
    expect(byId.get('ca-caucus-liberal')).toMatchObject({
      seatCount: 2,
      powerRole: 'Official Opposition',
    });
  });

  it('tags baseline Crown, Governor General, and Supreme Court Justices with precedenceRank and powerRole', () => {
    const byId = new Map(CANADA_BASELINE_NODES.map((n) => [n.id, n]));
    expect(byId.get('ca-king-charles-iii')?.powerRole).toBe('Constitutional Head of State');
    expect(byId.get('ca-governor-general')?.powerRole).toBe('Constitutional Head of State');

    const justices = CANADA_BASELINE_NODES.filter(
      (n) => n.parentId === 'ca-supreme-court' && n.roleType === 'judiciary'
    );
    expect(justices).toHaveLength(9);
    expect(byId.get('ca-scc-wagner')).toMatchObject({
      precedenceRank: 1,
      powerRole: 'Independent Judiciary',
    });
    const puisneRanks = justices
      .filter((j) => j.id !== 'ca-scc-wagner')
      .map((j) => j.precedenceRank);
    expect(puisneRanks).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    for (const j of justices) {
      expect(j.powerRole).toBe('Independent Judiciary');
    }
  });
});

describe('intra-caucus power ranking & parliamentary roles', () => {
  it('parses House Officers XML while skipping closed ToDateTime entries', () => {
    const xml = `
      <ArrayOfHouseOfficer xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
        <HouseOfficer>
          <PersonId>28286</PersonId>
          <Title>Leader of the Liberal Party</Title>
          <ToDateTime xsi:nil="true" />
        </HouseOfficer>
        <HouseOfficer>
          <PersonId>104500</PersonId>
          <Title>Chief Government Whip</Title>
          <ToDateTime />
        </HouseOfficer>
        <HouseOfficer>
          <PersonId>99999</PersonId>
          <Title>Former House Leader</Title>
          <ToDateTime>2025-01-01T00:00:00</ToDateTime>
        </HouseOfficer>
      </ArrayOfHouseOfficer>
    `;
    const officers = parseHouseOfficersXml(xml);
    expect(officers.get('28286')).toEqual(['Leader of the Liberal Party']);
    expect(officers.get('104500')).toEqual(['Chief Government Whip']);
    expect(officers.has('99999')).toBe(false);
  });

  it('parses Parliamentary Secretaries XML keyed by PersonId', () => {
    const xml = `
      <ArrayOfParliamentarySecretary>
        <ParliamentarySecretary>
          <PersonId>123214</PersonId>
          <Title>Parliamentary Secretary to the Minister of Industry</Title>
        </ParliamentarySecretary>
      </ArrayOfParliamentarySecretary>
    `;
    const secs = parseParliamentarySecretariesXml(xml);
    expect(secs.get('123214')).toEqual([
      'Parliamentary Secretary to the Minister of Industry',
    ]);
  });

  it('ranks MPs inside each caucus by Party Leader -> Cabinet -> House Officer -> Parl Sec -> Bill Sponsors -> Seniority', () => {
    const rawNodes: GovNode[] = [
      // Cabinet Minister #2 (also MP)
      {
        id: 'ca-cabinet-20',
        name: 'Hon. Minister Two',
        title: 'Minister of Justice',
        roleType: 'cabinet',
        parentId: 'ca-pm-mark-carney',
        precedenceRank: 2,
        tenure: { startDate: '2025-03-14', termBasis: 'Cabinet' },
      },
      // Backbench MP (senior, no bills)
      {
        id: 'ca-mp-50',
        name: 'Senior Backbencher',
        title: 'Member of Parliament — Riding A',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        tenure: { startDate: '2015-10-19', termBasis: '5y' },
      },
      // Active Bill Sponsor MP (newer, 2 bills)
      {
        id: 'ca-mp-40',
        name: 'Sponsor MP',
        title: 'Member of Parliament — Riding B',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      // Parliamentary Secretary MP
      {
        id: 'ca-mp-30',
        name: 'Parl Sec MP',
        title: 'Member of Parliament — Riding C',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      // House Whip MP
      {
        id: 'ca-mp-25',
        name: 'Whip MP',
        title: 'Member of Parliament — Riding D',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      // Cabinet Minister's MP seat
      {
        id: 'ca-mp-20',
        name: 'Hon. Minister Two',
        title: 'Member of Parliament — Riding E',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
      // Party Leader MP
      {
        id: 'ca-mp-10',
        name: 'Party Leader MP',
        title: 'Member of Parliament — Riding F',
        roleType: 'legislature_lower',
        parentId: 'ca-house-of-commons',
        party: 'Liberal',
        tenure: { startDate: '2025-04-28', termBasis: '5y' },
      },
    ];

    const bills: BillItem[] = [
      {
        id: 'b1',
        number: 'C-201',
        title: 'Bill 1',
        status: 'First reading',
        stage: 'First reading',
        parliamentSession: '45-1',
        sponsorNodeId: 'ca-mp-40',
        introducedDate: '2025-06-01',
        lastUpdated: '2025-06-01',
        officialUrl: 'https://parl.ca/c-201',
      },
      {
        id: 'b2',
        number: 'C-202',
        title: 'Bill 2',
        status: 'First reading',
        stage: 'First reading',
        parliamentSession: '45-1',
        sponsorNodeId: 'ca-mp-40',
        introducedDate: '2025-06-02',
        lastUpdated: '2025-06-02',
        officialUrl: 'https://parl.ca/c-202',
      },
    ];

    const houseOfficers = new Map<string, string[]>([
      ['10', ['Leader of the Liberal Party']],
      ['25', ['Chief Government Whip']],
    ]);
    const parlSecs = new Map<string, string[]>([
      ['30', ['Parliamentary Secretary to the Minister of Industry']],
    ]);

    const { nodes } = enrichNodesAndBills(
      rawNodes,
      bills,
      new Map(),
      houseOfficers,
      parlSecs
    );

    const liberalMps = nodes.filter((n) => n.parentId === 'ca-caucus-liberal');
    expect(liberalMps.map((n) => n.id)).toEqual([
      'ca-mp-10', // #1 Party Leader
      'ca-mp-20', // #2 Cabinet Minister
      'ca-mp-25', // #3 House Officer (Whip)
      'ca-mp-30', // #4 Parliamentary Secretary
      'ca-mp-40', // #5 Active Bill Sponsor (2 bills)
      'ca-mp-50', // #6 Senior Backbencher
    ]);
    expect(liberalMps.map((n) => n.precedenceRank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(liberalMps[0].powerRole).toBe('Party Leader');
    expect(liberalMps[2].powerRole).toBe('House Officer');
    expect(liberalMps[3].powerRole).toBe('Parliamentary Secretary');
    expect(liberalMps[3].title).toContain('Parliamentary Secretary to the Minister of Industry');
  });

  it('parses member roles XML into career history, caucus switches, and cabinet shuffles', () => {
    const xml = `
      <Profile xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
        <MemberOfParliamentRoles>
          <MemberOfParliamentRole>
            <ConstituencyName>Carleton</ConstituencyName>
            <CaucusShortName>Conservative</CaucusShortName>
            <FromDateTime>2015-10-19T00:00:00</FromDateTime>
            <ToDateTime>2025-04-28T00:00:00</ToDateTime>
          </MemberOfParliamentRole>
        </MemberOfParliamentRoles>
        <CaucusMemberRoles>
          <CaucusMemberRole>
            <CaucusShortName>Independent</CaucusShortName>
            <FromDateTime>2014-01-10T00:00:00</FromDateTime>
            <ToDateTime>2015-10-18T00:00:00</ToDateTime>
          </CaucusMemberRole>
          <CaucusMemberRole>
            <CaucusShortName>Conservative</CaucusShortName>
            <FromDateTime>2015-10-19T00:00:00</FromDateTime>
            <ToDateTime xsi:nil="true" />
          </CaucusMemberRole>
        </CaucusMemberRoles>
        <ParliamentaryPositionRoles>
          <ParliamentaryPositionRole>
            <Title>Minister of Employment and Social Development</Title>
            <FromDateTime>2015-02-09T00:00:00</FromDateTime>
            <ToDateTime>2015-11-04T00:00:00</ToDateTime>
          </ParliamentaryPositionRole>
        </ParliamentaryPositionRoles>
        <CommitteeMemberRoles>
          <CommitteeMemberRole>
            <AffiliationRoleName>Member</AffiliationRoleName>
            <CommitteeName>Standing Committee on Finance</CommitteeName>
            <FromDateTime>2025-06-18T00:00:00</FromDateTime>
            <ToDateTime xsi:nil="true" />
          </CommitteeMemberRole>
        </CommitteeMemberRoles>
      </Profile>
    `;

    const history = parseMemberRolesXml(xml, '25524', 'Hon. Test MP', 'ca-mp-25524');
    expect(history.caucusChanges).toEqual([
      { fromParty: 'Independent', toParty: 'Conservative', date: '2015-10-19' },
    ]);
    expect(history.cabinetShuffles).toEqual([
      {
        title: 'Minister of Employment and Social Development',
        startDate: '2015-02-09',
        endDate: '2015-11-04',
      },
    ]);
    expect(history.roles.some((r) => r.category === 'committee' && r.organization === 'Standing Committee on Finance')).toBe(true);
  });
});
