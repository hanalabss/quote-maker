import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireDev } from "@/lib/auth";
import { companyOf } from "@/lib/company";

// 매출 리포트 (dev 전용)
// 매출 인식 기준: confirmed/completed 견적, 행사 시작일(confirmedDate) 월 기준
// (확정일시 confirmedAt, 생성일 순으로 fallback). 금액은 VAT 포함.
export async function GET() {
  const authResult = await requireDev();
  if ("error" in authResult) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const quotes = await prisma.quote.findMany({
    where: { isHidden: false },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      quoteNumber: true,
      status: true,
      type: true,
      eventName: true,
      requesterName: true,
      subtotal: true,
      totalAmount: true,
      createdAt: true,
      confirmedAt: true,
      confirmedDate: true,
      devDeadline: true,
      isExternal: true,
      depositPaidAt: true,
      balancePaidAt: true,
    },
  });

  const revenueStatuses = new Set(["confirmed", "completed"]);
  const revenueQuotes = quotes.filter((q) => revenueStatuses.has(q.status));

  const monthKey = (q: (typeof quotes)[number]) =>
    (q.confirmedDate || q.confirmedAt?.toISOString() || q.createdAt.toISOString()).slice(0, 7);

  const monthlyMap = new Map<
    string,
    { month: string; total: number; subtotal: number; count: number; external: number }
  >();
  for (const q of revenueQuotes) {
    const key = monthKey(q);
    const entry = monthlyMap.get(key) ?? { month: key, total: 0, subtotal: 0, count: 0, external: 0 };
    entry.total += q.totalAmount;
    entry.subtotal += q.subtotal;
    entry.count += 1;
    if (q.isExternal) entry.external += q.totalAmount;
    monthlyMap.set(key, entry);
  }
  const monthly = [...monthlyMap.values()].sort((a, b) => a.month.localeCompare(b.month));

  const statusSummary = new Map<
    string,
    { status: string; count: number; total: number; externalCount: number }
  >();
  for (const q of quotes) {
    const entry = statusSummary.get(q.status) ?? { status: q.status, count: 0, total: 0, externalCount: 0 };
    entry.count += 1;
    entry.total += q.totalAmount;
    if (q.isExternal) entry.externalCount += 1;
    statusSummary.set(q.status, entry);
  }

  // 입금 추적: 지불조건 계약금 40% / 잔금 60% 기준. 입금일이 기록된 몫만 수금으로 집계.
  const paymentOf = (q: (typeof quotes)[number]) => {
    const deposit = Math.round(q.totalAmount * 0.4);
    const balance = q.totalAmount - deposit;
    const paid = (q.depositPaidAt ? deposit : 0) + (q.balancePaidAt ? balance : 0);
    return { paid, unpaid: q.totalAmount - paid };
  };
  const collectedTotal = revenueQuotes.reduce((s, q) => s + paymentOf(q).paid, 0);
  const outstanding = revenueQuotes.filter((q) => paymentOf(q).unpaid > 0);

  const pickList = (q: (typeof quotes)[number]) => ({
    id: q.id,
    quoteNumber: q.quoteNumber,
    eventName: q.eventName,
    requesterName: q.requesterName,
    company: companyOf(q.requesterName),
    totalAmount: q.totalAmount,
    status: q.status,
    createdAt: q.createdAt,
    confirmedDate: q.confirmedDate,
    devDeadline: q.devDeadline,
    isExternal: q.isExternal,
    depositPaidAt: q.depositPaidAt,
    balancePaidAt: q.balancePaidAt,
  });

  // 업체별 요약: 확정 매출 + 진행 중(대기·검토·승인) 건수
  const companyMap = new Map<
    string,
    { company: string; revenueCount: number; revenueTotal: number; openCount: number; openTotal: number }
  >();
  const openStatuses = new Set(["pending", "reviewing", "approved", "on_hold"]);
  for (const q of quotes) {
    const isRevenue = revenueStatuses.has(q.status);
    const isOpen = openStatuses.has(q.status);
    if (!isRevenue && !isOpen) continue;
    const key = companyOf(q.requesterName);
    const entry = companyMap.get(key) ?? { company: key, revenueCount: 0, revenueTotal: 0, openCount: 0, openTotal: 0 };
    if (isRevenue) {
      entry.revenueCount += 1;
      entry.revenueTotal += q.totalAmount;
    } else {
      entry.openCount += 1;
      entry.openTotal += q.totalAmount;
    }
    companyMap.set(key, entry);
  }

  const externalRevenue = revenueQuotes.filter((q) => q.isExternal);

  return NextResponse.json({
    totals: {
      revenueTotal: revenueQuotes.reduce((s, q) => s + q.totalAmount, 0),
      revenueSubtotal: revenueQuotes.reduce((s, q) => s + q.subtotal, 0),
      revenueCount: revenueQuotes.length,
      externalTotal: externalRevenue.reduce((s, q) => s + q.totalAmount, 0),
      externalSubtotal: externalRevenue.reduce((s, q) => s + q.subtotal, 0),
      externalCount: externalRevenue.length,
      collectedTotal,
      outstandingTotal: revenueQuotes.reduce((s, q) => s + paymentOf(q).unpaid, 0),
      outstandingCount: outstanding.length,
      awaitingTotal: quotes.filter((q) => q.status === "approved").reduce((s, q) => s + q.totalAmount, 0),
      awaitingCount: quotes.filter((q) => q.status === "approved").length,
      holdTotal: quotes.filter((q) => q.status === "on_hold").reduce((s, q) => s + q.totalAmount, 0),
      holdCount: quotes.filter((q) => q.status === "on_hold").length,
    },
    monthly,
    statusSummary: [...statusSummary.values()],
    byCompany: [...companyMap.values()].sort((a, b) => b.revenueTotal - a.revenueTotal),
    awaiting: quotes.filter((q) => q.status === "approved").map(pickList),
    inReview: quotes.filter((q) => q.status === "pending" || q.status === "reviewing").map(pickList),
    revenue: revenueQuotes.map((q) => ({ ...pickList(q), month: monthKey(q), subtotal: q.subtotal })),
  });
}
