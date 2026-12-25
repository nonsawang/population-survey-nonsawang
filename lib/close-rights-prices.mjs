// Local facility price confirmed by the operator; not an NHSO reimbursement rule.
export const closeRightsPrices = Object.freeze({
  FOBT: Object.freeze({ totalSatang: 6000, currency: 'THB', source: 'facility-confirmed' }),
  HEP: Object.freeze({
    unitSatang: 5000,
    totalSatang: 10000,
    hbvSatang: 5000,
    hcvSatang: 5000,
    bothSatang: 10000,
    currency: 'THB',
    source: 'facility-confirmed',
  }),
  THAI_MED: Object.freeze({
    variable: true,
    defaultSatang: 35000,
    currency: 'THB',
    source: 'facility-confirmed',
  }),
});

export function closeRightsPrice(kpi) {
  return Object.hasOwn(closeRightsPrices, kpi) ? closeRightsPrices[kpi] : null;
}

export function hepCloseAmountSatang(writtenCount) {
  const n = Number(writtenCount);
  if (n === 1) return closeRightsPrices.HEP.unitSatang;
  if (n === 2) return closeRightsPrices.HEP.bothSatang;
  return null;
}
