import { useMemo, useState } from "react";
import { ShieldCheck, AlertTriangle, CheckCircle2, Info, RefreshCw, LockKeyhole } from "lucide-react";

type Props = {
  entries: any[];
  invoices: any[];
  personAccountEvents: any[];
  openingBalances: Record<string, number>;
  personBalances: Record<string, number>;
};

type Issue = { level: "error" | "warning" | "info"; title: string; detail: string };

const money = (value: number) => new Intl.NumberFormat("fa-IR").format(Math.round(value || 0));
const validDate = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export function AuditAgent({ entries = [], invoices = [], personAccountEvents = [], openingBalances = {}, personBalances = {} }: Props) {
  const [hasRun, setHasRun] = useState(false);
  const [runAt, setRunAt] = useState("");

  const report = useMemo(() => {
    const issues: Issue[] = [];
    const accountTotals: Record<string, number> = {
      cash: Number(openingBalances.cash || 0),
      card: Number(openingBalances.card || 0),
      transit: Number(openingBalances.transit || 0),
    };
    let income = 0;
    let outcome = 0;

    for (const [index, entry] of entries.entries()) {
      const amount = Number(entry?.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        issues.push({ level: "error", title: "مبلغ گردش نامعتبر", detail: `ردیف ${index + 1}: مبلغ باید عددی بزرگ‌تر از صفر باشد.` });
        continue;
      }
      if (!validDate(entry?.date)) {
        issues.push({ level: "warning", title: "تاریخ نامعتبر یا ناقص", detail: `ردیف «${entry?.title || "بدون عنوان"}» تاریخ استاندارد ندارد.` });
      }
      if (entry?.kind === "in") income += amount;
      else if (entry?.kind === "out") outcome += amount;
      else issues.push({ level: "error", title: "نوع گردش نامشخص", detail: `ردیف «${entry?.title || "بدون عنوان"}» ورودی یا خروجی مشخصی ندارد.` });

      const accountKey = entry?.account === "cashbox" ? "card" : entry?.account;
      const isCreditSale = entry?.kind === "in" && String(entry?.tag || "").includes("فروش") && String(entry?.tag || "").includes("نسیه");
      if (accountKey && Object.prototype.hasOwnProperty.call(accountTotals, accountKey) && !isCreditSale) {
        accountTotals[accountKey] += entry.kind === "in" ? amount : -amount;
      }
    }

    const duplicateGroups = new Map<string, any[]>();
    for (const entry of entries) {
      const key = [entry?.date, entry?.kind, Number(entry?.amount), entry?.tag, entry?.account || "", String(entry?.title || "").trim()].join("|");
      duplicateGroups.set(key, [...(duplicateGroups.get(key) || []), entry]);
    }
    for (const group of duplicateGroups.values()) {
      if (group.length > 1) {
        issues.push({ level: "warning", title: "گردش‌های کاملاً مشابه", detail: `${group.length} ثبت با تاریخ، عنوان، مبلغ و نوع یکسان پیدا شد؛ ممکن است تکراری باشد و باید دستی بررسی شود.` });
      }
    }

    let invoicePaid = 0;
    let invoiceTotal = 0;
    for (const invoice of invoices) {
      const total = Number(invoice?.total || 0);
      const paid = Number(invoice?.paid || 0);
      invoiceTotal += total;
      invoicePaid += paid;
      const label = invoice?.type === "sale" ? "فروش" : "خرید";
      if (!Number.isFinite(total) || total < 0 || !Number.isFinite(paid) || paid < 0) {
        issues.push({ level: "error", title: "مبلغ فاکتور نامعتبر", detail: `فاکتور ${invoice?.id ?? ""} (${label}) مبلغ کل یا پرداختی نامعتبر دارد.` });
      } else if (paid > total) {
        issues.push({ level: "error", title: "پرداخت بیشتر از مبلغ فاکتور", detail: `فاکتور ${invoice?.id ?? ""}: پرداختی از مبلغ کل بیشتر است.` });
      }
      if (Array.isArray(invoice?.payments) && invoice.payments.length) {
        const paymentSum = invoice.payments.reduce((sum: number, payment: any) => sum + Number(payment?.amount || 0), 0);
        if (Math.abs(paymentSum - paid) > 1) {
          issues.push({ level: "warning", title: "مغایرت ریزپرداخت‌های فاکتور", detail: `فاکتور ${invoice?.id ?? ""}: جمع ریزپرداخت‌ها با مبلغ پرداخت‌شده فاکتور برابر نیست (اختلاف ${money(Math.abs(paymentSum - paid))} تومان).` });
        }
        for (const payment of invoice.payments) {
          if (!Number.isFinite(Number(payment?.amount)) || Number(payment?.amount) <= 0 || !validDate(payment?.date)) {
            issues.push({ level: "warning", title: "جزئیات پرداخت ناقص", detail: `یکی از پرداخت‌های فاکتور ${invoice?.id ?? ""} مبلغ یا تاریخ معتبر ندارد.` });
          }
        }
      }
      if (!validDate(invoice?.date)) {
        issues.push({ level: "warning", title: "تاریخ فاکتور نامعتبر", detail: `فاکتور ${invoice?.id ?? ""} تاریخ استاندارد ندارد.` });
      }
    }

    const supplierRecords = personAccountEvents.filter((event: any) => event?.person === "supplier" && event?.kind === "record");
    const supplierPayments = personAccountEvents.filter((event: any) => event?.person === "supplier" && event?.kind === "payment");
    for (const payment of supplierPayments) {
      if (!payment?.targetId || !supplierRecords.some((record: any) => String(record.id) === String(payment.targetId))) {
        issues.push({ level: "warning", title: "پرداخت فروشنده بدون سند مرجع", detail: `پرداخت «${payment?.counterparty || "فروشنده نامشخص"}» به یک ثبت بدهی مشخص متصل نیست.` });
      }
    }
    for (const record of supplierRecords) {
      const paid = supplierPayments.filter((payment: any) => String(payment.targetId) === String(record.id)).reduce((sum: number, payment: any) => sum + Number(payment.amount || 0), 0);
      if (paid > Number(record.amount || 0)) {
        issues.push({ level: "error", title: "تسویه بیش از مانده بدهی", detail: `پرداخت‌های ثبت‌شده برای «${record.counterparty || "فروشنده"}» از مبلغ بدهی اولیه بیشتر است.` });
      }
    }

    for (const [account, balance] of Object.entries(accountTotals)) {
      if (balance < 0) issues.push({ level: "warning", title: "مانده منفی حساب", detail: `مانده محاسباتی ${account === "card" ? "کارت فروشگاه" : account === "cash" ? "نقدی" : "وجوه در راه"} منفی است: ${money(balance)} تومان.` });
    }

    const rawSupplierDebt =
      invoices.filter((invoice: any) => invoice?.type === "purchase").reduce((sum: number, invoice: any) => sum + Math.max(0, Number(invoice.total || 0) - Number(invoice.paid || 0)), 0) +
      entries.filter((entry: any) => entry?.tag === "خرید نسیه").reduce((sum: number, entry: any) => sum + Number(entry.amount || 0), 0) -
      entries.filter((entry: any) => entry?.tag === "پرداخت بدهی").reduce((sum: number, entry: any) => sum + Number(entry.amount || 0), 0) +
      supplierRecords.reduce((sum: number, record: any) => sum + Number(record.amount || 0), 0) -
      supplierPayments.reduce((sum: number, payment: any) => sum + Number(payment.amount || 0), 0);
    if (rawSupplierDebt < -1) {
      issues.push({ level: "warning", title: "مانده کل بدهی فروشندگان منفی شده", detail: `جمع پرداخت‌ها از بدهی‌های محاسبه‌شده بیشتر است؛ اختلاف ${money(Math.abs(rawSupplierDebt))} تومان.` });
    }

    const errorCount = issues.filter(issue => issue.level === "error").length;
    const warningCount = issues.filter(issue => issue.level === "warning").length;
    return {
      issues,
      errorCount,
      warningCount,
      infoCount: issues.filter(issue => issue.level === "info").length,
      entryCount: entries.length,
      invoiceCount: invoices.length,
      income,
      outcome,
      net: income - outcome,
      invoiceTotal,
      invoicePaid,
      accountTotals,
      supplierDebt: Math.max(0, rawSupplierDebt),
      managerBalance: Number(personBalances.manager || 0),
      partnerBalance: Number(personBalances.partner || 0),
    };
  }, [entries, invoices, personAccountEvents, openingBalances, personBalances]);

  const runAudit = () => {
    setHasRun(true);
    setRunAt(new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" }).format(new Date()));
  };

  return <section className="panel" style={{ display: "grid", gap: 18 }}>
    <div className="panel-head">
      <div><h2 style={{ display: "flex", alignItems: "center", gap: 8 }}><ShieldCheck size={23}/> حسابرس هوشمند حسابدار ابزار</h2><p>بررسی محاسباتی و فقط‌خواندنیِ گردش‌ها، فاکتورها، پرداخت‌ها و مانده‌ها</p></div>
      <span className="soft-badge" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><LockKeyhole size={14}/> فقط مشاهده</span>
    </div>
    <div style={{ border: "1px solid var(--border, #d8dce3)", borderRadius: 14, padding: 14, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
      <div><b>موتور حسابرسی مستقل</b><div style={{ fontSize: 13, opacity: .75, marginTop: 4 }}>بدون وابستگی به سرویس هوش مصنوعی تینا؛ هیچ داده‌ای را ذخیره یا اصلاح نمی‌کند.</div></div>
      <button type="button" className="btn btn-primary" onClick={runAudit}><RefreshCw size={16}/> اجرای حسابرسی</button>
    </div>
    {!hasRun ? <div className="empty-state"><ShieldCheck size={34}/><h3>آماده بررسی دفاتر مالی</h3><p>برای شروع، دکمه اجرای حسابرسی را بزن. اطلاعات فقط خوانده می‌شوند.</p></div> : <>
      <div style={{ fontSize: 12, opacity: .65 }}>آخرین بررسی: {runAt} · {money(report.entryCount)} گردش · {money(report.invoiceCount)} فاکتور</div>
      <div className="report-range-grid">
        <div><span>جمع دریافت‌ها و فروش‌ها</span><b>{money(report.income)} تومان</b></div>
        <div><span>جمع پرداخت‌ها و هزینه‌ها</span><b>{money(report.outcome)} تومان</b></div>
        <div><span>خالص گردش ثبت‌شده</span><b>{money(report.net)} تومان</b></div>
        <div><span>مانده بدهی محاسباتی فروشندگان</span><b>{money(report.supplierDebt)} تومان</b></div>
        <div><span>مانده حساب مدیر</span><b>{money(report.managerBalance)} تومان</b></div>
        <div><span>مانده حساب شریک</span><b>{money(report.partnerBalance)} تومان</b></div>
        <div><span>مانده کارت فروشگاه</span><b>{money(report.accountTotals.card)} تومان</b></div>
        <div><span>مانده نقدی</span><b>{money(report.accountTotals.cash)} تومان</b></div>
        <div><span>وجوه در راه</span><b>{money(report.accountTotals.transit)} تومان</b></div>
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <span className="soft-badge" style={{ color: report.errorCount ? "#b42318" : "#16804a" }}><AlertTriangle size={14}/> {money(report.errorCount)} مغایرت جدی</span>
        <span className="soft-badge"><Info size={14}/> {money(report.warningCount)} مورد نیازمند بررسی</span>
        {!report.errorCount && !report.warningCount && <span className="soft-badge" style={{ color: "#16804a" }}><CheckCircle2 size={14}/> مورد مشکوکی در قواعد فعلی پیدا نشد</span>}
      </div>
      {report.issues.length ? <div style={{ display: "grid", gap: 9 }}>
        <h3 style={{ margin: 0 }}>نتیجه بررسی‌ها</h3>
        {report.issues.map((issue, index) => <article key={index} style={{ border: "1px solid var(--border, #d8dce3)", borderRadius: 12, padding: 12 }}>
          <b style={{ display: "flex", alignItems: "center", gap: 7, color: issue.level === "error" ? "#b42318" : issue.level === "warning" ? "#9a6700" : "inherit" }}>
            {issue.level === "error" ? <AlertTriangle size={16}/> : <Info size={16}/>} {issue.title}
          </b>
          <div style={{ fontSize: 13, marginTop: 5, lineHeight: 1.8 }}>{issue.detail}</div>
        </article>)}
      </div> : <div className="empty-state"><CheckCircle2 size={30}/><h3>مورد مغایرت‌داری پیدا نشد</h3><p>این نتیجه فقط بر اساس قواعد فعلی است و به معنی تأیید قطعی تمام اسناد نیست.</p></div>}
      <div style={{ fontSize: 12, opacity: .7, lineHeight: 1.8 }}>این نسخه حسابرسی اولیه است. موارد مشابه به‌عنوان هشدار نمایش داده می‌شوند و هیچ اصلاحی خودکار انجام نمی‌شود.</div>
    </>}
  </section>;
}
