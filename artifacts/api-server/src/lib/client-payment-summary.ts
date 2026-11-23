export type ClientPaymentPlanType = "avista" | "cartao" | "parcelado_solo" | "entrada_entrega" | string | null;

export interface ClientPaymentRow {
  amount: number;
  status: string;
}

export interface ClientPaymentSummary {
  planTotal: number;
  received: number;
  remaining: number;
}

const roundCurrency = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

/**
 * Solo receives a card sale as one transaction, even if the cardholder pays
 * their issuer in installments. Direct Solo plans are counted monthly from
 * the installments explicitly marked paid.
 */
export function summarizeClientPayments(
  planType: ClientPaymentPlanType,
  rows: ClientPaymentRow[],
): ClientPaymentSummary | null {
  if (rows.length === 0) return null;

  const planTotal = roundCurrency(rows.reduce((sum, row) => sum + row.amount, 0));
  const paidRows = rows.filter((row) => row.status === "paid");
  const received = roundCurrency(
    planType === "cartao" ? planTotal : paidRows.reduce((sum, row) => sum + row.amount, 0),
  );

  return {
    planTotal,
    received,
    remaining: roundCurrency(Math.max(0, planTotal - received)),
  };
}
