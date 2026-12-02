"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Loader2,
  Receipt,
  Wallet,
  Waypoints,
  X,
} from "lucide-react";
import { fetchExpenses } from "@/lib/api";
import { computeCustomerBalanceAtDate, getPktDateKey } from "@/lib/format";
import type { ClosingSummaryResponse, Customer, Expense, Transaction } from "@/lib/types";

interface ClosingSummaryModalProps {
  open: boolean;
  summary: ClosingSummaryResponse | null;
  customers: Customer[];
  onClose: () => void;
  onRunViaA2A: () => void;
}

export default function ClosingSummaryModal({
  open,
  summary,
  customers,
  onClose,
  onRunViaA2A,
}: ClosingSummaryModalProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [expensesByDate, setExpensesByDate] = useState<Record<string, Expense[]>>({});
  const [loadingDate, setLoadingDate] = useState<string | null>(null);
  const fetchedDatesRef = useRef<Set<string>>(new Set());

  const todayStr = summary?.date || "";
  const activeDate = selectedDate || todayStr;
  const isToday = !activeDate || activeDate === todayStr;

  useEffect(() => {
    if (!open || !activeDate || isToday || fetchedDatesRef.current.has(activeDate)) {
      return;
    }
    let cancelled = false;
    fetchExpenses(activeDate)
      .then((res) => {
        fetchedDatesRef.current.add(activeDate);
        if (cancelled) return;
        setExpensesByDate((prev) => ({ ...prev, [activeDate]: res.expenses || [] }));
        setLoadingDate((cur) => (cur === activeDate ? null : cur));
      })
      .catch(() => {
        fetchedDatesRef.current.add(activeDate);
        if (cancelled) return;
        setExpensesByDate((prev) => ({ ...prev, [activeDate]: [] }));
        setLoadingDate((cur) => (cur === activeDate ? null : cur));
      })
      .finally(() => {
        setLoadingDate((cur) => (cur === activeDate ? null : cur));
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeDate, isToday]);

  const isLoadingPastExpenses =
    open &&
    !isToday &&
    Boolean(activeDate) &&
    expensesByDate[activeDate] === undefined &&
    loadingDate === activeDate;

  const handleClose = () => {
    setSelectedDate(null);
    setLoadingDate(null);
    onClose();
  };

  const dayStats = useMemo(() => {
    if (!summary) return null;
    if (isToday) {
      const recovered = summary.paymentsRecoveredToday;
      const expensesTotal = summary.expensesToday ?? 0;
      return {
        udhaarTotal: summary.udhaarGivenToday,
        udhaarCount: summary.udhaarTransactionsToday,
        wasooliTotal: recovered,
        wasooliCount: summary.paymentTransactionsToday,
        expensesTotal,
        expensesCount: summary.expensesCountToday ?? 0,
        expensesList: summary.expensesList || [],
        netCashFlow: recovered - expensesTotal,
        totalOutstanding: summary.totalOutstandingKhata,
        activeCreditCustomers: summary.activeCreditCustomers,
        totalCustomers: summary.totalCustomers,
        paymentByMethod: summary.paymentByMethod || {},
        transactions: summary.todayTransactions || [],
      };
    }

    const dayTxs: Transaction[] = [];
    let udhaarTotal = 0;
    let udhaarCount = 0;
    let wasooliTotal = 0;
    let wasooliCount = 0;
    let totalOutstanding = 0;
    let activeCreditCustomers = 0;
    const paymentByMethod: Record<string, number> = {};

    for (const cust of customers) {
      const balAtDate = computeCustomerBalanceAtDate(
        cust.transactions || [],
        cust.currentBalance,
        activeDate
      );
      totalOutstanding += balAtDate;
      if (balAtDate > 0) activeCreditCustomers += 1;

      for (const tx of cust.transactions || []) {
        const txDate = tx.timestamp
          ? getPktDateKey(tx.timestamp)
          : (tx.date || "").slice(0, 10);
        if (txDate !== activeDate) continue;
        dayTxs.push({
          ...tx,
          customer_id: tx.customer_id || cust.id,
          customer_name: tx.customer_name || cust.name,
        });
        const amt = Number(tx.amount || 0);
        if (tx.type === "payment") {
          wasooliTotal += amt;
          wasooliCount += 1;
          const m = (tx.method || "cash").trim() || "cash";
          paymentByMethod[m] = Math.round(((paymentByMethod[m] || 0) + amt) * 100) / 100;
        } else if (tx.type === "udhaar") {
          udhaarTotal += amt;
          udhaarCount += 1;
        }
      }
    }

    dayTxs.sort((a, b) => {
      const tb = Date.parse(b.timestamp || b.date || "") || 0;
      const ta = Date.parse(a.timestamp || a.date || "") || 0;
      return tb - ta;
    });

    const dayExpenses = expensesByDate[activeDate] || [];
    const expensesTotal = Math.round(
      dayExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0) * 100
    ) / 100;
    const roundUdhaar = Math.round(udhaarTotal * 100) / 100;
    const roundWasooli = Math.round(wasooliTotal * 100) / 100;

    return {
      udhaarTotal: roundUdhaar,
      udhaarCount,
      wasooliTotal: roundWasooli,
      wasooliCount,
      expensesTotal,
      expensesCount: dayExpenses.length,
      expensesList: dayExpenses,
      netCashFlow: Math.round((roundWasooli - expensesTotal) * 100) / 100,
      totalOutstanding: Math.round(totalOutstanding * 100) / 100,
      activeCreditCustomers,
      totalCustomers: customers.length || summary.totalCustomers,
      paymentByMethod,
      transactions: dayTxs,
    };
  }, [summary, isToday, customers, activeDate, expensesByDate]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {isToday ? "Aaj ka Hisaab" : `Hisaab · ${activeDate}`}
              </h2>
              <p className="text-xs text-slate-500">
                {summary ? `${summary.shopName} · ${activeDate}` : "Daily Closing Summary"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Band karein"
          >
            <X className="h-4 w-4" />
            Band Karein
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!summary || !dayStats ? (
            <div className="space-y-3">
              <p className="text-sm text-slate-500">Loading Aaj ka Hisaab...</p>
              <button
                type="button"
                onClick={handleClose}
                className="w-full min-h-[44px] rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Wapas Khate Par Jayein
              </button>
            </div>
          ) : (
            <>
              {/* Ledger & Roznamcha Date Picker */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <label
                  htmlFor="closing-date-picker"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700"
                >
                  <Calendar className="h-3.5 w-3.5 text-[#0F6B4E]" />
                  Tareekh Chunein:
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="closing-date-picker"
                    data-testid="ledger-date-picker"
                    type="date"
                    value={activeDate}
                    max={todayStr}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      if (!nextDate || nextDate === todayStr) {
                        setSelectedDate(null);
                        return;
                      }
                      if (expensesByDate[nextDate] === undefined) {
                        setLoadingDate(nextDate);
                      }
                      setSelectedDate(nextDate);
                    }}
                    className="rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-[#0F6B4E] focus:outline-none"
                  />
                  {!isToday && (
                    <button
                      type="button"
                      onClick={() => setSelectedDate(null)}
                      className="rounded-xl border border-emerald-700/20 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                    >
                      Aaj
                    </button>
                  )}
                </div>
              </div>

              {isLoadingPastExpenses && (
                <div
                  data-testid="past-expenses-loading"
                  className="flex items-center gap-2 text-xs text-slate-500"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6B4E]" />
                  {activeDate} ke roznamcha expenses load ho rahe hain...
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-amber-900">
                    <span>Udhaar</span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-amber-700" />
                  </div>
                  <div className="mt-1 text-base sm:text-lg font-extrabold text-slate-900 tabular-nums">
                    Rs. {dayStats.udhaarTotal.toLocaleString("en-PK")}
                  </div>
                  <div className="mt-0.5 text-[10px] text-amber-800">
                    {dayStats.udhaarCount} entries
                  </div>
                </div>

                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-900">
                    <span>Wasooli</span>
                    <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-700" />
                  </div>
                  <div className="mt-1 text-base sm:text-lg font-extrabold text-slate-900 tabular-nums">
                    Rs. {dayStats.wasooliTotal.toLocaleString("en-PK")}
                  </div>
                  <div className="mt-0.5 text-[10px] text-emerald-800">
                    {dayStats.wasooliCount} payments
                  </div>
                </div>

                <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-rose-900">
                    <span>Expenses</span>
                    <Wallet className="h-3.5 w-3.5 text-rose-700" />
                  </div>
                  <div className="mt-1 text-base sm:text-lg font-extrabold text-slate-900 tabular-nums">
                    Rs. {dayStats.expensesTotal.toLocaleString("en-PK")}
                  </div>
                  <div className="mt-0.5 text-[10px] text-rose-800">
                    {dayStats.expensesCount} roznamcha
                  </div>
                </div>
              </div>

              {/* Net Cash Flow Banner (Wasooli - Expenses) */}
              <div className="flex items-center justify-between rounded-2xl border border-emerald-800/15 bg-emerald-50 px-4 py-3">
                <div>
                  <div className="text-xs font-bold text-emerald-950">
                    {isToday ? "Net Cash Flow Today" : `Net Cash Flow (${activeDate})`}
                  </div>
                  <div className="text-[11px] text-emerald-800 tabular-nums">
                    Wasooli (Rs. {dayStats.wasooliTotal.toLocaleString("en-PK")}) − Expenses (Rs. {dayStats.expensesTotal.toLocaleString("en-PK")})
                  </div>
                </div>
                <div
                  className={`text-lg font-extrabold tabular-nums ${
                    dayStats.netCashFlow >= 0 ? "text-emerald-800" : "text-rose-700"
                  }`}
                >
                  {dayStats.netCashFlow >= 0 ? "+" : "-"}Rs.{" "}
                  {Math.abs(dayStats.netCashFlow).toLocaleString("en-PK")}
                </div>
              </div>

              {/* Payment breakdown */}
              {Object.keys(dayStats.paymentByMethod).length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                  <h3 className="text-xs font-semibold text-slate-700 mb-2">
                    Payments by Method
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(dayStats.paymentByMethod).map(([method, amt]) => (
                      <span
                        key={method}
                        className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-800 tabular-nums"
                      >
                        {method}: Rs. {amt.toLocaleString("en-PK")}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Totals & Overdue Alert */}
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">
                    {isToday ? "Total Outstanding Khata" : `Total Outstanding Khata (${activeDate})`}
                  </span>
                  <span
                    data-testid="closing-total-outstanding"
                    className="font-extrabold text-slate-900 tabular-nums"
                  >
                    Rs. {dayStats.totalOutstanding.toLocaleString("en-PK")}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Active Credit Customers</span>
                  <span data-testid="closing-active-customers" className="tabular-nums">
                    {dayStats.activeCreditCustomers} / {dayStats.totalCustomers}
                  </span>
                </div>
                {isToday && summary.overdueOver30DaysCount > 0 && (
                  <div className="mt-2 flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                    <span className="tabular-nums">
                      <strong>{summary.overdueOver30DaysCount} accounts</strong> overdue &gt; 30
                      days (Rs. {summary.overdueOver30DaysAmount.toLocaleString("en-PK")})
                    </span>
                  </div>
                )}
              </div>

              {/* Day's Roznamcha Expenses */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Roznamcha ({isToday ? "Today's Shop Expenses" : activeDate})
                </h3>
                {dayStats.expensesList.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {isToday
                      ? "Aaj koi dukaan kharch darj nahi hua."
                      : `${activeDate} ko koi dukaan kharch darj nahi hua.`}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {dayStats.expensesList.map((exp) => (
                      <div
                        key={exp.id}
                        className="flex items-center justify-between rounded-xl border border-rose-100 bg-rose-50/40 px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900">{exp.category}</div>
                          <div className="text-slate-500">
                            {exp.note || exp.category} · {exp.paymentMethod}
                          </div>
                        </div>
                        <span className="font-bold text-rose-700 tabular-nums shrink-0">
                          - Rs. {exp.amount.toLocaleString("en-PK")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Day's transactions */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  {isToday ? "Today's Ledger Activity" : `Ledger Activity (${activeDate})`}
                </h3>
                {dayStats.transactions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {isToday
                      ? "Aaj abhi tak koi entry nahi hui."
                      : `${activeDate} ko koi customer entry nahi hui.`}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {dayStats.transactions.map((tx) => (
                      <div
                        key={tx.txId}
                        data-testid="day-ledger-row"
                        className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900">
                            {tx.customer_name}
                          </div>
                          <div className="text-slate-500">{tx.items}</div>
                        </div>
                        <span
                          className={`font-bold tabular-nums shrink-0 ${
                            tx.type === "payment" ? "text-emerald-700" : "text-amber-700"
                          }`}
                        >
                          {tx.type === "payment" ? "+" : "-"} Rs.{" "}
                          {tx.amount.toLocaleString("en-PK")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    onRunViaA2A();
                  }}
                  className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 transition"
                >
                  <Waypoints className="h-4 w-4" />
                  Ask AI Munshi (Live A2A Delegation)
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex w-full min-h-[46px] items-center justify-center rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50 transition"
                >
                  Wapas Khate Par Jayein
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
