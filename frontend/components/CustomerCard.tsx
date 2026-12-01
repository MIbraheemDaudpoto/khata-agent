"use client";

import React from "react";
import { AlertTriangle, MapPin, Phone, ShoppingBag } from "lucide-react";
import { maskPhone } from "@/lib/format";
import type { Customer } from "@/lib/types";

interface CustomerCardProps {
  customer: Customer;
  onAskBalance: (customer: Customer) => void;
  onSelectCustomer?: (customer: Customer) => void;
}

export default function CustomerCard({
  customer,
  onAskBalance,
  onSelectCustomer,
}: CustomerCardProps) {
  const ratio =
    customer.creditLimit > 0
      ? Math.min(100, Math.round((customer.currentBalance / customer.creditLimit) * 100))
      : 0;
  const overLimit = customer.currentBalance > customer.creditLimit;
  const nearLimit = !overLimit && ratio >= 80;

  return (
    <div
      role={onSelectCustomer ? "button" : undefined}
      tabIndex={onSelectCustomer ? 0 : undefined}
      onClick={() => onSelectCustomer?.(customer)}
      onKeyDown={(e) => {
        if (!onSelectCustomer) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelectCustomer(customer);
        }
      }}
      className={`rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs transition hover:border-emerald-700/30 ${
        onSelectCustomer ? "cursor-pointer active:scale-[0.995]" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-slate-900 truncate">
              {customer.name}
            </h3>
            {customer.daysOverdue > 30 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                <AlertTriangle className="h-3 w-3" />
                {customer.daysOverdue} din overdue
              </span>
            ) : customer.daysOverdue > 0 && customer.currentBalance > 0 ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                {customer.daysOverdue} din overdue
              </span>
            ) : (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                Clear / Current
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 text-slate-400" />
              {customer.area}
            </span>
            {customer.phone && (
              <span className="inline-flex items-center gap-1 font-mono ltr-isolate">
                <Phone className="h-3 w-3 text-slate-400" />
                {maskPhone(customer.phone)}
              </span>
            )}
          </div>
        </div>

        <div className="text-right shrink-0">
          <div
            className={`text-lg font-extrabold tracking-tight tabular-nums ${
              overLimit
                ? "text-rose-600"
                : customer.currentBalance > 0
                ? "text-slate-900"
                : "text-emerald-700"
            }`}
          >
            Rs. {customer.currentBalance.toLocaleString("en-PK")}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            Limit Rs. {customer.creditLimit.toLocaleString("en-PK")}
          </div>
        </div>
      </div>

      {/* Credit limit bar */}
      <div className="mt-3">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full rounded-full transition-all ${
              overLimit
                ? "bg-rose-600"
                : nearLimit
                ? "bg-amber-500"
                : "bg-[#0F6B4E]"
            }`}
            style={{ width: `${ratio}%` }}
          />
        </div>
        {overLimit && (
          <p className="mt-1 text-[11px] font-medium text-rose-600 tabular-nums">
            Credit limit exceeded by Rs.{" "}
            {(customer.currentBalance - customer.creditLimit).toLocaleString("en-PK")}
          </p>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 truncate">
          <ShoppingBag className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          <span className="truncate">{customer.lastItems || "No recent items"}</span>
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAskBalance(customer);
          }}
          className="shrink-0 rounded-xl border border-emerald-800/15 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
        >
          Hisaab Poochein
        </button>
      </div>
    </div>
  );
}
