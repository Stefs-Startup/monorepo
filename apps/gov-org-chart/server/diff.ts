import type {
  BillItem,
  CountryCode,
  CountryGovernmentData,
  GovChangeEvent,
  GovNode,
} from '../src/shared/types.js';

function isCabinetOrExec(node: GovNode): boolean {
  return node.roleType === 'executive' || node.roleType === 'cabinet';
}

function isMpNode(node: GovNode): boolean {
  return (
    node.roleType === 'legislature_lower' &&
    node.id !== 'ca-house-of-commons' &&
    !node.id.startsWith('ca-caucus-')
  );
}

/**
 * Computes structured change-diff events between a previous and current government snapshot.
 */
export function computeSnapshotDiff(
  previous: CountryGovernmentData,
  current: CountryGovernmentData,
  detectedAt: string = current.lastSyncedAt || new Date().toISOString()
): GovChangeEvent[] {
  const events: GovChangeEvent[] = [];
  const countryCode = current.countryCode;
  const dateKey = detectedAt.slice(0, 10);

  const prevNodesById = new Map(previous.nodes.map((n) => [n.id, n]));
  const currNodesById = new Map(current.nodes.map((n) => [n.id, n]));

  // 1. Cabinet shuffles & precedence shifts
  for (const curr of current.nodes) {
    if (!isCabinetOrExec(curr)) continue;
    const prev = prevNodesById.get(curr.id);
    if (!prev) {
      events.push({
        id: `diff-${countryCode}-cab-in-${curr.id}-${dateKey}`,
        countryCode,
        eventType: 'CABINET_SHUFFLE',
        entityId: curr.id,
        entityName: curr.name,
        summary: `${curr.name} appointed as ${curr.title}`,
        detectedAt,
        effectiveDate: curr.tenure.startDate,
        severity: 'high',
        details: { after: curr.title },
      });
      continue;
    }

    if (prev.title !== curr.title) {
      events.push({
        id: `diff-${countryCode}-cab-move-${curr.id}-${dateKey}`,
        countryCode,
        eventType: 'CABINET_SHUFFLE',
        entityId: curr.id,
        entityName: curr.name,
        summary: `${curr.name} moved from ${prev.title} to ${curr.title}`,
        detectedAt,
        effectiveDate: dateKey,
        severity: 'high',
        details: { before: prev.title, after: curr.title },
      });
    }

    if (
      typeof prev.precedenceRank === 'number' &&
      typeof curr.precedenceRank === 'number' &&
      prev.precedenceRank !== curr.precedenceRank
    ) {
      const direction = curr.precedenceRank < prev.precedenceRank ? 'promoted' : 'shifted';
      events.push({
        id: `diff-${countryCode}-prec-${curr.id}-${dateKey}`,
        countryCode,
        eventType: 'PRECEDENCE_SHIFT',
        entityId: curr.id,
        entityName: curr.name,
        summary: `${curr.name} (${curr.title}) ${direction} in Order of Precedence (#${prev.precedenceRank} → #${curr.precedenceRank})`,
        detectedAt,
        effectiveDate: dateKey,
        severity: 'medium',
        details: {
          before: `#${prev.precedenceRank}`,
          after: `#${curr.precedenceRank}`,
        },
      });
    }
  }

  for (const prev of previous.nodes) {
    if (!isCabinetOrExec(prev)) continue;
    if (!currNodesById.has(prev.id)) {
      events.push({
        id: `diff-${countryCode}-cab-out-${prev.id}-${dateKey}`,
        countryCode,
        eventType: 'CABINET_SHUFFLE',
        entityId: prev.id,
        entityName: prev.name,
        summary: `${prev.name} departed Cabinet (${prev.title})`,
        detectedAt,
        effectiveDate: dateKey,
        severity: 'high',
        details: { before: prev.title },
      });
    }
  }

  // 2. Caucus changes / floor-crossings
  for (const curr of current.nodes) {
    if (!isMpNode(curr)) continue;
    const prev = prevNodesById.get(curr.id);
    if (prev && prev.party && curr.party && prev.party !== curr.party) {
      events.push({
        id: `diff-${countryCode}-caucus-${curr.id}-${dateKey}`,
        countryCode,
        eventType: 'CAUCUS_CHANGE',
        entityId: curr.id,
        entityName: curr.name,
        summary: `${curr.name} switched caucus from ${prev.party} to ${curr.party}`,
        detectedAt,
        effectiveDate: dateKey,
        severity: 'high',
        details: { before: prev.party, after: curr.party },
      });
    }
  }

  // 3. Majority-margin shifts
  const prevGovCaucus = previous.nodes
    .filter((n) => n.id.startsWith('ca-caucus-') && typeof n.seatCount === 'number')
    .sort((a, b) => (b.seatCount ?? 0) - (a.seatCount ?? 0))[0];
  const currGovCaucus = current.nodes
    .filter((n) => n.id.startsWith('ca-caucus-') && typeof n.seatCount === 'number')
    .sort((a, b) => (b.seatCount ?? 0) - (a.seatCount ?? 0))[0];

  if (
    prevGovCaucus &&
    currGovCaucus &&
    (prevGovCaucus.seatCount !== currGovCaucus.seatCount ||
      prevGovCaucus.powerRole !== currGovCaucus.powerRole)
  ) {
    events.push({
      id: `diff-${countryCode}-margin-${dateKey}`,
      countryCode,
      eventType: 'MAJORITY_MARGIN_SHIFT',
      entityId: currGovCaucus.id,
      entityName: currGovCaucus.name,
      summary: `${currGovCaucus.name} seats shifted from ${prevGovCaucus.seatCount ?? 0} (${prevGovCaucus.powerRole ?? 'N/A'}) to ${currGovCaucus.seatCount ?? 0} (${currGovCaucus.powerRole ?? 'N/A'})`,
      detectedAt,
      effectiveDate: dateKey,
      severity: 'high',
      details: {
        before: `${prevGovCaucus.seatCount ?? 0} seats`,
        after: `${currGovCaucus.seatCount ?? 0} seats`,
      },
    });
  }

  // 4. Bill stage transitions, enactments, and recorded votes
  const prevBillsById = new Map(previous.bills.map((b) => [b.id, b]));
  for (const currBill of current.bills) {
    const prevBill = prevBillsById.get(currBill.id);
    if (!prevBill) continue;

    if (!prevBill.enactedDate && currBill.enactedDate) {
      events.push({
        id: `diff-${countryCode}-enacted-${currBill.id}-${currBill.enactedDate}`,
        countryCode,
        eventType: 'BILL_ENACTED',
        entityId: currBill.id,
        entityName: `${currBill.number}: ${currBill.title}`,
        summary: `Bill ${currBill.number} (${currBill.title}) received Royal Assent`,
        detectedAt,
        effectiveDate: currBill.enactedDate,
        severity: 'high',
        details: { before: prevBill.stage, after: 'Royal Assent' },
      });
    } else if (prevBill.stage !== currBill.stage) {
      events.push({
        id: `diff-${countryCode}-stage-${currBill.id}-${dateKey}`,
        countryCode,
        eventType: 'BILL_STAGE_ADVANCED',
        entityId: currBill.id,
        entityName: `${currBill.number}: ${currBill.title}`,
        summary: `Bill ${currBill.number} moved from ${prevBill.stage} to ${currBill.stage}`,
        detectedAt,
        effectiveDate: currBill.lastUpdated,
        severity: 'medium',
        details: { before: prevBill.stage, after: currBill.stage },
      });
    }

    const prevVoteNum = prevBill.supporters?.latestVote?.voteNumber;
    const currVote = currBill.supporters?.latestVote;
    if (currVote && currVote.voteNumber !== prevVoteNum) {
      events.push({
        id: `diff-${countryCode}-vote-${currBill.id}-${currVote.voteNumber}`,
        countryCode,
        eventType: 'VOTE_RECORDED',
        entityId: currBill.id,
        entityName: `${currBill.number}: ${currBill.title}`,
        summary: `Vote #${currVote.voteNumber} on ${currBill.number}: ${currVote.result} (${currVote.yeaTotal} Yea, ${currVote.nayTotal} Nay)`,
        detectedAt,
        effectiveDate: currVote.date,
        severity: 'medium',
        details: { after: `${currVote.result} (${currVote.yeaTotal}-${currVote.nayTotal})` },
      });
    }
  }

  return events;
}

/**
 * Derives recent historical legislative change events directly from bill milestones and votes
 * so the Changes feed has immediate historical insight before multiple daily snapshots accumulate.
 */
export function deriveHistoricalBillEvents(
  countryCode: CountryCode,
  bills: BillItem[],
  limit: number = 30
): GovChangeEvent[] {
  const derived: GovChangeEvent[] = [];

  for (const bill of bills) {
    if (bill.enactedDate) {
      derived.push({
        id: `hist-${countryCode}-enacted-${bill.id}`,
        countryCode,
        eventType: 'BILL_ENACTED',
        entityId: bill.id,
        entityName: `${bill.number}: ${bill.title}`,
        summary: `Bill ${bill.number} (${bill.title}) enacted via Royal Assent`,
        detectedAt: `${bill.enactedDate}T00:00:00Z`,
        effectiveDate: bill.enactedDate,
        severity: 'high',
        details: { after: 'Royal Assent' },
      });
    }

    const vote = bill.supporters?.latestVote;
    if (vote) {
      derived.push({
        id: `hist-${countryCode}-vote-${bill.id}-${vote.voteNumber}`,
        countryCode,
        eventType: 'VOTE_RECORDED',
        entityId: bill.id,
        entityName: `${bill.number}: ${bill.title}`,
        summary: `Vote #${vote.voteNumber} on ${bill.number}: ${vote.result} (${vote.yeaTotal} Yea, ${vote.nayTotal} Nay)`,
        detectedAt: `${vote.date}T00:00:00Z`,
        effectiveDate: vote.date,
        severity: 'medium',
        details: { after: `${vote.result} (${vote.yeaTotal}-${vote.nayTotal})` },
      });
    } else if (bill.milestones && bill.milestones.length > 1) {
      const latest = bill.milestones[bill.milestones.length - 1];
      const prev = bill.milestones[bill.milestones.length - 2];
      derived.push({
        id: `hist-${countryCode}-stage-${bill.id}`,
        countryCode,
        eventType: 'BILL_STAGE_ADVANCED',
        entityId: bill.id,
        entityName: `${bill.number}: ${bill.title}`,
        summary: `Bill ${bill.number} advanced to ${latest.label}`,
        detectedAt: `${latest.date}T00:00:00Z`,
        effectiveDate: latest.date,
        severity: 'low',
        details: { before: prev.label, after: latest.label },
      });
    }
  }

  derived.sort((a, b) =>
    (b.effectiveDate ?? b.detectedAt).localeCompare(a.effectiveDate ?? a.detectedAt)
  );
  return derived.slice(0, limit);
}
