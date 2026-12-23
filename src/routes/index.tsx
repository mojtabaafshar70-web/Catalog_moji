import { useEffect, useMemo, useRef, useState } from "react";
import { extractInvoice } from "@/lib/api/invoice-ocr.functions";
import { getUser, loadSession, refreshSession, requestPasswordReset, updatePassword, rest, rpc, signIn, signOut, signUp, uploadProductImage } from "@/lib/supabase-client";
import { chatWithTina, understandFinancialMessage } from "@/lib/api/financial-assistant.functions";
import { AuditAgent } from "@/components/audit-agent";
import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpLeft,
  Bell,
  Bot,
  Boxes,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  CreditCard,
  Edit3,
  Eye,
  FileImage,
  FilePlus2,
  FileText,
  LayoutDashboard,
  Menu,
  MessageCircle,
  Mic,
  Volume2,
  VolumeX,
  MoreHorizontal,
  Palette,
  Percent,
  Plus,
  ReceiptText,
  Search,
  Send,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
  X,
  Zap,
  Tag,
  Trash2,
  CalendarCheck,
  Save,
} from "lucide-react";

export const Route = createFileRoute("/")({ component: Dashboard });
type Page =
  | "home"
  | "sales"
  | "returns"
  | "saleDetails"
  | "purchases"
  | "expenses"
  | "accounts"
  | "peopleAccounts"
  | "debts"
  | "rent"
  | "inventory"
  | "webOrders"
  | "missingOrders"
  | "reports"
  | "audit"
  | "calendar"
  | "tina"
  | "settings";
type AccountSource = "cash" | "card" | "transit";
type AccountBalances = Record<AccountSource, number>;
type PersonBalances = { manager: number; partner: number };
type AssistantDraft = {
  title: string;
  detail: string;
  amount: number;
  kind: "in" | "out";
  tag: string;
  date: string;
  account: AccountSource | null;
  balanceTarget?: "manager" | "partner" | null;
  balanceDelta?: number;
  balanceAccount?: AccountSource | null;
  balanceSet?: number | null;
  productName?: string;
  quantity?: number;
  supplierAction?: "record" | "payment";
  supplierName?: string;
  supplierTargetId?: string;
  note?: string;
};
const emptyBalances: AccountBalances = { cash: 0, card: 0, transit: 0 };
type InvoicePayment = { id: number; amount: number; account: AccountSource; date: string };
type Entry = {
  id: number;
  title: string;
  detail: string;
  amount: number;
  kind: "in" | "out";
  time: string;
  tag: string;
  date: string;
  account?: AccountSource;
};
type Product = {
  id: number;
  name: string;
  category: string;
  stock: number;
  buy: number;
  sell: number;
  discount: number;
  discountUntil: string;
  sellManual?: boolean;
  imageUrl?: string | null;
};
type InvoiceLine = { id: number; name: string; category: string; qty: number; unitPrice: number };
type InvoiceRecord = {
  id: number;
  type: "purchase" | "sale";
  supplier: string;
  date: string;
  paid: number;
  total: number;
  lines: InvoiceLine[];
  payments?: InvoicePayment[];
};

function isCreditSaleFaceEntry(entry: Entry) {
  return entry.kind === "in" && entry.tag.includes("فروش") && entry.tag.includes("نسیه");
}
function creditEntryMatchesInvoice(entry: Entry, invoices: InvoiceRecord[]) {
  if (!isCreditSaleFaceEntry(entry)) return false;
  return invoices.some((invoice) =>
    invoice.type === "sale" &&
    invoice.date === entry.date &&
    invoice.total === entry.amount &&
    (!invoice.supplier || `${entry.title} ${entry.detail}`.includes(invoice.supplier)),
  );
}
function legacyCreditEntriesTotal(entries: Entry[], invoices: InvoiceRecord[]) {
  return entries
    .filter(isCreditSaleFaceEntry)
    .filter((entry) => !creditEntryMatchesInvoice(entry, invoices))
    .reduce((sum, entry) => sum + entry.amount, 0);
}
function receivedEntryAmount(entry: Entry) {
  return isCreditSaleFaceEntry(entry) ? 0 : entry.amount;
}
function sameLedgerValue(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
function mergeLedgerItems(base: any[], local: any[], remote: any[]) {
  const b = new Map<string, any>((base || []).map((x: any) => [String(x.id), x] as [string, any]));
  const l = new Map<string, any>((local || []).map((x: any) => [String(x.id), x] as [string, any]));
  const r = new Map<string, any>((remote || []).map((x: any) => [String(x.id), x] as [string, any]));
  const ids = new Set([...b.keys(), ...l.keys(), ...r.keys()]);
  const out: any[] = [];
  let conflicts = 0;
  for (const id of ids) {
    const bv = b.get(id), lv = l.get(id), rv = r.get(id);
    const lc = !sameLedgerValue(lv, bv);
    const rc = !sameLedgerValue(rv, bv);
    let chosen: any;
    if (lc && rc) { chosen = rv; conflicts++; }
    else if (lc) chosen = lv;
    else chosen = rv;
    if (chosen !== undefined) out.push(chosen);
  }
  return { items: out, conflicts };
}
function mergeCloudLedger(base: any, local: any, remote: any) {
  const entries = mergeLedgerItems(base?.entries || [], local?.entries || [], remote?.entries || []);
  const invoices = mergeLedgerItems(base?.invoices || [], local?.invoices || [], remote?.invoices || []);
  const personAccountEvents = mergeLedgerItems(base?.personAccountEvents || [], local?.personAccountEvents || [], remote?.personAccountEvents || []);
  const personBalances = { ...(remote?.personBalances || {}) };
  const keys = new Set([
    ...Object.keys(base?.personBalances || {}),
    ...Object.keys(local?.personBalances || {}),
    ...Object.keys(remote?.personBalances || {}),
  ]);
  let conflicts = entries.conflicts + invoices.conflicts + personAccountEvents.conflicts;
  for (const key of keys) {
    const bv = base?.personBalances?.[key], lv = local?.personBalances?.[key], rv = remote?.personBalances?.[key];
    const lc = !sameLedgerValue(lv, bv), rc = !sameLedgerValue(rv, bv);
    if (lc && !rc) personBalances[key] = lv;
    else if (lc && rc) conflicts++;
    if (lc && lv === undefined && !rc) delete personBalances[key];
  }
  const localOpeningChanged = !sameLedgerValue(local?.openingBalances, base?.openingBalances);
  const remoteOpeningChanged = !sameLedgerValue(remote?.openingBalances, base?.openingBalances);
  const openingBalances = localOpeningChanged && !remoteOpeningChanged
    ? local?.openingBalances : remote?.openingBalances;
  if (localOpeningChanged && remoteOpeningChanged) conflicts++;
  return {
    state: { ...remote, entries: entries.items, invoices: invoices.items, personAccountEvents: personAccountEvents.items, personBalances, openingBalances },
    conflicts,
  };
}

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const jalali = (d: string) => {
  try {
    return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(new Date(`${d}T12:00:00`));
  } catch {
    return d;
  }
};
const categories = [
  "قفل",
  "سیلندر و مغزی",
  "دستگیره",
  "لولا",
  "ابزار",
  "یراق‌آلات",
  "چسب و ملزومات",
  "لوله و اتصالات",
  "شیرآلات",
  "قلاده و زنگوله",
  "سایر",
];
function inferCategory(name: string) {
  const n = name.toLowerCase();
  if (n.includes("قفل") || n.includes("کتابی") || n.includes("آویز")) return "قفل";
  if (n.includes("دستگیره")) return "دستگیره";
  if (n.includes("سیلندر") || n.includes("مغزی")) return "سیلندر و مغزی";
  if (n.includes("لولا")) return "لولا";
  if (n.includes("چسب") || n.includes("نوار")) return "چسب و ملزومات";
  if (n.includes("پیچ") || n.includes("مته") || n.includes("آچار") || n.includes("دریل"))
    return "ابزار";
  return "یراق‌آلات";
}

const initial: Entry[] = [];
const fmt = (n: number) => new Intl.NumberFormat("fa-IR").format(n);
const discountExpiryMs = (date: string) => date ? new Date(`${date}T20:30:00.000Z`).getTime() : 0;
const tehranTodayISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const jalaliDateInput = (iso: string) => {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-u-ca-persian", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(`${iso}T12:00:00`));
  const get = (type: string) => parts.find(p => p.type === type)?.value || "";
  return `${get("year")}/${get("month")}/${get("day")}`;
};
const jalaliDateToISO = (value: string) => {
  const normalized = value.replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).trim();
  const match = normalized.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/);
  if (!match) return "";
  const target = match.slice(1).map(Number);
  const start = new Date(Date.UTC(target[0] + 621, 0, 1));
  const end = new Date(Date.UTC(target[0] + 622, 3, 1));
  for (const cursor = new Date(start); cursor < end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const iso = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth()+1).padStart(2,"0")}-${String(cursor.getUTCDate()).padStart(2,"0")}`;
    const parts = new Intl.DateTimeFormat("en-u-ca-persian", { timeZone: "Asia/Tehran", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(`${iso}T12:00:00`));
    const get = (type: string) => Number(parts.find(p => p.type === type)?.value || 0);
    if (get("year") === target[0] && get("month") === target[1] && get("day") === target[2]) return iso;
  }
  return "";
};
const isDiscountActive = (discount: number, until: string) => discount > 0 && discountExpiryMs(until) > Date.now();

const nav: { id: Page; label: string; icon: any; group: string }[] = [
  { id: "home", label: "داشبورد", icon: LayoutDashboard, group: "اصلی" },
  { id: "sales", label: "ثبت و لیست فروش", icon: TrendingUp, group: "عملیات" },
  { id: "saleDetails", label: "جزئیات کالاهای فروخته‌شده", icon: ReceiptText, group: "عملیات" },
  { id: "purchases", label: "خرید و فاکتور خرید", icon: ShoppingBag, group: "عملیات" },
  { id: "expenses", label: "هزینه‌ها و پرداخت‌ها", icon: ArrowUpLeft, group: "عملیات" },
  { id: "accounts", label: "کارت فروشگاه، نقدی و اشخاص", icon: Wallet, group: "حسابداری" },
  { id: "inventory", label: "کاتالوگ و موجودی", icon: Boxes, group: "حسابداری" },
  { id: "webOrders", label: "سفارش‌های آنلاین", icon: ShoppingBag, group: "مدیریت" },
  { id: "missingOrders", label: "سفارشات ناموجود", icon: Search, group: "مدیریت" },
  { id: "reports", label: "گزارش‌های حسابداری", icon: FileText, group: "حسابداری" },
  { id: "audit", label: "حسابرسی هوشمند", icon: ShieldCheck, group: "حسابداری" },
  { id: "calendar", label: "تقویم و رویدادها", icon: CalendarDays, group: "مدیریت" },
  { id: "tina", label: "دستیار هوشمند تینا", icon: Bot, group: "هوشمند" },
  { id: "settings", label: "تنظیمات و پوسته", icon: Settings, group: "مدیریت" },
];
const themes = [
  { id: "royal", name: "لاجوردی شاهانه", color: "#245a9b" },
  { id: "turquoise", name: "فیروزه‌ای", color: "#168b83" },
  { id: "ivory", name: "کرم پارسه", color: "#9a7448" },
  { id: "midnight", name: "شب پارسی", color: "#6653a3" },
  { id: "emerald", name: "زمردی", color: "#287b58" },
  { id: "rose", name: "زرشکی", color: "#8a3150" },
  { id: "cobalt", name: "آبی کبود", color: "#3157a4" },
  { id: "copper", name: "مسی", color: "#ad5d35" },
  { id: "sapphire", name: "یاقوتی", color: "#176c91" },
  { id: "amethyst", name: "آمتیست", color: "#7651a6" },
  { id: "forest", name: "جنگلی", color: "#426b45" },
  { id: "graphite", name: "ذغالی", color: "#52616d" },
];
const fonts = [
  { id: "vazirmatn", name: "وزیرمتن", stack: "Vazirmatn, Tahoma, sans-serif" },
  { id: "tahoma", name: "Tahoma", stack: "Tahoma, Arial, sans-serif" },
];
function Dashboard() {
  const [page, setPage] = useState<Page>("home"),
    [authReady, setAuthReady] = useState(false),
    [authUser, setAuthUser] = useState<any>(null),
    [authEmail, setAuthEmail] = useState("Mojtaba.afshar70@gmail.com"),
    [authPassword, setAuthPassword] = useState(""),
    [authCode, setAuthCode] = useState(""),
    [authMode, setAuthMode] = useState<"login" | "owner" | "partner" | "forgot" | "recovery">("login"),
    [authBusy, setAuthBusy] = useState(false),
    [recoveryToken, setRecoveryToken] = useState(""),
    [authError, setAuthError] = useState(""),
    [partnerInvite, setPartnerInvite] = useState(""),
    [storageReady, setStorageReady] = useState(false),
    [role, setRole] = useState<"manager" | "partner" | null>(null),
    [managerCodeHash, setManagerCodeHash] = useState(""),
    [managerCodeModal, setManagerCodeModal] = useState(false),
    [managerCodeMode, setManagerCodeMode] = useState<"enter" | "setup">("enter"),
    [managerCode, setManagerCode] = useState(""),
    [managerCodeConfirm, setManagerCodeConfirm] = useState(""),
    [catalogSearch, setCatalogSearch] = useState(""),
    [managerRatings, setManagerRatings] = useState<Record<number, { productId: string; averageRating: number; ratingCount: number; overrideRating: number | null }>>({}),
    [entries, setEntries] = useState<Entry[]>(initial),
    [menuOpen, setMenuOpen] = useState(false),
    [showAdd, setShowAdd] = useState(false),
    [kind, setKind] = useState<"in" | "out">("in"),
    [accountSource, setAccountSource] = useState<AccountSource>("card"),
    [activityTag, setActivityTag] = useState("فروش نقدی"),
    [activityDetail, setActivityDetail] = useState(""),
    [title, setTitle] = useState(""),
    [amount, setAmount] = useState(""),
    [creditSalePaid, setCreditSalePaid] = useState("0"),
    [activityDate, setActivityDate] = useState(todayISO()),
    [returnProductId, setReturnProductId] = useState<number | "">(""),
    [returnQty, setReturnQty] = useState("1"),
    [editingId, setEditingId] = useState<number | null>(null),
    [toast, setToast] = useState(""),
    [theme, setTheme] = useState("royal"),
    [fontId, setFontId] = useState("vazirmatn"),
    [fontSize, setFontSize] = useState("large"),
    [appearance, setAppearance] = useState<"light" | "dark">("light"),
    [neon, setNeon] = useState(false),
    [message, setMessage] = useState(""),
    [voiceListening, setVoiceListening] = useState(false),
    [voiceReplies, setVoiceReplies] = useState(true),
    [voiceError, setVoiceError] = useState(""),
    [assistantDrafts, setAssistantDrafts] = useState<AssistantDraft[]>([]),
    [chat, setChat] = useState([
      {
        role: "assistant",
        text: "سلام! من تینا هستم. راحت و خودمونی بگو چه اتفاقی افتاده؛ فروش، خرید، هزینه، دریافت، پرداخت بدهی یا مرجوعی. عکس یا PDF فاکتور خرید و فروش را هم همین‌جا بفرست تا اقلام، تعداد، قیمت و مشخصات فاکتور را بخوانم. قبل از ثبت، همه جزئیات را برای بررسی و تأییدت نشان می‌دهم.",
      },
    ]),
    [invoice, setInvoice] = useState<File | null>(null),
    [invoicePreview, setInvoicePreview] = useState(""),
    [invoiceType, setInvoiceType] = useState<"purchase" | "sale">("purchase"),
    [invoiceReady, setInvoiceReady] = useState(false),
    [invoiceLoading, setInvoiceLoading] = useState(false),
    [search, setSearch] = useState(""),
    [selectedDay, setSelectedDay] = useState<string | null>(null),
    [selectedSalesDate, setSelectedSalesDate] = useState<string | null>(null),
    [reportFrom, setReportFrom] = useState(() => todayISO()),
    [reportTo, setReportTo] = useState(() => todayISO()),
    [fontScale, setFontScale] = useState("120"),
    [detailEntry, setDetailEntry] = useState<Entry | null>(null),
    [notifyOrders, setNotifyOrders] = useState(typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted"),
    [soundAlerts, setSoundAlerts] = useState(typeof window !== "undefined" && localStorage.getItem("hesabdar-sound-alerts") === "1"),
    [ordersRefreshKey, setOrdersRefreshKey] = useState(0),
    [webOrdersError, setWebOrdersError] = useState(""),
    [cardNumber, setCardNumber] = useState(""),
    [cardHolderName, setCardHolderName] = useState(""),
    [savingCardDetails, setSavingCardDetails] = useState(false),
    [cardDetailsLoaded, setCardDetailsLoaded] = useState(false),
    [products, setProducts] = useState<Product[]>([]),
    [webOrders, setWebOrders] = useState<Array<{id:string;orderNumber?:number;customerId?:string;customerName:string;phone:string;city?:string;address?:string;note?:string;items:Array<{name:string;qty:number;unitPrice:number;lineTotal:number}>;total:number;deposit:number;createdAt:string;status:string;paymentReportedAt?:string|null;paymentVerifiedAt?:string|null;receiptImageData?:string|null}>>([]),
    [payingOrderId, setPayingOrderId] = useState<string | null>(null),
    [expandedReceiptOrderId, setExpandedReceiptOrderId] = useState<string | null>(null),
    [expandedRequestImage, setExpandedRequestImage] = useState<string | null>(null),
    [webProductRequests, setWebProductRequests] = useState<Array<{id:string;customerName:string;phone:string;productName:string;note?:string;imageData?:string|null;createdAt:string;status:string}>>([]),
    [cloudCustomers, setCloudCustomers] = useState<any[]>([]),
    [cloudRequests, setCloudRequests] = useState<any[]>([]),
    [requestChatOpen, setRequestChatOpen] = useState<string | null>(null),
    [requestChatMessages, setRequestChatMessages] = useState<Record<string, any[]>>({}),
    [requestChatDrafts, setRequestChatDrafts] = useState<Record<string, string>>({}),
    [requestChatSending, setRequestChatSending] = useState<string | null>(null),
    [expandedCustomerId, setExpandedCustomerId] = useState<string | null>(null),
    [editingCustomerId, setEditingCustomerId] = useState<string | null>(null),
    [customerDraft, setCustomerDraft] = useState({ name: "", phone: "", city: "", address: "" }),
    [priceMode, setPriceMode] = useState<"35" | "45" | "">(""),
    [bulkMarkup, setBulkMarkup] = useState("35"),
    [bulkTarget, setBulkTarget] = useState("همه دسته‌ها"),
    [selectedCategory, setSelectedCategory] = useState("همه دسته‌ها"),
    [categoryMenuOpen, setCategoryMenuOpen] = useState(false),
    [discountProduct, setDiscountProduct] = useState<number | null>(null),
    [discountCategory, setDiscountCategory] = useState(""),
    [discountValue, setDiscountValue] = useState("10"),
    [discountUntil, setDiscountUntil] = useState(tehranTodayISO()),
    [discountUntilJalali, setDiscountUntilJalali] = useState(jalaliDateInput(tehranTodayISO())),
    [selectedDiscountIds, setSelectedDiscountIds] = useState<number[]>([]),
    [productEdit, setProductEdit] = useState<Product | null>(null),
    [productModalOpen, setProductModalOpen] = useState(false),
    [productName, setProductName] = useState(""),
    [productCategory, setProductCategory] = useState("قفل"),
    [productStock, setProductStock] = useState("0"),
    [productBuy, setProductBuy] = useState("0"),
    [productSell, setProductSell] = useState(""),
    [productImage, setProductImage] = useState<string | null>(null),
    [payInvoiceId, setPayInvoiceId] = useState<number | null>(null),
    [invoicePaymentAmount, setInvoicePaymentAmount] = useState(""),
    [invoicePaymentSource, setInvoicePaymentSource] = useState<AccountSource>("card"),
    [invoiceSupplier, setInvoiceSupplier] = useState(""),
    [invoiceDate, setInvoiceDate] = useState(todayISO()),
    [invoicePaid, setInvoicePaid] = useState("0"),
    [invoiceCashPaid, setInvoiceCashPaid] = useState("0"),
    [invoiceLines, setInvoiceLines] = useState<InvoiceLine[]>([
      { id: 1, name: "", category: "قفل", qty: 1, unitPrice: 0 },
    ]),
    [openingBalances, setOpeningBalances] = useState<AccountBalances>(emptyBalances),
    [personBalances, setPersonBalances] = useState<PersonBalances>({ manager: 0, partner: 0 }),
    [personAccountEvents, setPersonAccountEvents] = useState<any[]>([]),
    [personAccountPerson, setPersonAccountPerson] = useState<"manager" | "partner">("manager"),
    [personAccountView, setPersonAccountView] = useState<"select" | "detail">("select"),
    [personAccountDirection, setPersonAccountDirection] = useState<"claim" | "debt">("claim"),
    [personAccountCounterparty, setPersonAccountCounterparty] = useState(""),
    [personAccountAmount, setPersonAccountAmount] = useState(""),
    [personAccountDate, setPersonAccountDate] = useState(todayISO()),
    [personAccountNote, setPersonAccountNote] = useState(""),
    [personAccountPaymentDrafts, setPersonAccountPaymentDrafts] = useState<Record<string, { amount: string; date: string }>>({}),
    [personBalanceDraft, setPersonBalanceDraft] = useState<PersonBalances>({
      manager: 0,
      partner: 0,
    }),
    [openingDraft, setOpeningDraft] = useState<Record<AccountSource, string>>({
      cash: "0",
      card: "0",
      transit: "0",
    }),
    [openingEditorOpen, setOpeningEditorOpen] = useState(false),
    [accountEditorOpen, setAccountEditorOpen] = useState(false),
    [accountEditorTarget, setAccountEditorTarget] = useState<AccountSource | "all">("all"),
    [accountEditorDraft, setAccountEditorDraft] = useState<Record<AccountSource, string>>({ cash: "0", card: "0", transit: "0" }),
    [creditPaymentAmount, setCreditPaymentAmount] = useState(""),
    [creditPaymentAccount, setCreditPaymentAccount] = useState<AccountSource>("cash"),
    [supplierPaymentAmount, setSupplierPaymentAmount] = useState(""),
    [supplierPaymentAccount, setSupplierPaymentAccount] = useState<AccountSource>("card"),
    [openingBalancesConfigured, setOpeningBalancesConfigured] = useState(false),
    [invoiceHistory, setInvoiceHistory] = useState<InvoiceRecord[]>([]),
    [editingInvoiceId, setEditingInvoiceId] = useState<number | null>(null),
    [importFile, setImportFile] = useState<File | null>(null),
    [importFrom, setImportFrom] = useState(""),
    [importTo, setImportTo] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const speechRecognitionRef = useRef<any>(null);
  const authSessionRef = useRef<any>(null);
  const cloudProductsLoadedRef = useRef(false);
  const knownOrderIdsRef = useRef<Set<string> | null>(null);
  const knownPaymentReportsRef = useRef<Set<string> | null>(null);
  const cloudLedgerReadyRef = useRef(false);
  const cloudLedgerRevisionRef = useRef<number | null>(null);
  const cloudLedgerBaselineRef = useRef<any>(null);
  const cloudLedgerSaveTimerRef = useRef<any>(null);
  const cloudLedgerSaveBusyRef = useRef(false);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const token = hash.get("access_token");
    if (hash.get("type") === "recovery" && token) {
      setRecoveryToken(token);
      setAuthMode("recovery");
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    }
    let alive = true;
    (async () => {
      try {
        let session = loadSession();
        if (session?.expires_at && session.expires_at * 1000 < Date.now() + 60000 && session.refresh_token) session = await refreshSession(session);
        if (session?.access_token) {
          const user = await getUser(session.access_token);
          const rows = await rest(`/rest/v1/profiles?select=user_id,display_name,role,is_active&user_id=eq.${encodeURIComponent(user.id)}&limit=1`, {}, session.access_token);
          const profile = rows?.[0];
          if (profile?.is_active) { authSessionRef.current = session; if (alive) { setAuthUser({ ...user, profile }); setRole(profile.role === "owner" ? "manager" : "partner"); } }
          else { await signOut(session.access_token); }
        }
      } catch { /* no valid session */ }
      if (alive) setAuthReady(true);
    })();
    return () => { alive = false; };
  }, []);

  async function submitAuth() {
    setAuthError("");
    if (authMode !== "recovery" && !authEmail.includes("@")) { setAuthError("ایمیل معتبر وارد کن."); return; }
    if (authMode === "forgot") {
      setAuthBusy(true);
      try { await requestPasswordReset(authEmail.trim(), window.location.origin); setAuthError("اگر این ایمیل در حسابدار ثبت شده باشد، لینک بازیابی برایش ارسال می‌شود. پوشه هرزنامه را هم بررسی کن."); }
      catch (e: any) { setAuthError(e?.message || "ارسال لینک بازیابی انجام نشد."); }
      finally { setAuthBusy(false); }
      return;
    }
    if (authPassword.length < 8) { setAuthError("رمز عبور باید حداقل ۸ کاراکتر باشد."); return; }
    if ((authMode === "owner" || authMode === "partner") && authCode.trim().length < 8) { setAuthError("کد راه‌اندازی/دعوت را کامل وارد کن."); return; }
    setAuthBusy(true);
    try {
      if (authMode === "recovery") {
        if (!recoveryToken) throw new Error("لینک بازیابی معتبر نیست؛ دوباره درخواست بازیابی بده.");
        await updatePassword(authPassword, recoveryToken);
        setRecoveryToken(""); setAuthPassword(""); setAuthMode("login");
        setAuthError("رمز عبور با موفقیت تغییر کرد. حالا با رمز جدید وارد شو.");
        return;
      }
      let session: any;
      if (authMode === "login") session = await signIn(authEmail.trim(), authPassword);
      else session = await signUp(authEmail.trim(), authPassword, authCode.trim());
      if (!session?.access_token) { setAuthError("ثبت‌نام انجام شد؛ اگر تأیید ایمیل فعال باشد، ایمیلت را تأیید کن و سپس وارد شو."); return; }
      const user = await getUser(session.access_token);
      const rows = await rest(`/rest/v1/profiles?select=user_id,display_name,role,is_active&user_id=eq.${encodeURIComponent(user.id)}&limit=1`, {}, session.access_token);
      const profile = rows?.[0];
      if (!profile?.is_active) throw new Error("پروفایل کاربری هنوز آماده نشده است.");
      authSessionRef.current = session; setAuthUser({ ...user, profile }); setRole(profile.role === "owner" ? "manager" : "partner"); setPage("home");
      setAuthPassword(""); setAuthCode("");
    } catch (e: any) { setAuthError(e?.message || "ورود انجام نشد."); } finally { setAuthBusy(false); }
  }

  async function logoutApp() { await signOut(authSessionRef.current?.access_token); authSessionRef.current = null; setAuthUser(null); setRole(null); setPage("home"); }

  async function generatePartnerInvite() {
    try { const code = await rpc("create_partner_invite", {}, authSessionRef.current?.access_token); setPartnerInvite(String(code || "")); notify("کد دعوت شریک ساخته شد و ۴۸ ساعت اعتبار دارد."); } catch (e:any) { notify(e?.message || "ساخت کد دعوت انجام نشد."); }
  }

  function startCustomerEdit(customer: any) {
    setEditingCustomerId(customer.id);
    setCustomerDraft({ name: customer.name || "", phone: customer.phone || "", city: customer.city || "", address: customer.address || "" });
  }

  async function saveCustomerEdit(customerId: string) {
    const phone = customerDraft.phone.replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\s/g, "");
    if (!customerDraft.name.trim() || !/^09\d{9}$/.test(phone)) { notify("نام و شماره موبایل معتبر لازم است."); return; }
    try {
      await rest(`/rest/v1/customers?id=eq.${customerId}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ name: customerDraft.name.trim(), phone, city: customerDraft.city.trim() || null, address: customerDraft.address.trim() || null, updated_at: new Date().toISOString() }) }, authSessionRef.current?.access_token);
      setCloudCustomers(rows => rows.map(c => c.id === customerId ? { ...c, ...customerDraft, name: customerDraft.name.trim(), phone } : c));
      setWebOrders(rows => rows.map(o => o.customerId === customerId ? { ...o, customerName: customerDraft.name.trim(), phone } : o));
      setEditingCustomerId(null); notify("اطلاعات مشتری به‌روزرسانی شد.");
    } catch (e: any) { notify(e?.message || "ویرایش مشتری انجام نشد."); }
  }

  async function archiveCustomer(customer: any) {
    if (!window.confirm(`مشتری «${customer.name}» از فهرست فعال حذف شود؟ سوابق سفارش‌ها برای حفظ سابقه مالی باقی می‌ماند.`)) return;
    try {
      await rest(`/rest/v1/customers?id=eq.${customer.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ is_active: false, updated_at: new Date().toISOString() }) }, authSessionRef.current?.access_token);
      setCloudCustomers(rows => rows.filter(c => c.id !== customer.id));
      if (expandedCustomerId === customer.id) setExpandedCustomerId(null);
      notify("مشتری از فهرست فعال حذف شد؛ سوابق محفوظ ماند.");
    } catch (e: any) { notify(e?.message || "حذف مشتری انجام نشد."); }
  }

  async function reviewWebOrder(order: any, decision: "approved" | "rejected" | "cancelled") {
    const label = decision === "approved" ? "تأیید و کسر موجودی کالاها" : decision === "cancelled" ? "لغو سفارش و بازگرداندن موجودی" : "رد سفارش";
    if (!window.confirm(`${label} برای سفارش ${order.id} انجام شود؟`)) return;
    try {
      const token = authSessionRef.current?.access_token;
      if (!token) throw new Error("نشست مدیریت منقضی شده است؛ دوباره وارد شو.");
      await rpc("review_customer_order", { p_order_id: order.id, p_decision: decision, p_manager_note: null }, token);
      setWebOrders(rows => rows.map(o => o.id === order.id ? { ...o, status: decision } : o));
      notify(decision === "approved" ? "سفارش تأیید شد و موجودی کالاها فقط یک‌بار کسر شد." : decision === "cancelled" ? (order.status === "approved" ? "سفارش لغو شد و کالاها به موجودی انبار برگشتند." : "سفارش لغو شد؛ موجودی تغییری نداشت.") : "سفارش رد شد؛ موجودی انبار تغییری نکرد.");
    } catch (e: any) {
      notify(e?.message || "بررسی سفارش انجام نشد.");
    }
  }

  async function confirmOnlinePayment(order: any) {
    if (!order.paymentReportedAt || order.paymentVerifiedAt) return;
    if (!window.confirm(`پرداخت کامل فاکتور ${order.orderNumber} به مبلغ ${fmt(order.total)} تومان را تأیید می‌کنی؟`)) return;
    try {
      setPayingOrderId(order.id);
      const result = await rpc("confirm_customer_order_payment", { p_order_id: order.id }, authSessionRef.current?.access_token);
      setWebOrders(rows => rows.map(o => o.id === order.id ? { ...o, deposit: order.total, paymentVerifiedAt: new Date().toISOString() } : o));
      setEntries(rows => [{ id: Date.now(), title: `دریافت وجه سفارش ${order.customerName}`, detail: `فاکتور آنلاین شماره ${order.orderNumber} · کارت‌به‌کارت تأییدشده`, amount: order.total, kind: "in", time: new Intl.DateTimeFormat("fa-IR", {hour:"2-digit",minute:"2-digit"}).format(new Date()), tag: "وصول سفارش اینترنتی", date: todayISO(), account: "card" }, ...rows]);
      notify(result?.duplicate ? "پرداخت قبلاً ثبت شده بود؛ وضعیت تأیید شد." : "پرداخت کامل تأیید و در حساب کارت ثبت شد.");
    } catch (e:any) { notify(e?.message || "تأیید پرداخت انجام نشد."); }
    finally { setPayingOrderId(null); }
  }

  async function markOnlineOrderSent(order: any) {
    if (!order.paymentVerifiedAt) return;
    if (!window.confirm(`ارسال فاکتور ${order.orderNumber} برای ${order.customerName} ثبت شود؟`)) return;
    try {
      await rpc("mark_customer_order_fulfilled", { p_order_id: order.id }, authSessionRef.current?.access_token);
      setWebOrders(rows => rows.map(o => o.id === order.id ? { ...o, status: "fulfilled" } : o));
      notify("ارسال سفارش ثبت شد.");
    } catch (e:any) { notify(e?.message || "ثبت ارسال سفارش انجام نشد."); }
  }

  async function saveOnlinePaymentDetails() {
    const digits = cardNumber.replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[^0-9]/g, "");
    if (digits.length !== 16) { notify("شماره کارت باید دقیقاً ۱۶ رقم باشد."); return; }
    if (!cardHolderName.trim()) { notify("نام صاحب کارت را وارد کن."); return; }
    try {
      setSavingCardDetails(true);
      const result = await rpc("save_shop_payment_details", { p_card_number: digits, p_card_holder_name: cardHolderName.trim() }, authSessionRef.current?.access_token);
      if (!result?.saved) throw new Error("ذخیره اطلاعات کارت از طرف سرور تأیید نشد.");
      setCardDetailsLoaded(false);
      notify("اطلاعات کارت با موفقیت در سرور ذخیره شد و برای مشتریان قابل نمایش است.");
    } catch (e:any) { notify(e?.message || "ذخیره اطلاعات کارت انجام نشد."); }
    finally { setSavingCardDetails(false); }
  }

  async function deleteWebOrder(order: any) {
    if (!["pending", "rejected", "cancelled"].includes(order.status)) { notify("برای حفظ سوابق مالی و موجودی، سفارش تأییدشده یا تحویل‌شده قابل حذف نیست؛ ابتدا از مسیر لغو امن استفاده کن."); return; }
    if (!window.confirm(`سفارش ${order.id} حذف شود؟ این کار اقلام همان سفارش را هم حذف می‌کند.`)) return;
    try {
      await rest(`/rest/v1/customer_orders?id=eq.${order.id}`, { method: "DELETE" }, authSessionRef.current?.access_token);
      setWebOrders(rows => rows.filter(o => o.id !== order.id));
      notify("سفارش از پایگاه داده حذف شد.");
    } catch (e: any) { notify(e?.message || "حذف سفارش انجام نشد."); }
  }

  async function uploadLocalProductImage(imageUrl: string | null | undefined, token: string) {
    if (!imageUrl || !imageUrl.startsWith("data:")) return imageUrl || null;
    // Do not fetch() a data: URL here: some Android browsers/WebViews reject it
    // with the opaque "Failed to fetch" error before the upload reaches Supabase.
    const comma = imageUrl.indexOf(",");
    if (comma < 0) throw new Error("فایل عکس قابل خواندن نیست؛ دوباره از گالری انتخابش کن.");
    const metadata = imageUrl.slice(0, comma);
    const payload = imageUrl.slice(comma + 1);
    let blob: Blob;
    if (/;base64/i.test(metadata)) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      blob = new Blob([bytes], { type: metadata.match(/^data:([^;]+)/i)?.[1] || "image/jpeg" });
    } else {
      blob = new Blob([decodeURIComponent(payload)], { type: metadata.match(/^data:([^;]+)/i)?.[1] || "image/jpeg" });
    }
    return uploadProductImage(blob, token);
  }

  async function syncProductRows(source: Product[], token: string) {
    const categoryNames = [...new Set([...categories, ...source.map(p => p.category || "سایر")])];
    await rest(`/rest/v1/categories?on_conflict=name`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(categoryNames.map(name => ({ name, is_active: true }))) }, token);
    const cats = await rest(`/rest/v1/categories?select=id,name`, {}, token);
    const catMap = new Map((cats || []).map((c: any) => [c.name, c.id]));
    const uploaded: Product[] = [];
    for (const p of source) {
      const imageUrl = await uploadLocalProductImage(p.imageUrl, token);
      uploaded.push(imageUrl === p.imageUrl ? p : { ...p, imageUrl });
    }
    const normalizedName = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase("fa");
    const uniqueProducts = new Map<string, Product>();
    for (const product of uploaded) {
      const key = normalizedName(product.name || "");
      if (key) uniqueProducts.set(key, product);
    }
    const existing = await rest(`/rest/v1/products?select=id,legacy_id,name`, {}, token);
    type ExistingProductRow = { id: string | number; legacy_id?: string | number | null; name?: string | null };
    const byLegacyId = new Map<string, ExistingProductRow>();
    const byName = new Map<string, ExistingProductRow>();
    for (const item of (existing || []) as ExistingProductRow[]) {
      if (item.legacy_id !== null && item.legacy_id !== undefined) byLegacyId.set(String(item.legacy_id), item);
      byName.set(normalizedName(String(item.name || "")), item);
    }
    for (const p of uniqueProducts.values()) {
      const row = {
        legacy_id: p.id, name: p.name, category_id: catMap.get(p.category) || null,
        purchase_price: Math.max(0, Number(p.buy || 0)), sale_price: Math.max(0, Number(p.sell || 0)),
        stock: Math.max(0, Number(p.stock || 0)), discount_percent: Math.max(0, Math.min(100, Number(p.discount || 0))),
        discount_until: p.discountUntil || null, image_url: p.imageUrl || null, is_active: true, show_in_catalog: Number(p.sell || 0) > 0,
      };
      const match = byLegacyId.get(String(p.id)) || byName.get(normalizedName(p.name || ""));
      if (match?.id) {
        await rest(`/rest/v1/products?id=eq.${encodeURIComponent(String(match.id))}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(row) }, token);
      } else {
        await rest(`/rest/v1/products`, { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(row) }, token);
      }
    }
    return uploaded;
  }

  useEffect(() => {
    if (!authUser?.profile || !authSessionRef.current?.access_token || !storageReady || cloudProductsLoadedRef.current) return;
    let alive = true;
    (async () => {
      try {
        const token = authSessionRef.current.access_token;
        const cats = await rest(`/rest/v1/categories?select=id,name&order=name.asc`, {}, token);
        const cloud = await rest(`/rest/v1/products?select=id,legacy_id,name,category_id,purchase_price,sale_price,stock,discount_percent,discount_until,image_url,is_active,show_in_catalog&is_active=eq.true&order=name.asc`, {}, token);
        if (!alive) return;
        const localHasUnsyncedChanges = products.some(p => Number(p.sell || 0) > 0 || Boolean(p.imageUrl?.startsWith("data:")));
        const cloudHasSavedCatalog = (cloud || []).some((p: any) => Number(p.sale_price || 0) > 0);
        if (Array.isArray(cloud) && cloud.length && (!localHasUnsyncedChanges || cloudHasSavedCatalog)) {
          const catMap = new Map((cats || []).map((c: any) => [c.id, c.name]));
          const mapped = cloud.map((p: any, i: number) => ({ id: Number(p.legacy_id || Date.now() + i), name: String(p.name || ""), category: String(catMap.get(p.category_id) || "سایر"), stock: Number(p.stock || 0), buy: Number(p.purchase_price || 0), sell: Number(p.sale_price || 0), discount: Number(p.discount_percent || 0), discountUntil: String(p.discount_until || ""), imageUrl: p.image_url || null, sellManual: Number(p.sale_price || 0) > 0 }));
          setProducts(mapped);
        } else if (products.length) {
          const uploaded = await syncProductRows(products, token);
          if (alive && uploaded.some((p, i) => p.imageUrl !== products[i]?.imageUrl)) setProducts(uploaded);
        }
        cloudProductsLoadedRef.current = true;
      } catch (e: any) {
        console.warn("cloud catalog initial sync", e);
        if (alive) notify(`همگام‌سازی اولیه محصولات انجام نشد: ${e?.message || "خطای نامشخص"}`);
      }
    })();
    return () => { alive = false; };
  }, [authUser, storageReady, products.length]);

  useEffect(() => {
    if (role !== "manager" || page !== "inventory" || !authSessionRef.current?.access_token) return;
    let alive = true;
    const loadManagerRatings = async () => {
      try {
        const token = authSessionRef.current?.access_token;
        if (!token) return;
        const rows = await rpc("manager_get_product_rating_summaries", {}, token);
        if (!alive) return;
        const mapped: Record<number, { productId: string; averageRating: number; ratingCount: number; overrideRating: number | null }> = {};
        for (const row of rows || []) {
          if (row.legacy_id !== null && row.legacy_id !== undefined) mapped[Number(row.legacy_id)] = {
            productId: String(row.product_id), averageRating: Number(row.average_rating || 0),
            ratingCount: Number(row.rating_count || 0), overrideRating: row.override_rating === null ? null : Number(row.override_rating),
          };
        }
        setManagerRatings(mapped);
      } catch (e: any) { if (alive) notify("دریافت امتیاز محصولات انجام نشد: " + (e?.message || "خطای نامشخص")); }
    };
    void loadManagerRatings();
    const timer = window.setInterval(loadManagerRatings, 15000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [role, page, products.length]);

  async function setManagerProductRating(product: Product, value: number | null) {
    const row = managerRatings[product.id];
    const token = authSessionRef.current?.access_token;
    if (!row?.productId || !token || role !== "manager") return;
    try {
      await rpc("manager_set_product_rating_override", { p_product_id: row.productId, p_rating: value }, token);
      const rows = await rpc("manager_get_product_rating_summaries", {}, token);
      const mapped: Record<number, { productId: string; averageRating: number; ratingCount: number; overrideRating: number | null }> = {};
      for (const item of rows || []) if (item.legacy_id !== null && item.legacy_id !== undefined) mapped[Number(item.legacy_id)] = {
        productId: String(item.product_id), averageRating: Number(item.average_rating || 0),
        ratingCount: Number(item.rating_count || 0), overrideRating: item.override_rating === null ? null : Number(item.override_rating),
      };
      setManagerRatings(mapped);
      notify(value === null ? "امتیاز دستی حذف شد؛ میانگین واقعی مشتریان نمایش داده می‌شود." : "امتیاز نمایشی محصول برای مشتریان ذخیره شد.");
    } catch (e: any) { notify("ذخیره امتیاز انجام نشد: " + (e?.message || "خطای نامشخص")); }
  }

  useEffect(() => {
    if (!cloudProductsLoadedRef.current || !authSessionRef.current?.access_token) return;
    const timer = window.setTimeout(async () => {
      try {
        const token = authSessionRef.current?.access_token;
        if (!token) return;
        const uploaded = await syncProductRows(products, token);
        if (uploaded.some((p, i) => p.imageUrl !== products[i]?.imageUrl)) setProducts(uploaded);
        const activeRows = await rest(`/rest/v1/products?select=id,legacy_id&is_active=eq.true`, {}, token);
        const keep = new Set(products.map(p => String(p.id)));
        const removed = (activeRows || []).filter((p: any) => p.legacy_id != null && !keep.has(String(p.legacy_id))).map((p: any) => p.id);
        for (const productId of removed) await rest(`/rest/v1/products?id=eq.${encodeURIComponent(productId)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ is_active: false, show_in_catalog: false, updated_at: new Date().toISOString() }) }, token);
      } catch (e: any) {
        console.warn("catalog sync failed", e);
        notify(`ذخیره آنلاین محصولات انجام نشد: ${e?.message || "خطای نامشخص"}`);
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [products]);

  useEffect(() => {
    if (role !== "partner" || !authUser?.profile || !authSessionRef.current?.access_token || !cloudProductsLoadedRef.current) return;
    const refreshPartnerCatalog = async () => {
      if (productModalOpen) return;
      try {
        const token = authSessionRef.current?.access_token;
        if (!token) return;
        const [cats, cloud] = await Promise.all([
          rest(`/rest/v1/categories?select=id,name`, {}, token),
          rest(`/rest/v1/products?select=legacy_id,name,category_id,purchase_price,sale_price,stock,discount_percent,discount_until,image_url&is_active=eq.true&order=name.asc`, {}, token),
        ]);
        const catMap = new Map((cats || []).map((c: any) => [c.id, c.name]));
        const mapped = (cloud || []).map((p: any, i: number) => ({
          id: Number(p.legacy_id || Date.now() + i), name: String(p.name || ""),
          category: String(catMap.get(p.category_id) || "سایر"), stock: Number(p.stock || 0),
          buy: Number(p.purchase_price || 0), sell: Number(p.sale_price || 0),
          discount: Number(p.discount_percent || 0), discountUntil: String(p.discount_until || ""),
          imageUrl: p.image_url || null, sellManual: Number(p.sale_price || 0) > 0,
        }));
        setProducts(current => JSON.stringify(current) === JSON.stringify(mapped) ? current : mapped);
      } catch (e) { console.warn("partner catalog refresh", e); }
    };
    const interval = window.setInterval(refreshPartnerCatalog, 15000);
    return () => window.clearInterval(interval);
  }, [role, authUser, productModalOpen]);

  const pageHistoryRef = useRef<Page[]>(["home"]);
  const skipPageHistoryRef = useRef(false);
  const backUiRef = useRef({ showAdd, menuOpen, detailEntry, managerCodeModal, productModalOpen, payInvoiceId, openingEditorOpen, accountEditorOpen });
  backUiRef.current = { showAdd, menuOpen, detailEntry, managerCodeModal, productModalOpen, payInvoiceId, openingEditorOpen, accountEditorOpen };
  useEffect(() => {
    if (!window.history.state?.hesabdarApp) window.history.pushState({ hesabdarApp: true, page: "home" }, "", window.location.href);
    const handleBack = () => {
      const ui = backUiRef.current;
      if (ui.managerCodeModal) setManagerCodeModal(false);
      else if (ui.payInvoiceId !== null) setPayInvoiceId(null);
      else if (ui.productModalOpen) setProductModalOpen(false);
      else if (ui.openingEditorOpen) setOpeningEditorOpen(false);
      else if (ui.accountEditorOpen) setAccountEditorOpen(false);
      else if (ui.detailEntry) setDetailEntry(null);
      else if (ui.showAdd) setShowAdd(false);
      else if (ui.menuOpen) setMenuOpen(false);
      else {
        const stack = pageHistoryRef.current;
        if (stack.length > 1) {
          stack.pop();
          skipPageHistoryRef.current = true;
          setPage(stack[stack.length - 1]);
        }
      }
      window.history.pushState({ hesabdarApp: true, page: pageHistoryRef.current[pageHistoryRef.current.length - 1] }, "", window.location.href);
    };
    window.addEventListener("popstate", handleBack);
    return () => window.removeEventListener("popstate", handleBack);
  }, []);
  useEffect(() => {
    if (skipPageHistoryRef.current) { skipPageHistoryRef.current = false; return; }
    const stack = pageHistoryRef.current;
    if (stack[stack.length - 1] !== page) {
      stack.push(page);
      window.history.pushState({ hesabdarApp: true, page }, "", window.location.href);
    }
  }, [page]);
  useEffect(() => {
    try {
      const saved = localStorage.getItem("hesabdar-theme");
      const savedScale = localStorage.getItem("hesabdar-font-scale");
      const savedNeon = localStorage.getItem("hesabdar-neon");
      const savedEntries = localStorage.getItem("hesabdar-entries");
      const savedProducts = localStorage.getItem("hesabdar-products");
      const savedNotify = localStorage.getItem("hesabdar-notify");
      const savedInvoices = localStorage.getItem("hesabdar-invoices");
      const savedOpeningBalances = localStorage.getItem("hesabdar-opening-balances");
      const savedPersonBalances = localStorage.getItem("hesabdar-person-balances");
      const savedPriceMode = localStorage.getItem("hesabdar-price-mode");
      const savedFont = localStorage.getItem("hesabdar-font");
      const savedSize = localStorage.getItem("hesabdar-font-size");
      const savedAppearance = localStorage.getItem("hesabdar-appearance");
      const savedManagerCodeHash = localStorage.getItem("hesabdar-manager-code-hash");
      if (savedManagerCodeHash) setManagerCodeHash(savedManagerCodeHash);
      if (saved && themes.some((t) => t.id === saved)) setTheme(saved);
      if (savedFont && fonts.some((f) => f.id === savedFont)) setFontId(savedFont);
      if (savedSize && ["normal", "large", "xlarge"].includes(savedSize)) setFontSize(savedSize);
      if (savedAppearance === "dark") setAppearance("dark");
      if (savedNeon !== null) setNeon(savedNeon === "1");
      if (savedEntries) {
        const restored = mergeLegacyDailySales(JSON.parse(savedEntries)) as Entry[];
        const saleTags = ["فروش نقدی", "فروش کارت‌خوان", "فروش نسیه"];
        setEntries(restored.map((entry) =>
          entry.kind === "out" && saleTags.includes(entry.tag)
            ? { ...entry, tag: "خرید کالا" }
            : entry,
        ));
      } else setEntries(mergeLegacyDailySales(initial));
      if (savedProducts)
        setProducts(
          (JSON.parse(savedProducts) as Product[]).map((p) => ({
            ...p,
            sellManual:
              p.sellManual ??
              ![
                "قفل کتابی ۹۰ میلی‌متری",
                "مغزی سیلندر ۷ سانت",
                "دستگیره درب",
                "لولا سه‌پارچه",
              ].includes(p.name),
          })),
        );
      if (savedPriceMode === "35" || savedPriceMode === "45") setPriceMode(savedPriceMode);
      if (savedNotify) setNotifyOrders(savedNotify === "1");
      if (savedInvoices) setInvoiceHistory(JSON.parse(savedInvoices));
      if (savedPersonBalances) {
        const values = {
          manager: 0,
          partner: 0,
          ...(JSON.parse(savedPersonBalances) as Partial<PersonBalances>),
        };
        setPersonBalances(values);
        setPersonBalanceDraft(values);
      }
      if (savedOpeningBalances) {
        const rawBalances = JSON.parse(savedOpeningBalances) as Record<string, number>;
        const parsed: AccountBalances = {
          ...emptyBalances,
          cash: Number(rawBalances.cash || 0),
          card: Number(rawBalances.card ?? rawBalances.cashbox ?? 0),
          transit: Number(rawBalances.transit || 0),
        };
        setOpeningBalances(parsed);
        setOpeningDraft({
          cash: String(parsed.cash),
          card: String(parsed.card),
          transit: String(parsed.transit),
        });
        setOpeningBalancesConfigured(true);
      }
    } catch {}
    finally { setStorageReady(true); }
  }, []);
  useEffect(() => {
    if (!storageReady) return;
    try {
      localStorage.setItem("hesabdar-theme", theme);
      localStorage.setItem("hesabdar-font", fontId);
      localStorage.setItem("hesabdar-font-size", fontSize);
      localStorage.setItem("hesabdar-font-scale", fontScale);
      localStorage.setItem("hesabdar-appearance", appearance);
      localStorage.setItem("hesabdar-neon", neon ? "1" : "0");
      localStorage.setItem("hesabdar-entries", JSON.stringify(entries));
      localStorage.setItem("hesabdar-products", JSON.stringify(products));
      localStorage.setItem("hesabdar-notify", notifyOrders ? "1" : "0");
      localStorage.setItem("hesabdar-sound-alerts", soundAlerts ? "1" : "0");
      localStorage.setItem("hesabdar-invoices", JSON.stringify(invoiceHistory));
      localStorage.setItem("hesabdar-person-balances", JSON.stringify(personBalances));
      if (managerCodeHash) localStorage.setItem("hesabdar-manager-code-hash", managerCodeHash);
      localStorage.setItem("hesabdar-price-mode", priceMode);
      if (openingBalancesConfigured)
        localStorage.setItem("hesabdar-opening-balances", JSON.stringify(openingBalances));
    } catch {}
  }, [
    theme,
    fontId,
    fontSize,
    fontScale,
    appearance,
    neon,
    entries,
    products,
    notifyOrders,
    soundAlerts,
    invoiceHistory,
    priceMode,
    openingBalances,
    openingBalancesConfigured,
    personBalances,
    managerCodeHash,
    storageReady,
  ]);

  useEffect(() => {
    if (!storageReady || !authUser?.id || !role) return;
    let alive = true;
    let localOnlyCount = 0;
    cloudLedgerReadyRef.current = false;
    (async () => {
      try {
        const token = authSessionRef.current?.access_token;
        if (!token) throw new Error("نشست کاربری معتبر نیست؛ دوباره وارد شو.");
        const result = await rpc("shop_panel_state_get_v2", {}, token);
        const remote = result?.state && typeof result.state === "object" ? result.state : {};
        const cloudEntries = Array.isArray(remote.entries) ? remote.entries : [];
        const cloudInvoices = Array.isArray(remote.invoices) ? remote.invoices : [];
        if (role === "manager") {
          const parsedEntries = JSON.parse(localStorage.getItem("hesabdar-entries") || "[]");
          const parsedInvoices = JSON.parse(localStorage.getItem("hesabdar-invoices") || "[]");
          const localEntries = Array.isArray(parsedEntries) ? parsedEntries : [];
          const localInvoices = Array.isArray(parsedInvoices) ? parsedInvoices : [];
          const localOpening = JSON.parse(localStorage.getItem("hesabdar-opening-balances") || "null");
          const localPeople = JSON.parse(localStorage.getItem("hesabdar-person-balances") || "{}");
          const backupKey = "hesabdar-local-ledger-backup-before-cloud-v1";
          if (!localStorage.getItem(backupKey)) {
            try {
              localStorage.setItem(backupKey, JSON.stringify({
                savedAt: new Date().toISOString(),
                entries: localEntries,
                invoices: localInvoices,
                openingBalances: localOpening,
                personBalances: localPeople,
              }));
            } catch { /* cloud state remains authoritative; never block its load on backup quota */ }
          }
          const cloudEntryIds = new Set(cloudEntries.map((x: any) => String(x.id)));
          const cloudInvoiceIds = new Set(cloudInvoices.map((x: any) => String(x.id)));
          localOnlyCount = localEntries.filter((x: any) => !cloudEntryIds.has(String(x.id))).length
            + localInvoices.filter((x: any) => !cloudInvoiceIds.has(String(x.id))).length;
        }
        if (!alive) return;
        cloudLedgerBaselineRef.current = {
          entries: cloudEntries,
          invoices: cloudInvoices,
          personAccountEvents: Array.isArray(remote.personAccountEvents) ? remote.personAccountEvents : [],
          openingBalances: remote.openingBalances ?? null,
          personBalances: remote.personBalances && typeof remote.personBalances === "object" ? remote.personBalances : {},
        };
        cloudLedgerRevisionRef.current = Number(result?.revision || 1);
        setEntries(cloudEntries);
        setInvoiceHistory(cloudInvoices);
        setPersonAccountEvents(Array.isArray(remote.personAccountEvents) ? remote.personAccountEvents : []);
        const opening = remote.openingBalances && typeof remote.openingBalances === "object"
          ? { ...emptyBalances, ...remote.openingBalances } : emptyBalances;
        setOpeningBalances(opening);
        setOpeningDraft({ cash: String(opening.cash || 0), card: String(opening.card || 0), transit: String(opening.transit || 0) });
        setOpeningBalancesConfigured(Boolean(remote.openingBalances));
        const people = remote.personBalances && typeof remote.personBalances === "object" ? remote.personBalances : {};
        const visiblePeople = { manager: Number(people.manager || 0), partner: Number(people.partner || 0) };
        setPersonBalances(visiblePeople);
        setPersonBalanceDraft(visiblePeople);
        cloudLedgerReadyRef.current = true;
        notify(localOnlyCount > 0
          ? `دفتر ابری وصل شد. ${fmt(localOnlyCount)} رکورد فقط-محلی در پشتیبان گوشی محفوظ ماند و خودکار وارد دفتر نشد تا سوابق حذف‌شده برنگردد.`
          : "دفتر حسابداری برنامه با دفتر ابری ربات تلگرام همگام شد.");
      } catch (e: any) {
        if (alive) notify(e?.message || "دریافت دفتر ابری انجام نشد؛ اطلاعات محلی دست‌نخورده باقی ماند.");
      }
    })();
    return () => { alive = false; cloudLedgerReadyRef.current = false; };
  }, [storageReady, authUser?.id, role]);

  useEffect(() => {
    if (!cloudLedgerReadyRef.current || role !== "manager" || !authUser?.id) return;
    if (cloudLedgerSaveTimerRef.current) clearTimeout(cloudLedgerSaveTimerRef.current);
    const baseline = cloudLedgerBaselineRef.current || {};
    const snapshot = {
      entries,
      invoices: invoiceHistory,
      personAccountEvents,
      openingBalances: openingBalancesConfigured ? openingBalances : null,
      personBalances: { ...(baseline.personBalances || {}), ...personBalances },
    };
    const saveNow = async () => {
      if (cloudLedgerSaveBusyRef.current) {
        cloudLedgerSaveTimerRef.current = setTimeout(saveNow, 300);
        return;
      }
      cloudLedgerSaveBusyRef.current = true;
      try {
        const token = authSessionRef.current?.access_token;
        if (!token) throw new Error("نشست کاربری منقضی شده است.");
        let result = await rpc("shop_panel_state_save_v2", {
          p_state: snapshot,
          p_expected_revision: cloudLedgerRevisionRef.current,
        }, token);
        if (result?.conflict) {
          const remote = result.state || {};
          const merged = mergeCloudLedger(cloudLedgerBaselineRef.current || {}, snapshot, remote);
          cloudLedgerBaselineRef.current = remote;
          cloudLedgerRevisionRef.current = Number(result.revision);
          setEntries(merged.state.entries || []);
          setInvoiceHistory(merged.state.invoices || []);
          setPersonAccountEvents(merged.state.personAccountEvents || []);
          const opening = merged.state.openingBalances && typeof merged.state.openingBalances === "object"
            ? { ...emptyBalances, ...merged.state.openingBalances } : emptyBalances;
          setOpeningBalances(opening);
          setOpeningDraft({ cash: String(opening.cash || 0), card: String(opening.card || 0), transit: String(opening.transit || 0) });
          setOpeningBalancesConfigured(Boolean(merged.state.openingBalances));
          const people = merged.state.personBalances || {};
          const visiblePeople = { manager: Number(people.manager || 0), partner: Number(people.partner || 0) };
          setPersonBalances(visiblePeople);
          setPersonBalanceDraft(visiblePeople);
          if (merged.conflicts > 0) notify("هم‌زمان با این گوشی، دفتر از ربات تغییر کرده بود؛ تغییرات هم‌پوشان با اولویت نسخه ابری حفظ شد. موارد دیگر دوباره همگام می‌شوند.");
          else notify("تغییر هم‌زمان دفتر تشخیص داده شد؛ اطلاعات دو طرف با هم ادغام شد.");
          return;
        }
        if (!result?.ok) throw new Error("ذخیره دفتر ابری از طرف سرور تأیید نشد.");
        cloudLedgerRevisionRef.current = Number(result.revision);
        cloudLedgerBaselineRef.current = snapshot;
      } catch (e: any) {
        notify(e?.message || "ذخیره دفتر ابری ناموفق بود؛ اطلاعات روی گوشی محفوظ است.");
      } finally {
        cloudLedgerSaveBusyRef.current = false;
      }
    };
    cloudLedgerSaveTimerRef.current = setTimeout(saveNow, 800);
    return () => { if (cloudLedgerSaveTimerRef.current) clearTimeout(cloudLedgerSaveTimerRef.current); };
  }, [entries, invoiceHistory, openingBalances, openingBalancesConfigured, personBalances, role, authUser?.id]);

  async function hashManagerCode(code: string) {
    const data = new TextEncoder().encode(code);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  function openManagerLogin() {
    setManagerCode("");
    setManagerCodeConfirm("");
    setManagerCodeMode(managerCodeHash ? "enter" : "setup");
    setManagerCodeModal(true);
  }
  async function submitManagerLogin() {
    if (!/^\d{4}$/.test(managerCode)) {
      notify("کد مدیر باید دقیقاً ۴ رقم باشد.");
      return;
    }
    if (managerCodeMode === "setup") {
      if (managerCode !== managerCodeConfirm || !/^\d{4}$/.test(managerCodeConfirm)) {
        notify("کد و تکرار کد یکسان نیست.");
        return;
      }
      const hash = await hashManagerCode(managerCode);
      setManagerCodeHash(hash);
      setRole("manager");
      setPage("home");
      setManagerCodeModal(false);
      notify("کد ۴ رقمی مدیر تنظیم شد.");
      return;
    }
    const hash = await hashManagerCode(managerCode);
    if (hash !== managerCodeHash) {
      notify("کد مدیر اشتباه است.");
      return;
    }
    setRole("manager");
    setPage("home");
    setManagerCodeModal(false);
  }
  const openAccountEditor = (_target: AccountSource | "all" = "all") => {
    // The combined balance tile always edits both balances together.
    setAccountEditorTarget("all");
    setAccountEditorDraft({ cash: String(accountBalances.cash), card: String(accountBalances.card), transit: String(accountBalances.transit) });
    setAccountEditorOpen(true);
  };
  const saveAccountEditor = () => {
    const toNumber = (value: string) => {
      const normalized = String(value ?? "")
        .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
        .replace(/[٬,،\s]/g, "");
      return Number(normalized);
    };
    const keys = accountEditorTarget === "all" ? (["card", "cash"] as AccountSource[]) : [accountEditorTarget];
    const nextOpening = { ...openingBalances };
    for (const key of keys) {
      const desired = toNumber(accountEditorDraft[key]);
      if (!Number.isFinite(desired) || desired < 0) { notify("مبلغ باید عدد معتبر و صفر یا بیشتر باشد."); return; }
      nextOpening[key] = desired - (accountBalances[key] - openingBalances[key]);
    }
    setOpeningBalances(nextOpening);
    setOpeningBalancesConfigured(true);
    setAccountEditorOpen(false);
    notify(accountEditorTarget === "all" ? "موجودی کارت و نقدی با موفقیت اصلاح شد." : accountEditorTarget === "card" ? "موجودی کارت فروشگاه اصلاح شد." : "موجودی نقدی اصلاح شد.");
  };
  const registerCreditCollection = (full = false) => {
    const n = full ? creditSales : Number(creditPaymentAmount.replaceAll(",", "").replaceAll("٬", ""));
    if (n <= 0 || n > creditSales) { notify("مبلغ وصول نسیه را بررسی کن."); return; }
    setEntries(v => [{ id: Date.now(), title: "وصول نسیه مشتری", detail: full ? "تسویه کامل مانده نسیه مشتریان" : "دریافت بخشی از نسیه مشتریان", amount: n, kind: "in", time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(new Date()), tag: "وصول نسیه", date: todayISO(), account: creditPaymentAccount }, ...v]);
    setCreditPaymentAmount(""); notify("وصول نسیه ثبت شد و مبلغ به حساب انتخاب‌شده اضافه شد.");
  };
  const registerSupplierPayment = (full = false) => {
    const n = full ? supplierDebt : Number(supplierPaymentAmount.replaceAll(",", "").replaceAll("٬", ""));
    if (n <= 0 || n > supplierDebt) { notify("مبلغ پرداخت بدهی را بررسی کن."); return; }
    setEntries(v => [{ id: Date.now(), title: "پرداخت بدهی فروشگاه", detail: full ? "تسویه کامل بدهی فروشندگان" : "پرداخت بخشی از بدهی فروشندگان", amount: n, kind: "out", time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(new Date()), tag: "پرداخت بدهی", date: todayISO(), account: supplierPaymentAccount }, ...v]);
    setSupplierPaymentAmount(""); notify("پرداخت بدهی ثبت شد و از حساب انتخاب‌شده کسر شد.");
  };
  const notify = (s: string) => {
    setToast(s);
    window.setTimeout(() => setToast(""), 2800);
  };
  const income = entries.filter((x) => x.kind === "in").reduce((s, x) => s + receivedEntryAmount(x), 0),
    outcome = entries.filter((x) => x.kind === "out").reduce((s, x) => s + x.amount, 0);
  const dashboardToday = todayISO();
  const dashboardMonth = dashboardToday.slice(0, 7);
  const dashboardTodayEntries = entries.filter((entry) => entry.date === dashboardToday);
  const dashboardMonthEntries = entries.filter((entry) => entry.date?.startsWith(dashboardMonth));
  const dashboardTodayIn = dashboardTodayEntries.filter((entry) => entry.kind === "in").reduce((sum, entry) => sum + receivedEntryAmount(entry), 0);
  const dashboardTodayOut = dashboardTodayEntries.filter((entry) => entry.kind === "out").reduce((sum, entry) => sum + entry.amount, 0);
  const dashboardMonthIn = dashboardMonthEntries.filter((entry) => entry.kind === "in").reduce((sum, entry) => sum + receivedEntryAmount(entry), 0);
  const dashboardMonthOut = dashboardMonthEntries.filter((entry) => entry.kind === "out").reduce((sum, entry) => sum + entry.amount, 0);
  const dashboardTodayNet = dashboardTodayIn - dashboardTodayOut;
  const dashboardMonthNet = dashboardMonthIn - dashboardMonthOut;
  const accountBalances: Record<AccountSource, number> = { ...openingBalances };
  entries.forEach((entry) => {
    if (!entry.account || isCreditSaleFaceEntry(entry)) return;
    const source = (entry.account as string) === "cashbox" ? "card" : entry.account;
    accountBalances[source] += entry.kind === "in" ? entry.amount : -entry.amount;
  });
  const supplierManualDebt = personAccountEvents.filter((e:any)=>e.person==="supplier"&&e.kind==="record").reduce((sum:number,r:any)=>sum+Number(r.amount||0),0);
  const supplierDebt = Math.max(
    0,
    invoiceHistory
      .filter((x) => x.type === "purchase")
      .reduce((sum, x) => sum + Math.max(0, x.total - x.paid), 0) +
      entries.filter((x) => x.tag === "خرید نسیه").reduce((sum, x) => sum + x.amount, 0) -
      entries.filter((x) => x.tag === "پرداخت بدهی").reduce((sum, x) => sum + x.amount, 0) +
      supplierManualDebt,
  );
  const creditSales = Math.max(
    0,
    invoiceHistory
      .filter((x) => x.type === "sale")
      .reduce((sum, x) => sum + Math.max(0, x.total - x.paid), 0) +
      legacyCreditEntriesTotal(entries, invoiceHistory) -
      entries.filter((x) => x.tag === "وصول نسیه").reduce((sum, x) => sum + x.amount, 0),
  );
  const dashboardOutOfStockProducts = products.filter((product) => Number(product.stock) <= 0);
  const dashboardLowStockProducts = products.filter((product) => Number(product.stock) > 0 && Number(product.stock) <= 2);
  const dashboardPendingOrders = webOrders.filter((order) => order.status === "pending");
  const dashboardPaymentChecks = webOrders.filter((order) => Boolean(order.paymentReportedAt) && !order.paymentVerifiedAt);
  const visibleProducts = products
    .filter((p) => selectedCategory === "همه دسته‌ها" || p.category === selectedCategory)
    .filter((p) =>
      p.name.toLocaleLowerCase("fa").includes(catalogSearch.trim().toLocaleLowerCase("fa")),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "fa"));
  const sellingPrice = (p: Product) => (p.sell > 0 ? p.sell : null);
  const filtered = useMemo(
    () => entries.filter((e) => (e.title + e.detail + e.tag).includes(search)),
    [entries, search],
  );
  useEffect(() => {
    if (!authReady || !authUser) return;
    let alive = true;
    let loading = false;
    const loadOrders = async (checkForNew = false) => {
      if (loading) return;
      loading = true;
      try {
        const token = authSessionRef.current?.access_token;
        if (!token) throw new Error("نشست مدیریت در دسترس نیست؛ یک‌بار خارج شو و دوباره وارد شو.");
        if (!cardDetailsLoaded) {
          try {
            const settings = await rest("/rest/v1/shop_settings?select=card_number,card_holder_name&id=eq.1", {}, token);
            if (alive && settings?.[0]) { setCardNumber(settings[0].card_number || ""); setCardHolderName(settings[0].card_holder_name || ""); }
            if (alive) setCardDetailsLoaded(true);
          } catch (e:any) { console.warn("payment settings load failed", e); }
        }

        // Load orders independently from customer profiles and product requests.
        // A failure in either secondary list must never hide the actual invoices.
        const rows = await rest(`/rest/v1/customer_orders?select=id,order_number,status,customer_id,customer_name,customer_phone,customer_city,customer_address,customer_note,deposit_amount,total_amount,manager_note,created_at,reviewed_at,customer_payment_reported_at,payment_verified_at,receipt_image_data&order=created_at.desc`, {}, token);
        const orderIds = (rows || []).map((o:any) => o.id).filter(Boolean);
        let itemRows: any[] = [];
        if (orderIds.length) {
          try {
            itemRows = await rest(`/rest/v1/customer_order_items?select=id,order_id,product_name_snapshot,quantity,unit_price&order_id=in.(${orderIds.join(",")})`, {}, token);
          } catch (itemError:any) {
            console.warn("order line items refresh failed", itemError);
          }
        }
        if (!alive) { loading = false; return; }
        const itemsByOrder = new Map<string, any[]>();
        for (const item of itemRows || []) {
          const list = itemsByOrder.get(item.order_id) || [];
          list.push(item);
          itemsByOrder.set(item.order_id, list);
        }
        const mapped = (rows || []).map((o:any)=>({
          id:o.id, orderNumber:Number(o.order_number || 0), customerId:o.customer_id,
          customerName:o.customer_name, phone:o.customer_phone, city:o.customer_city, address:o.customer_address, note:o.customer_note,
          total:Number(o.total_amount||0), deposit:Number(o.deposit_amount||0),
          createdAt:o.created_at, status:o.status, paymentReportedAt:o.customer_payment_reported_at, paymentVerifiedAt:o.payment_verified_at, receiptImageData:o.receipt_image_data,
          items:(itemsByOrder.get(o.id)||[]).map((i:any)=>({
            name:i.product_name_snapshot, qty:Number(i.quantity), unitPrice:Number(i.unit_price),
            lineTotal:Number(i.unit_price)*Number(i.quantity)
          }))
        }));
        const known = knownOrderIdsRef.current;
        if (checkForNew && known) {
          const fresh = mapped.filter((order:any) => !known.has(order.id) && order.status === "pending");
          fresh.forEach(async (order:any) => {
            const title = `سفارش آنلاین جدید · فاکتور ${order.orderNumber || "جدید"}`;
            const body = `${order.customerName} · ${fmt(order.total)} تومان`;
            // Always notify inside the app; browser notifications are opt-in.
            notify(`${title} از ${order.customerName}`);
            playOrderAlert();
            if (notifyOrders && "Notification" in window && Notification.permission === "granted") {
              const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.ready : null;
              if (registration?.showNotification) {
                void registration.showNotification(title, { body, tag: `customer-order-${order.id}`, icon: "/assets/icons/icon-192.png", badge: "/assets/icons/icon-192.png", data: { url: "/?page=webOrders" } });
              } else {
                new Notification(title, { body, tag: `customer-order-${order.id}` });
              }
            }
          });
        }
        const reportedNow = new Set<string>(mapped.filter((order:any) => order.paymentReportedAt).map((order:any) => String(order.id)));
        const previouslyReported = knownPaymentReportsRef.current;
        if (checkForNew && previouslyReported) {
          mapped.filter((order:any) => order.paymentReportedAt && !previouslyReported.has(order.id)).forEach(async (order:any) => {
            notify(`اعلام پرداخت مشتری · ${order.customerName} · فاکتور ${order.orderNumber}`);
            playOrderAlert();
            if (notifyOrders && "Notification" in window && Notification.permission === "granted") {
              const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.ready : null;
              const title = "مشتری پرداخت سفارش را اعلام کرد";
              const body = `${order.customerName} · فاکتور ${order.orderNumber} · ${fmt(order.total)} تومان`;
              if (registration?.showNotification) void registration.showNotification(title, { body, tag: `customer-payment-${order.id}`, icon: "/assets/icons/icon-192.png", badge: "/assets/icons/icon-192.png" });
              else new Notification(title, { body, tag: `customer-payment-${order.id}` });
            }
          });
        }
        knownPaymentReportsRef.current = reportedNow;
        knownOrderIdsRef.current = new Set<string>(mapped.map((order:any) => String(order.id)));
        setWebOrders(mapped);
        setWebOrdersError("");
      } catch (e:any) {
        if (alive) setWebOrdersError(e?.message || "دریافت سفارش‌های آنلاین انجام نشد.");
      }

      const token = authSessionRef.current?.access_token;
      if (token && alive) {
        try {
          const customers = await rest(`/rest/v1/customers?select=id,name,phone,city,address,last_order_at,created_at,is_active&is_active=eq.true&order=last_order_at.desc.nullslast`, {}, token);
          if (alive) setCloudCustomers(customers || []);
        } catch (e:any) { console.warn("customer list refresh failed", e); }
        try {
          const requests = await rest(`/rest/v1/customer_product_requests?select=id,customer_id,product_name,note,image_data,status,manager_note,created_at,reviewed_at&order=created_at.desc`, {}, token);
          if (alive) setCloudRequests(requests || []);
        } catch (e:any) { console.warn("customer request refresh failed", e); }
        if (requestChatOpen) {
          try {
            const messages = await rest(`/rest/v1/customer_product_request_messages?select=id,sender_role,message,created_at&request_id=eq.${requestChatOpen}&order=created_at.asc`, {}, token);
            if (alive) setRequestChatMessages(v => ({ ...v, [requestChatOpen]: messages || [] }));
          } catch (e:any) { console.warn("open request chat refresh failed", e); }
        }
      }
      try { setWebProductRequests(JSON.parse(localStorage.getItem("hesabdar-shop-product-requests") || "[]")); } catch { setWebProductRequests([]); }
      loading = false;
    };
    void loadOrders(false);
    const pollId = window.setInterval(() => { void loadOrders(true); }, 10000);
    return () => { alive = false; window.clearInterval(pollId); };
  }, [authReady, authUser, notifyOrders, ordersRefreshKey, cardDetailsLoaded, requestChatOpen]);
  const titles: Record<Page, string> = {
    home: "حسابدار ابزار",
    sales: "فروش کالا",
    returns: "مرجوعی کالا",
    saleDetails: "جزئیات کالاهای فروخته‌شده",
    purchases: "خرید کالا و فاکتورها",
    expenses: "هزینه‌ها و پرداخت‌ها",
    accounts: "حساب‌ها و اشخاص",
    peopleAccounts: "طلب و بدهی مدیر و شریک",
    debts: "بدهی فروشنده‌ها",
    rent: "کرایه مغازه",
    inventory: "انبار و موجودی کالا",
    webOrders: "سفارش‌های فروشگاه اینترنتی",
    missingOrders: "سفارشات ناموجود",
    reports: "گزارش‌های حسابداری",
    calendar: "تقویم و رویدادها",
    tina: "دستیار هوشمند تینا",
    settings: "تنظیمات و ظاهر برنامه",
  };
  function speakTina(text: string) {
    if (!voiceReplies || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "fa-IR";
    utterance.rate = 0.96;
    const persianVoice = window.speechSynthesis.getVoices().find((voice) => voice.lang.toLowerCase().startsWith("fa"));
    if (persianVoice) utterance.voice = persianVoice;
    window.speechSynthesis.speak(utterance);
  }

  function startTinaVoiceInput() {
    const browserWindow = window as any;
    const Recognition = browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError("تشخیص گفتار در این مرورگر پشتیبانی نمی‌شود. لطفاً از Chrome اندروید استفاده کن.");
      return;
    }
    try {
      speechRecognitionRef.current?.stop();
      const recognition = new Recognition();
      recognition.lang = "fa-IR";
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onstart = () => { setVoiceListening(true); setVoiceError(""); };
      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() || "";
        if (transcript) setMessage(transcript);
      };
      recognition.onerror = (event: any) => {
        setVoiceError(event?.error === "not-allowed" ? "دسترسی میکروفون داده نشده است." : "تشخیص صدا انجام نشد؛ دوباره امتحان کن.");
      };
      recognition.onend = () => setVoiceListening(false);
      speechRecognitionRef.current = recognition;
      recognition.start();
    } catch {
      setVoiceListening(false);
      setVoiceError("شروع میکروفون انجام نشد. مجوز میکروفون مرورگر را بررسی کن.");
    }
  }

  function stopTinaVoiceInput() {
    try { speechRecognitionRef.current?.stop(); } catch {}
    setVoiceListening(false);
  }

  async function sendChat() {
    if (!message.trim()) return;
    const m = message.trim();
    setMessage("");
    setChat((c) => [...c, { role: "user", text: m }]);
    if (/گزارش\s*(?:خرید(?:ها)?|خریدهای)\s*(?:این\s*)?(?:ماه|ماه\s*جاری)|گزارش\s*خرید\s*این\s*ماه/.test(m)) {
      const now = new Date();
      const jp = jalaliParts(now);
      const monthStart = jalaliToISO(`${jp.year}/${jp.month}/1`);
      const nextMonth = jp.month === 12 ? `${jp.year + 1}/1/1` : `${jp.year}/${jp.month + 1}/1`;
      const nextStart = jalaliToISO(nextMonth);
      const monthEndDate = new Date(`${nextStart}T12:00:00`);
      monthEndDate.setDate(monthEndDate.getDate() - 1);
      const monthEnd = localISO(monthEndDate);
      const rows = invoiceHistory.filter((invoice) => invoice.type === "purchase" && invoice.date >= monthStart && invoice.date <= monthEnd).sort((a, b) => a.date.localeCompare(b.date));
      const total = rows.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0);
      const paid = rows.reduce((sum, invoice) => sum + Number(invoice.paid || 0), 0);
      const remaining = rows.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.total || 0) - Number(invoice.paid || 0)), 0);
      const fmtDate = (value: string) => new Intl.DateTimeFormat("fa-IR-u-ca-persian", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${value}T12:00:00`));
      const report = rows.length ? "📋 گزارش خریدهای ماه جاری\n\n" + rows.map((invoice, index) => `${index + 1}. ${invoice.supplier || "فروشنده نامشخص"}\nتاریخ: ${fmtDate(invoice.date)}\nمبلغ فاکتور: ${fmt(invoice.total)} تومان\nپرداخت‌شده: ${fmt(invoice.paid)} تومان\nمانده: ${fmt(Math.max(0, invoice.total - invoice.paid))} تومان`).join("\n\n") + `\n\nجمع خریدها: ${fmt(total)} تومان\nجمع پرداختی: ${fmt(paid)} تومان\nمانده بدهی: ${fmt(remaining)} تومان` : "در ماه جاری فاکتور خریدی در دفتر ثبت نشده است."; 
      setChat(c => [...c, { role: "assistant", text: report }]);
      speakTina(report);
      return;
    }
    if (/گزارش\s*(کل\s*)?بدهی(?:‌ها|ها)?|گزارش\s*بدهی\s*فروشنده/.test(m)) {
      const records=personAccountEvents.filter((e:any)=>e.person==="supplier"&&e.kind==="record");
      const payments=personAccountEvents.filter((e:any)=>e.person==="supplier"&&e.kind==="payment");
      const names=[...new Set(records.map((e:any)=>String(e.counterparty||"").trim()).filter(Boolean))] as string[];
      const balances=names.map(name=>({name,balance:records.filter((r:any)=>String(r.counterparty||"").trim()===name).reduce((sum:number,r:any)=>sum+Math.max(0,Number(r.amount||0)-payments.filter((p:any)=>p.targetId===r.id).reduce((n:number,p:any)=>n+Number(p.amount||0),0)),0)}));
      const total=balances.reduce((n,x)=>n+x.balance,0);
      const report=balances.length ? "📋 گزارش کل بدهی فروشنده‌ها\n\n"+balances.map(x=>"• "+x.name+": "+fmt(x.balance)+" تومان").join("\n")+"\n\nجمع کل بدهی: "+fmt(total)+" تومان" : "هنوز بدهی فروشنده‌ای در دفتر ثبت نشده است.";
      setChat(c=>[...c,{role:"assistant",text:report}]);speakTina(report);return;
    }
    let drafts: AssistantDraft[] = [];
    const needsFinancialParsing = /(فروش|خرید|هزینه|پرداخت|دریافت|بدهی|طلب|مرجوع|موجودی|تسویه|فاکتور|نقدی|کارت.?خوان|کارت فروشگاه|پول داد|برداشت)/.test(m);
    const supplierPaymentIntent=/از\s+حساب\s+.{1,80}پرداخت/.test(m);
    if (needsFinancialParsing) {
      try {
        const result = await understandFinancialMessage({ data: { message: m, today: todayISO(), accessToken: authSessionRef.current?.access_token || "" } });
        if (result.ok) drafts = result.events;
      } catch {
        /* Fall back to the local parser for basic financial entries. */
      }
      if (!drafts.length && !supplierPaymentIntent) drafts = parseFinancialMessage(m);
    }
    setAssistantDrafts(drafts);
    let assistantText = "";
    if (supplierPaymentIntent && !drafts.some(d=>d.supplierAction==="payment")) {
      assistantText = "برای ثبت پرداخت از حساب فروشنده، نام دقیق فروشنده، مبلغ، تاریخ شمسی و اینکه از کارت فروشگاه بوده یا نقدی را مشخص کن. هنوز چیزی ثبت نشده است.";
    } else if (drafts.length) {
      assistantText = "این رویدادها را تشخیص دادم. قبل از تأیید، مبلغ، تاریخ و حساب هرکدام را بررسی کن؛ هنوز چیزی ثبت نشده است.";
    } else {
      try {
        const reply = await chatWithTina({ data: { message: m, today: todayISO(), accessToken: authSessionRef.current?.access_token || "" } });
        assistantText = reply.ok
          ? reply.text
          : reply.reason === "session"
            ? "نشست ورود معتبر نیست؛ یک‌بار خارج شو و دوباره وارد حساب شو. هیچ اطلاعاتی ثبت نشده."
            : reply.reason === "key"
              ? "کلید اتصال هوش مصنوعی روی سرور تنظیم نیست. هیچ اطلاعاتی ثبت نشده."
              : reply.reason === "gemini_overloaded"
                ? "سرویس هوش مصنوعی فعلاً شلوغ است؛ تینا دو بار با فاصله دوباره تلاش کرد اما پاسخ نگرفت. چند دقیقه بعد دوباره پیام بده؛ هیچ اطلاعاتی ثبت نشده."
                : reply.reason === "gemini_http"
                  ? `سرویس هوش مصنوعی خطای ${reply.status || "نامشخص"} برگرداند. هیچ اطلاعاتی ثبت نشده.`
                  : reply.reason === "gemini_empty"
                  ? "سرویس هوش مصنوعی پاسخ متنی برنگرداند. هیچ اطلاعاتی ثبت نشده."
                  : "ارتباط با سرویس هوش مصنوعی برقرار نشد. هیچ اطلاعاتی ثبت نشده.";
      } catch {
        assistantText = "ارتباط تینا با هوش مصنوعی قطع شد. دوباره امتحان کن؛ هیچ اطلاعاتی ثبت نشده.";
      }
    }
    setChat((c) => [...c, { role: "assistant", text: assistantText }]);
    speakTina(assistantText);
  }
  async function confirmAssistantEntries() {
    if (!assistantDrafts.length) return;
    const supplierDrafts=assistantDrafts.filter(d=>!!d.supplierAction);
    const normalDrafts=assistantDrafts.filter(d=>!d.supplierAction);
    if(supplierDrafts.some(d=>!d.supplierName?.trim()||!d.amount||!d.date)){notify("نام فروشنده، مبلغ و تاریخ را کامل کن.");return;}
    if(supplierDrafts.some(d=>d.supplierAction==="payment"&&d.account!=="card"&&d.account!=="cash")){notify("برای پرداخت بدهی فروشنده، کارت فروشگاه یا نقدی را مشخص کن.");return;}
    if (
      assistantDrafts.some(
        (draft) =>
          ["خرید کالا", "هزینه مغازه", "پرداخت بدهی"].includes(draft.tag) && !draft.account,
      )
    ) {
      notify("برای خرید یا پرداخت، منبع پرداخت را کارت فروشگاه یا نقدی انتخاب کن.");
      return;
    }
    if (assistantDrafts.some((draft) => draft.balanceAccount ? (draft.balanceSet === null || draft.balanceSet === undefined || draft.balanceSet < 0) : (!draft.amount || draft.amount < 0)) || assistantDrafts.some((draft) => !draft.date)) {
      notify("مبلغ/موجودی و تاریخ هر مورد را بررسی کن.");
      return;
    }
    const returnDrafts = assistantDrafts.filter((draft) => draft.tag === "مرجوعی فروش");
    const stockDrafts = assistantDrafts.filter((draft) => !!draft.productName || !!draft.quantity);
    if (stockDrafts.some((draft) => !draft.productName?.trim() || !draft.quantity || draft.quantity < 1 || !Number.isInteger(draft.quantity))) {
      notify("برای تغییر موجودی، نام دقیق کالا و تعداد صحیح باید مشخص باشد.");
      return;
    }
    if (returnDrafts.some((draft) => !draft.account)) {
      notify("برای مرجوعی، حساب بازپرداخت باید مشخص باشد.");
      return;
    }
    const unresolvedStock = stockDrafts.find((draft) => !products.some((p) => p.name.trim() === draft.productName?.trim()));
    if (unresolvedStock) {
      notify(`کالای «${unresolvedStock.productName || "نامشخص"}» در انبار پیدا نشد؛ ابتدا نام کالا را در کاتالوگ بررسی کن.`);
      return;
    }
    const stockPlan = new Map<number, number>();
    for (const draft of stockDrafts) {
      const product = products.find((p) => p.name.trim() === draft.productName?.trim())!;
      const delta = draft.tag === "مرجوعی فروش" || draft.tag === "خرید کالا" ? Number(draft.quantity) :
        ["فروش نقدی", "فروش کارت‌خوان", "فروش نسیه"].includes(draft.tag) ? -Number(draft.quantity) : 0;
      if (delta) stockPlan.set(product.id, (stockPlan.get(product.id) || 0) + delta);
    }
    const insufficient = products.find((p) => p.stock + (stockPlan.get(p.id) || 0) < 0);
    if (insufficient) {
      notify(`موجودی «${insufficient.name}» کافی نیست؛ موجودی فعلی ${fmt(insufficient.stock)} عدد است.`);
      return;
    }
    const supplierEvents:any[]=[];
    const supplierPaymentRows:Entry[]=[];
    for(const draft of supplierDrafts){
      const name=String(draft.supplierName||"").trim();
      if(draft.supplierAction==="record"){
        supplierEvents.push({id:"sup-"+Date.now()+"-"+Math.random().toString(36).slice(2,8),person:"supplier",kind:"record",direction:"debt",counterparty:name,amount:Math.round(draft.amount),date:draft.date,note:draft.note||draft.detail||"",createdAt:new Date().toISOString()});
      }else{
        const open=personAccountEvents.filter((r:any)=>r.person==="supplier"&&r.kind==="record"&&String(r.counterparty||"").trim().toLowerCase()===name.toLowerCase()).map((r:any)=>{
          const paid=personAccountEvents.filter((p:any)=>p.person==="supplier"&&p.kind==="payment"&&p.targetId===r.id).reduce((n:number,p:any)=>n+Number(p.amount||0),0);
          return {record:r,remaining:Math.max(0,Number(r.amount||0)-paid)};
        }).filter((x:any)=>x.remaining>0);
        const target=draft.supplierTargetId?open.find((x:any)=>String(x.record.id)===String(draft.supplierTargetId)):open.length===1?open[0]:null;
        if(!target){notify(open.length>1?"برای این فروشنده چند مانده باز وجود دارد؛ مشخص کن پرداخت مربوط به کدام فاکتور است.":"برای این فروشنده مانده باز پیدا نشد؛ ابتدا مانده حسابش را ثبت کن.");return;}
        if(draft.amount>target.remaining){notify("مبلغ پرداخت از مانده حساب فروشنده بیشتر است.");return;}
        const paymentId="sup-pay-"+Date.now()+"-"+Math.random().toString(36).slice(2,8);
        supplierEvents.push({id:paymentId,person:"supplier",kind:"payment",targetId:target.record.id,amount:Math.round(draft.amount),date:draft.date,account:draft.account,note:draft.note||draft.detail||"",createdAt:new Date().toISOString()});
        supplierPaymentRows.push({id:Date.now()+supplierPaymentRows.length,title:"پرداخت بدهی فروشنده "+name,detail:draft.note||draft.detail||"پرداخت بابت حساب فروشنده",amount:Math.round(draft.amount),kind:"out",tag:"پرداخت بدهی",date:draft.date,account:draft.account||undefined,time:new Intl.DateTimeFormat("fa-IR",{hour:"2-digit",minute:"2-digit"}).format(new Date())});
      }
    }
    const now = Date.now();
    const balanceDrafts = normalDrafts.filter((draft) => draft.balanceAccount && draft.balanceSet !== null && draft.balanceSet !== undefined);
    const rows: Entry[] = [...supplierPaymentRows,...normalDrafts
      .filter((draft) => !(draft.balanceAccount && draft.balanceSet !== null && draft.balanceSet !== undefined))
      .map((draft,index) => ({
        ...((({ balanceTarget, balanceDelta, balanceAccount, balanceSet, ...rest }) => rest)(draft)),
        account: draft.account ?? undefined,
        id: now + index,
        time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(new Date()),
      }))];
    const cloudRows = rows.filter((row) => row.account === "cash" || row.account === "card");
    if (cloudRows.length) {
      try {
        const token = authSessionRef.current?.access_token;
        if (!token) throw new Error("نشست مدیریت منقضی شده است؛ دوباره وارد شو.");
        await rpc("post_assistant_financial_events", {
          p_events: cloudRows.map((row) => ({
            amount: Math.round(row.amount), kind: row.kind, tag: row.tag, date: row.date,
            account: row.account, description: [row.title, row.detail].filter(Boolean).join(" · "),
            idempotency_key: crypto.randomUUID(),
          })),
        }, token);
      } catch (error: any) {
        notify(error?.message || "ثبت دفتر مالی در سرور انجام نشد؛ هیچ تغییری در برنامه اعمال نشد.");
        return;
      }
    }
    if (balanceDrafts.length) {
      setOpeningBalances((current) => {
        const next = { ...current };
        for (const draft of balanceDrafts) {
          const key = draft.balanceAccount as AccountSource;
          const desired = Number(draft.balanceSet);
          if (Number.isFinite(desired) && desired >= 0) {
            next[key] = current[key] + (desired - accountBalances[key]);
          }
        }
        return next;
      });
      setOpeningBalancesConfigured(true);
    }
    if (stockPlan.size) {
      setProducts((current) => current.map((product) => {
        const delta = stockPlan.get(product.id) || 0;
        return delta ? { ...product, stock: product.stock + delta } : product;
      }));
    }
    setEntries((v) => [...rows, ...v]);
    if(supplierEvents.length) setPersonAccountEvents(v=>[...supplierEvents,...v]);
    setPersonBalances((current) =>
      assistantDrafts.reduce(
        (next, draft) => {
          if (draft.balanceTarget && draft.balanceDelta)
            next[draft.balanceTarget] += draft.balanceDelta;
          return next;
        },
        { ...current },
      ),
    );
    setPersonBalanceDraft((current) =>
      assistantDrafts.reduce(
        (next, draft) => {
          if (draft.balanceTarget && draft.balanceDelta)
            next[draft.balanceTarget] += draft.balanceDelta;
          return next;
        },
        { ...current },
      ),
    );
    setChat((c) => [
      ...c,
      {
        role: "assistant",
        text: `${rows.length ? `${rows.length} رویداد` : ""}${supplierEvents.length ? `${rows.length ? " و " : ""}${supplierEvents.length} رویداد دفتر بدهی فروشنده‌ها` : ""}${balanceDrafts.length ? `${rows.length || supplierEvents.length ? " و " : ""}${balanceDrafts.length} موجودی حساب` : ""} با تأیید تو ثبت شد؛ مانده حساب‌ها به‌روزرسانی شد${returnDrafts.length ? " و کالای مرجوعی به موجودی انبار برگشت" : ""}.`,
      },
    ]);
    setAssistantDrafts([]);
    notify("رویدادهای تأییدشده ثبت شدند.");
  }
  function addEntry() {
    const n = Number(amount.replaceAll(",", "").replaceAll("٬", ""));
    if (!title.trim() || !n) {
      notify("عنوان و مبلغ را کامل کن");
      return;
    }
    if (activityTag === "مرجوعی فروش") {
      const product = products.find((p) => p.id === Number(returnProductId));
      const qty = Math.max(1, Number(returnQty) || 1);
      if (!product) {
        notify("کالای مرجوعی را انتخاب کن");
        return;
      }
      if (editingId) {
        notify("برای جلوگیری از دوباره‌شماری موجودی، مرجوعی ثبت‌شده را حذف و دوباره ثبت کن.");
        return;
      }
      setProducts((v) => v.map((p) => p.id === product.id ? { ...p, stock: p.stock + qty } : p));
      setEntries((v) => [{
        id: Date.now(), title: `مرجوعی ${product.name}`,
        detail: `${qty} عدد کالا برگشت به انبار شد. مبلغ ${fmt(n)} تومان به مشتری از ${accountSource === "cash" ? "موجودی نقدی" : "کارت فروشگاه"} پرداخت شد. ${activityDetail.trim()}`,
        amount: n, kind: "out", time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(new Date()),
        tag: "مرجوعی فروش", date: activityDate, account: accountSource,
      }, ...v]);
      notify(`مرجوعی ثبت شد؛ ${qty} عدد به موجودی انبار برگشت.`);
      setShowAdd(false); setEditingId(null); setTitle(""); setAmount(""); setActivityDetail(""); setReturnProductId(""); setReturnQty("1");
      return;
    }
    const incomingTags = ["فروش کارت‌خوان", "فروش نقدی", "فروش نسیه", "وصول نسیه", "سایر دریافت‌ها", "واریز به حساب"];
    const resolvedKind: Entry["kind"] = incomingTags.includes(activityTag) ? "in" : "out";
    if (activityTag === "فروش نسیه" && !editingId) {
      const paid = Number(creditSalePaid.replaceAll(",", "").replaceAll("٬", "")) || 0;
      if (paid < 0 || paid > n) {
        notify("مبلغ پرداخت‌شده باید بین صفر و مبلغ کل فروش باشد.");
        return;
      }
      const now = Date.now();
      const saleRecord: InvoiceRecord = {
        id: now,
        type: "sale",
        supplier: title.trim(),
        date: activityDate,
        total: n,
        paid,
        lines: [],
        payments: paid > 0 ? [{
          id: now + 2,
          amount: paid,
          account: accountSource,
          date: activityDate,
        }] : [],
      };
      setInvoiceHistory((v) => [saleRecord, ...v]);
      if (paid > 0) {
        setEntries((v) => [{
          id: now + 3,
          title: `دریافت اولیه فروش نسیه · ${title.trim()}`,
          detail: `پرداخت هنگام ثبت فروش به مبلغ کل ${fmt(n)} تومان · ${activityDetail.trim()}`,
          amount: paid,
          kind: "in",
          time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(new Date()),
          tag: "دریافت اولیه فروش نسیه",
          date: activityDate,
          account: accountSource,
        }, ...v]);
      }
      notify(`فروش نسیه ثبت شد؛ مبلغ کل ${fmt(n)}، پرداخت ${fmt(paid)} و مانده ${fmt(n - paid)} تومان.`);
      setShowAdd(false);
      setEditingId(null);
      setTitle("");
      setAmount("");
      setCreditSalePaid("0");
      setActivityDetail("");
      return;
    }
    if (editingId) {
      setEntries((v) =>
        v.map((e) =>
          e.id === editingId
            ? {
                ...e,
                title: title.trim(),
                detail: activityDetail.trim() || e.detail,
                amount: n,
                kind: resolvedKind,
                date: activityDate,
                tag: activityTag,
                account: ["فروش نسیه", "خرید نسیه"].includes(activityTag)
                  ? undefined
                  : accountSource,
              }
            : e,
        ),
      );
      notify("ویرایش تراکنش ذخیره شد.");
    } else {
      setEntries((v) => [
        {
          id: Date.now(),
          title: title.trim(),
          detail: activityDetail.trim() || "بدون توضیحات تکمیلی",
          amount: n,
          kind: resolvedKind,
          time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(
            new Date(),
          ),
          tag: activityTag,
          date: activityDate,
          account: ["فروش نسیه", "خرید نسیه"].includes(activityTag) ? undefined : accountSource,
        },
        ...v,
      ]);
      notify("تراکنش با جزئیات ثبت شد.");
    }
    setShowAdd(false);
    setEditingId(null);
    setTitle("");
    setAmount("");
    setActivityDetail("");
  }
  function editEntry(e: Entry) {
    setEditingId(e.id);
    setTitle(e.title);
    setAmount(String(e.amount));
    setKind(e.kind);
    setActivityTag(e.tag);
    setActivityDetail(e.detail);
    setActivityDate(e.date);
    setAccountSource((e.account as string) === "cashbox" ? "card" : e.account || "card");
    setShowAdd(true);
  }
  function deleteEntry(e: Entry) {
    if (!window.confirm(`این مورد حذف شود؟\n${e.title} · ${fmt(e.amount)} تومان`)) return;
    setEntries((v) => v.filter((item) => item.id !== e.id));
    notify("مورد حذف شد.");
  }
  function deleteInvoice(record: InvoiceRecord) {
    if (!window.confirm(`فاکتور «${record.supplier || (record.type === "purchase" ? "خرید" : "فروش")}» حذف شود؟`)) return;
    setInvoiceHistory((v) => v.filter((item) => item.id !== record.id));
    setProducts((v) => {
      const next = [...v];
      for (const line of record.lines) {
        const index = next.findIndex((p) => p.name.trim() === line.name.trim());
        if (index < 0) continue;
        next[index] = { ...next[index], stock: Math.max(0, next[index].stock + (record.type === "purchase" ? -line.qty : line.qty)) };
      }
      return next;
    });
    setEntries((v) => v.filter((e) => !e.detail.includes(`فاکتور #${record.id}`)));
    notify("فاکتور و اثر موجودی آن حذف شد.");
  }

  function importLegacyDailySales() {
    const rows = [
      [1, "1405/08/13", 3180000, "کارت‌خوان"],
      [2, "1405/08/14", 648000, "کارت‌خوان"],
      [3, "1405/08/15", 2245000, "کارت‌خوان"],
      [4, "1405/08/16", 2153000, "نقدی"],
      [5, "1405/08/16", 4590000, "کارت‌خوان"],
      [6, "1405/08/17", 85000, "نقدی"],
      [7, "1405/08/17", 1129000, "کارت‌خوان"],
      [8, "1405/08/18", 300000, "نقدی"],
      [9, "1405/08/18", 1212000, "کارت‌خوان"],
      [22, "1405/08/19", 10253000, "کارت‌خوان"],
      [44, "1405/08/20", 3612000, "کارت‌خوان"],
      [45, "1405/08/20", 40000, "نقدی"],
      [49, "1405/08/21", 3903000, "کارت‌خوان"],
      [50, "1405/08/22", 462000, "کارت‌خوان"],
      [57, "1405/08/23", 2459000, "کارت‌خوان"],
      [73, "1405/08/24", 230000, "نقدی"],
      [75, "1405/08/24", 2396000, "کارت‌خوان"],
      [76, "1405/08/25", 6072000, "کارت‌خوان"],
      [77, "1405/08/26", 2831000, "کارت‌خوان"],
      [78, "1405/08/27", 2421000, "کارت‌خوان"],
      [85, "1405/08/28", 4315000, "کارت‌خوان"],
      [86, "1405/08/29", 2415000, "کارت‌خوان"],
      [87, "1405/08/29", 25000, "نقدی"],
    ] as const;
    const normalized = entries.map((e) => {
      const m = e.detail.match(/^انتقال از حسابیار ابزار · شناسه (\d+)$/);
      const row = m
        ? rows.find((r) => r[0] === Number(m[1]))
        : rows.find((r) => e.id === 900000 + r[0]);
      if (!row) return e;
      return {
        ...e,
        title: `فروش ${row[3]}`,
        detail: "",
        amount: row[2],
        kind: "in" as const,
        tag: row[3] === "نقدی" ? "فروش نقدی" : "فروش کارت‌خوان",
        date: jalaliToISO(row[1]),
        account: (row[3] === "نقدی" ? "cash" : "card") as AccountSource,
      };
    });
    const knownIds = new Set(normalized.map((e) => e.id));
    const fresh = rows
      .filter((r) => !knownIds.has(900000 + r[0]))
      .map((r) => ({
        id: 900000 + r[0],
        title: `فروش ${r[3]}`,
        detail: "",
        amount: r[2],
        kind: "in" as const,
        time: "",
        tag: r[3] === "نقدی" ? "فروش نقدی" : "فروش کارت‌خوان",
        date: jalaliToISO(r[1]),
        account: (r[3] === "نقدی" ? "cash" : "card") as AccountSource,
      }));
    setEntries([...fresh, ...normalized]);
    notify(
      fresh.length
        ? `${fmt(fresh.length)} فروش ثبت شد.`
        : "سوابق روزانه بررسی شد؛ اطلاعات بدون تکرار نگه داشته شد.",
    );
  }
  function playOrderAlert(force = false) {
    if ((!soundAlerts && !force) || typeof window === "undefined") return;
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      const context = new AudioContextClass();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, context.currentTime);
      oscillator.frequency.setValueAtTime(1046, context.currentTime + 0.16);
      oscillator.frequency.setValueAtTime(880, context.currentTime + 0.32);
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.16, context.currentTime + 0.035);
      gain.gain.setValueAtTime(0.16, context.currentTime + 0.34);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.58);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.start(); oscillator.stop(context.currentTime + 0.6);
      oscillator.onended = () => { void context.close(); };
    } catch (error) { console.warn("order alert sound unavailable", error); }
  }
  function toggleSoundAlerts() {
    const next = !soundAlerts; setSoundAlerts(next);
    try { localStorage.setItem("hesabdar-sound-alerts", next ? "1" : "0"); } catch {}
    if (next) playOrderAlert(true);
    notify(next ? "هشدار صوتی سفارش‌ها فعال شد." : "هشدار صوتی خاموش شد.");
  }
  async function reviewMissingRequest(req: any, decision: "approved" | "rejected") {
    const token = authSessionRef.current?.access_token;
    if (!token) { notify("نشست مدیریت در دسترس نیست؛ دوباره وارد شو."); return; }
    const label = decision === "approved" ? "تأیید" : "رد";
    if (!window.confirm(label + " درخواست کالای «" + req.product_name + "» انجام شود؟")) return;
    try {
      await rest("/rest/v1/customer_product_requests?id=eq." + encodeURIComponent(req.id), { method: "PATCH", body: JSON.stringify({ status: decision, reviewed_at: new Date().toISOString() }) }, token);
      setCloudRequests(rows => rows.map((row: any) => row.id === req.id ? { ...row, status: decision, reviewed_at: new Date().toISOString() } : row));
      notify(decision === "approved" ? "درخواست کالا تأیید شد؛ نتیجه در لینک مشتری نمایش داده می‌شود." : "درخواست کالا رد شد؛ نتیجه در لینک مشتری نمایش داده می‌شود.");
    } catch (error: any) { notify(error?.message || "ثبت نتیجه درخواست انجام نشد."); }
  }
  async function toggleOrderNotifications() {
    if (!notifyOrders && "Notification" in window) {
      if ("serviceWorker" in navigator) await navigator.serviceWorker.register("/sw.js");
      const p = await Notification.requestPermission();
      if (p !== "granted") {
        notify("اجازه اعلان داده نشد؛ از تنظیمات برنامه در گوشی، اعلان‌ها را مجاز کن.");
        return;
      }
    }
    setNotifyOrders((v) => !v);
    notify(
      !notifyOrders
        ? "اجازه اعلان این برنامه فعال شد؛ اعلان سفارش‌ها هنگام فعال بودن برنامه نمایش داده می‌شود."
        : "اعلان سفارش خاموش شد.",
    );
  }
  async function saveDiscount(discountOverride?: number) {
    const rawDiscount = Number(discountOverride ?? discountValue);
    if (discountOverride === undefined && (!Number.isFinite(rawDiscount) || rawDiscount < 1 || rawDiscount > 100)) {
      notify("درصد تخفیف باید بین ۱ تا ۱۰۰ باشد.");
      return;
    }
    const discount = discountOverride === 0 ? 0 : Math.max(1, Math.min(100, rawDiscount || 0));
    if (discount > 0 && (!discountUntil || !Number.isFinite(discountExpiryMs(discountUntil)) || discountExpiryMs(discountUntil) <= Date.now())) {
      notify("تاریخ پایان تخفیف باید امروز یا یک روز آینده باشد.");
      return;
    }
    const targets = products.filter((p) => selectedDiscountIds.length
      ? selectedDiscountIds.includes(p.id)
      : discountProduct !== null ? p.id === discountProduct
      : !!discountCategory && p.category === discountCategory);
    if (!targets.length) { notify("محصولی برای اعمال تخفیف انتخاب نشده است."); return; }
    const token = authSessionRef.current?.access_token;
    if (!token || !cloudProductsLoadedRef.current) { notify("اتصال پنل آماده نیست؛ دوباره وارد شو و چند لحظه بعد تلاش کن."); return; }
    try {
      const ids = targets.map(p => p.id);
      const updated = await rest(`/rest/v1/products?legacy_id=in.(${ids.join(",")})`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ discount_percent: discount, discount_until: discount ? discountUntil : null }),
      }, token);
      if (!Array.isArray(updated) || updated.length !== targets.length) {
        throw new Error("تعداد محصولات به‌روزشده با انتخاب‌ها مطابقت ندارد؛ تغییرات محلی اعمال نشد.");
      }
      const targetSet = new Set(ids);
      setProducts(current => current.map(p => targetSet.has(p.id)
        ? { ...p, discount, discountUntil: discount ? discountUntil : "" }
        : p));
      setDiscountProduct(null);
      setDiscountCategory("");
      setSelectedDiscountIds([]);
      notify(discount ? `تخفیف ${targets.length} محصول در فروشگاه مشتریان ذخیره شد.` : `تخفیف ${targets.length} محصول حذف شد.`);
    } catch (e: any) {
      notify(`ذخیره تخفیف انجام نشد: ${e?.message || "خطای نامشخص"}`);
    }
  }
  function editInvoiceRecord(r: InvoiceRecord) {
    setEditingInvoiceId(r.id);
    setInvoiceType(r.type);
    setInvoiceSupplier(r.supplier);
    setInvoiceDate(r.date);
    setInvoicePaid(String(r.paid));
    setInvoiceLines(r.lines);
    setInvoice(new File([], "ویرایش فاکتور"));
    setInvoicePreview("");
    setInvoiceReady(false);
    setPage(r.type === "purchase" ? "purchases" : "sales");
  }
  function openProduct(p?: Product) {
    setProductModalOpen(true);
    setProductEdit(p || null);
    setProductName(p?.name || "");
    setProductCategory(p?.category || "قفل");
    setProductStock(String(p?.stock || 0));
    setProductBuy(String(p?.buy || 0));
    setProductSell(p?.sellManual ? String(p.sell) : "");
    setProductImage(p?.imageUrl || null);
  }
  async function saveProduct() {
    if (!productName.trim()) { notify("نام محصول را وارد کن"); return; }
    const token = authSessionRef.current?.access_token;
    if (!token || !cloudProductsLoadedRef.current) { notify("اتصال حساب مدیر/همکار هنوز آماده نیست. دوباره وارد حساب شو و چند ثانیه بعد ذخیره کن."); return; }
    try {
      let imageUrl = role === "partner" && productEdit ? productEdit.imageUrl || null : productImage;
      let imageWarning = "";
      // A failed image upload must not block saving the product's name, stock, and prices.
      if (imageUrl?.startsWith("data:")) {
        try {
          imageUrl = await uploadLocalProductImage(imageUrl, token);
        } catch (imageError: any) {
          imageUrl = productEdit?.imageUrl && !productEdit.imageUrl.startsWith("data:")
            ? productEdit.imageUrl
            : null;
          imageWarning = imageError?.message || "بارگذاری عکس ناموفق بود";
          console.warn("product image upload failed; saving product without new image", imageError);
        }
      }
      const p: Product = {
        id: productEdit?.id || Date.now(),
        name: role === "partner" && productEdit ? productEdit.name : productName.trim(),
        category: role === "partner" && productEdit ? productEdit.category : productCategory,
        stock: role === "partner" && productEdit ? productEdit.stock : Number(productStock) || 0,
        buy: role === "partner" && productEdit ? productEdit.buy : Number(productBuy) || 0,
        sell: Number(productSell) || 0, sellManual: Number(productSell) > 0,
        discount: productEdit?.discount || 0, discountUntil: productEdit?.discountUntil || "", imageUrl,
      };
      const saved = await syncProductRows([p], token);
      setProducts(v => productEdit ? v.map(x => x.id === p.id ? { ...x, ...saved[0] } : x) : [saved[0], ...v]);
      setProductEdit(null); setProductModalOpen(false); setProductImage(null);
      notify(imageWarning
        ? "محصول ذخیره شد؛ اما عکس بارگذاری نشد. بعداً می‌توانی عکس را جداگانه اضافه کنی. علت: " + imageWarning
        : "محصول با موفقیت در سرور ذخیره شد و در پنل شریک و کاتالوگ مشتریان همگام می‌شود.");
    } catch (e: any) {
      notify(`ذخیره انجام نشد؛ اطلاعات فرم حفظ شد. علت: ${e?.message || "خطای نامشخص"}`);
    }
  }
  function deleteProduct() {
    if (!productEdit) return;
    if (!window.confirm(`محصول «${productEdit.name}» حذف شود؟`)) return;
    setProducts((v) => v.filter((p) => p.id !== productEdit.id));
    setProductModalOpen(false);
    setProductEdit(null);
    notify("محصول حذف شد.");
  }
  function addInvoiceLine() {
    setInvoiceLines((v) => [
      ...v,
      { id: Date.now(), name: "", category: "قفل", qty: 1, unitPrice: 0 },
    ]);
  }
  function approveInvoice(typeOverride?: "purchase" | "sale") {
    const finalInvoiceType = typeOverride || invoiceType;
    const lines = invoiceLines.filter((l) => l.name.trim() && l.qty > 0);
    if (!invoice || !lines.length) {
      notify("فاکتور و حداقل یک قلم کالا لازم است");
      return;
    }
    if (finalInvoiceType === "purchase" && !invoiceSupplier.trim()) {
      notify("نام فروشنده را در بخش مشخصات فاکتور وارد کن");
      return;
    }
    const total = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
    const cardPaid = Math.max(0, Number(invoicePaid) || 0);
    const cashPaid = Math.max(0, Number(invoiceCashPaid) || 0);
    const paid = cardPaid + cashPaid;
    if (paid > total) {
      notify("جمع پرداخت نقدی و کارت نباید از مبلغ کل فاکتور بیشتر شود.");
      return;
    }
    const id = editingInvoiceId || Date.now();
    const oldRecord = editingInvoiceId
      ? invoiceHistory.find((x) => x.id === editingInvoiceId)
      : undefined;
    const payments =
      oldRecord?.payments ||
      (paid > 0
        ? [
            ...(cardPaid > 0 ? [{ id: Date.now() + 1, amount: cardPaid, account: "card" as AccountSource, date: invoiceDate }] : []),
            ...(cashPaid > 0 ? [{ id: Date.now() + 2, amount: cashPaid, account: "cash" as AccountSource, date: invoiceDate }] : []),
          ]
        : []);
    const record: InvoiceRecord = {
      id,
      type: finalInvoiceType,
      supplier: invoiceSupplier,
      date: invoiceDate,
      paid: payments.reduce((sum, item) => sum + item.amount, 0),
      total,
      lines,
      payments,
    };
    setInvoiceHistory((v) =>
      editingInvoiceId ? v.map((x) => (x.id === id ? record : x)) : [record, ...v],
    );
    setProducts((v) => {
      const next = [...v];
      if (editingInvoiceId && oldRecord)
        for (const line of oldRecord.lines) {
          const oldIndex = next.findIndex((p) => p.name.trim() === line.name.trim());
          if (oldIndex >= 0)
            next[oldIndex] = {
              ...next[oldIndex],
              stock: Math.max(
                0,
                next[oldIndex].stock + (oldRecord.type === "purchase" ? -line.qty : line.qty),
              ),
            };
        }
      for (const line of lines) {
        const index = next.findIndex((p) => p.name.trim() === line.name.trim());
        if (finalInvoiceType === "purchase") {
          if (index >= 0)
            next[index] = {
              ...next[index],
              stock: next[index].stock + line.qty,
              ...(line.unitPrice > 0 ? { buy: line.unitPrice } : {}),
              ...(next[index].sellManual ? {} : { sell: 0 }),
            };
          else
            next.unshift({
              id: Date.now() + line.id,
              name: line.name,
              category: line.category,
              stock: line.qty,
              buy: line.unitPrice,
              sell: 0,
              sellManual: false,
              discount: 0,
              discountUntil: "",
            });
        } else if (index >= 0)
          next[index] = { ...next[index], stock: Math.max(0, next[index].stock - line.qty) };
      }
      return next;
    });
    if (!editingInvoiceId && paid > 0)
      setEntries((v) => [
        ...payments.map((payment, index) => ({
          id: Date.now() + 10 + index,
          title: `${finalInvoiceType === "purchase" ? "پرداخت" : "دریافت"} فاکتور ${invoiceSupplier || (finalInvoiceType === "purchase" ? "خرید" : "فروش")}`,
          detail: `فاکتور #${id} · پرداخت ${payment.account === "cash" ? "نقدی" : "کارت فروشگاه"} · مانده ${fmt(total - paid)}`,
          amount: payment.amount,
          kind: finalInvoiceType === "purchase" ? "out" as const : "in" as const,
          time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(new Date()),
          tag: finalInvoiceType === "purchase" ? "پرداخت خرید" : "دریافت فروش",
          date: invoiceDate,
          account: payment.account,
        })),
        ...v,
      ]);
    setEditingInvoiceId(null);
    setInvoiceReady(true);
    notify(
      `فاکتور ثبت شد؛ جمع ${fmt(total)}، پرداخت ${fmt(record.paid)}، مانده ${fmt(Math.max(0, total - record.paid))} تومان.`,
    );
  }
  function addInvoicePayment() {
    if (payInvoiceId === null) return;
    const record = invoiceHistory.find((item) => item.id === payInvoiceId);
    const amount = Math.max(0, Number(invoicePaymentAmount) || 0);
    if (!record || amount <= 0 || amount > record.total - record.paid) {
      notify("مبلغ پرداخت را بررسی کن؛ نباید از مانده فاکتور بیشتر باشد.");
      return;
    }
    const payment: InvoicePayment = {
      id: Date.now(),
      amount,
      account: invoicePaymentSource,
      date: todayISO(),
    };
    setInvoiceHistory((v) =>
      v.map((item) =>
        item.id === payInvoiceId
          ? { ...item, paid: item.paid + amount, payments: [...(item.payments || []), payment] }
          : item,
      ),
    );
    setEntries((v) => [
      {
        id: Date.now() + 1,
        title: `پرداخت فاکتور ${record.supplier || "تأمین‌کننده"}`,
        detail: `فاکتور #${record.id} · پرداخت تکمیلی`,
        amount,
        kind: "out",
        time: new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(
          new Date(),
        ),
        tag: "پرداخت خرید",
        date: todayISO(),
        account: invoicePaymentSource,
      },
      ...v,
    ]);
    setPayInvoiceId(null);
    setInvoicePaymentAmount("");
    notify("پرداخت ثبت شد و از موجودی منبع انتخاب‌شده کسر شد.");
  }
  async function importHistoryFile(f?: File) {
    if (!f) return;
    setImportFile(f);
    try {
      const text = await f.text();
      let rows: any[] = [];
      if (f.name.toLowerCase().endsWith(".json")) {
        const parsed = JSON.parse(text);
        rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.entries) ? parsed.entries : [];
      } else {
        rows = text
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const parts = line.split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
            return {
              date: parts[0],
              title: parts[1] || "فروش واردشده",
              detail: parts[2] || "سوابق فروش",
              amount: parts[3],
              kind: parts[4] || "in",
              time: parts[5] || "",
              tag: parts[6] || "فروش",
            };
          });
        if (rows[0] && /date|تاریخ/i.test(String(rows[0].date || ""))) rows.shift();
      }
      const parsed = rows
        .map((r: any, i: number) => {
          const rawDate = String(r.date || r.تاریخ || r.saleDate || "").trim();
          const rawAmount = String(r.amount ?? r.مبلغ ?? r.total ?? r.saleAmount ?? 0).replace(
            /[,،\s]/g,
            "",
          );
          const kind: Entry["kind"] = String(r.kind || r.type || r.نوع || "in")
            .toLowerCase()
            .includes("out")
            ? "out"
            : "in";
          return {
            id: Date.now() + i,
            title: String(r.title || r.شرح || r.description || "فروش واردشده"),
            detail: String(r.detail || r.جزئیات || "واردشده از فایل"),
            amount: Number(rawAmount) || 0,
            kind,
            time: String(r.time || r.ساعت || ""),
            tag: String(r.tag || r.برچسب || "فروش"),
            date: rawDate,
          };
        })
        .filter((r) => r.amount > 0 && r.date);
      const from = importFrom ? new Date(importFrom).getTime() : -Infinity,
        to = importTo ? new Date(importTo).getTime() : Infinity;
      const filtered = parsed.filter((r) => {
        const t = new Date(r.date).getTime();
        return !Number.isNaN(t) && t >= from && t <= to;
      });
      if (!filtered.length) {
        notify("رکورد قابل واردکردنی پیدا نشد. فرمت تاریخ و مبلغ فایل را بررسی کن.");
        return;
      }
      setEntries((prev) => {
        const keys = new Set(prev.map((e) => `${e.date}|${e.amount}|${e.title}`));
        const fresh = filtered.filter((e) => !keys.has(`${e.date}|${e.amount}|${e.title}`));
        notify(`${fmt(fresh.length)} رکورد فروش جدید وارد شد.`);
        return [...fresh, ...prev];
      });
    } catch {
      notify("فایل خوانده نشد. CSV یا JSON معتبر انتخاب کن.");
    }
  }

  async function chooseFile(f?: File) {
    if (!f) return;
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
    if (!allowedTypes.includes(f.type)) {
      notify("فقط فایل JPG، PNG، WebP یا PDF قابل بارگذاری است.");
      return;
    }
    if (f.size > 8 * 1024 * 1024) {
      notify("حجم فاکتور نباید بیشتر از ۸ مگابایت باشد.");
      return;
    }
    const mimeType = f.type as "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
    setInvoice(f);
    setInvoicePreview(URL.createObjectURL(f));
    setInvoiceReady(false);
    setInvoiceSupplier("");
    setInvoiceDate(todayISO());
    setInvoicePaid("0");
    setInvoiceLines([{ id: Date.now(), name: "", category: "قفل", qty: 1, unitPrice: 0 }]);
    setChat((c) => [
      ...c,
      {
        role: "user",
        text: `فاکتور ${invoiceType === "purchase" ? "خرید" : "فروش"} را فرستادم: ${f.name}`,
      },
    ]);
    setInvoiceLoading(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(f);
      });
      const result = await extractInvoice({
        data: { data: base64, mimeType, type: invoiceType },
      });
      if (!result.ok) {
        notify(
          result.configured
            ? result.error
            : "OCR هنوز روی سایت تنظیم نشده است؛ فاکتور بارگذاری شد و می‌توانی دستی واردش کنی.",
        );
      } else {
        setInvoiceSupplier(result.data.supplier || "");
        if (/^\d{4}-\d{2}-\d{2}$/.test(result.data.date || "")) setInvoiceDate(result.data.date);
        setInvoicePaid(String(result.data.paid || 0));
        setInvoiceLines(
          (result.data.lines || []).map((l, i) => ({
            id: Date.now() + i,
            name: l.name,
            category: categories.includes(l.category) ? l.category : inferCategory(l.name),
            qty: Number(l.qty) || 1,
            unitPrice: Number(l.unitPrice) || 0,
          })),
        );
        setInvoiceReady(false);
        notify(`فاکتور خوانده شد؛ ${result.data.lines.length} قلم برای بررسی آماده است.`);
      }
    } catch {
      notify("خواندن خودکار فاکتور انجام نشد؛ فایل محفوظ است و ورود دستی ادامه دارد.");
    } finally {
      setInvoiceLoading(false);
    }
  }
  function acceptInvoice() {
    setInvoiceReady(true);
    notify("پیش‌نمایش فاکتور تأیید شد؛ حالا می‌توانی آن را در بخش خرید ثبت کنی.");
  }
  if (!authReady) return <div className={`role-gate theme-${theme}`} dir="rtl"><div className="role-gate-card"><h2>در حال بررسی دسترسی…</h2></div></div>;
  if (!authUser || !role) return (
    <div className={`role-gate theme-${theme}`} dir="rtl" style={{ fontFamily: fonts.find((f) => f.id === fontId)?.stack }}>
      <div className="role-gate-card">
        <div className="brand-mark role-mark"><MinimalLogo /></div><span className="eyebrow">فروشگاه ابزارآلات مجتبی</span>
        <h1>{authMode === "login" ? "ورود امن به حسابدار ابزار" : authMode === "owner" ? "راه‌اندازی حساب مدیر" : authMode === "partner" ? "دعوت شریک" : authMode === "forgot" ? "بازیابی رمز عبور" : "تعیین رمز جدید"}</h1>
        <p>دسترسی پنل فقط با حساب امن سرور انجام می‌شود؛ نقش از پایگاه‌داده تعیین می‌شود.</p>
        <input className="form-input" type="email" value={authEmail} onChange={e=>setAuthEmail(e.target.value)} placeholder="ایمیل" autoComplete="email" style={{display: authMode === "recovery" ? "none" : undefined}} />
        <input className="form-input" type="password" value={authPassword} onChange={e=>setAuthPassword(e.target.value)} placeholder={authMode === "login" ? "رمز عبور" : "رمز عبور جدید (حداقل ۸ کاراکتر)"} autoComplete={authMode === "login" ? "current-password" : "new-password"} style={{display: authMode === "forgot" ? "none" : undefined}} />
        {authMode !== "login" && authMode !== "forgot" && authMode !== "recovery" && <input className="form-input" value={authCode} onChange={e=>setAuthCode(e.target.value)} placeholder={authMode === "owner" ? "کد راه‌اندازی مدیر" : "کد دعوت شریک"} />}
        {authError && <p className="role-note" style={{color:"#b42318"}}>{authError}</p>}
        <button className="btn btn-primary modal-submit" onClick={submitAuth} disabled={authBusy}>{authBusy ? "در حال اتصال…" : authMode === "login" ? "ورود امن" : authMode === "forgot" ? "ارسال لینک بازیابی" : authMode === "recovery" ? "ذخیره رمز جدید" : "ثبت و ورود"}</button>
        <div style={{display:"flex",gap:8,flexWrap:"wrap",justifyContent:"center",marginTop:12}}>
          <button className="btn btn-outline" onClick={()=>{setAuthMode("login");setAuthError("")}}>ورود</button>
          {authMode === "login" && <button className="btn btn-outline" onClick={()=>{setAuthMode("forgot");setAuthError("")}}>فراموشی رمز عبور</button>}
          {(authMode === "forgot" || authMode === "recovery") && <button className="btn btn-outline" onClick={()=>{setAuthMode("login");setAuthError("")}}>بازگشت به ورود</button>}
          <button className="btn btn-outline" onClick={()=>{setAuthMode("owner");setAuthError("")}}>راه‌اندازی مدیر</button>
          <button className="btn btn-outline" onClick={()=>{setAuthMode("partner");setAuthError("")}}>ورود/ثبت شریک</button>
        </div>
      </div>
    </div>
  );
  const visibleNav =
    role === "manager"
      ? nav
      : nav.filter((n) =>
          [
            "calendar",
            "sales",
            "purchases",
            "inventory",
            "expenses",
            "accounts",
            "settings",
          ].includes(n.id),
        );
  return (
    <div
      className={`app-shell theme-${theme} ${appearance === "dark" ? "dark-mode" : ""} font-size-${fontSize} ${neon ? "neon-mode" : ""}`}
      dir="rtl"
      style={{ fontFamily: fonts.find((f) => f.id === fontId)?.stack, "--text-scale": Number(fontScale) / 100 } as React.CSSProperties}
      data-font={fontId}
    >
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="drawer-brand">
          <div className="brand-mark"><MinimalLogo /></div>
          <div><strong>حسابدار ابزار</strong><small>ابزار آلات مجتبی</small></div>
          <button className="drawer-close" onClick={() => setMenuOpen(false)} aria-label="بستن"><X size={18}/></button>
        </div>
        <div className="drawer-role">{role === "manager" ? "پنل مدیر فروشگاه" : "پنل شریک فروشگاه"}</div>
        <nav className="drawer-nav">
          {visibleNav.map((n) => (
            <button key={n.id} className={`drawer-item ${page === n.id ? "active" : ""}`} onClick={() => { setPage(n.id); if (n.id === "purchases") setInvoiceType("purchase"); if (n.id === "sales") setInvoiceType("sale"); setMenuOpen(false); }}>
              <n.icon size={19}/><span>{n.label}</span>{n.id === "tina" && <i className="nav-dot"/>}
            </button>
          ))}
        </nav>
        <div className="drawer-footer">
          <ShieldCheck size={17}/><span>اطلاعات مالی فقط در پنل مجاز</span>
        </div>
      </aside>
      {menuOpen && <button className="mobile-scrim" onClick={() => setMenuOpen(false)} aria-label="بستن منو" />}
      <main className="main-area">
        <header className="app-header">
          <div className="header-top">
            <div className="brand-lockup">
              <div className="brand-mark"><MinimalLogo /></div>
              <div><strong>حسابدار ابزار</strong><small>ابزار آلات مجتبی</small></div>
            </div>
            <div className="header-actions">
              <button className="header-icon mobile-menu" onClick={() => setMenuOpen(true)} aria-label="منو"><Menu size={20}/></button>
              <button className="role-switch" onClick={() => { if (role === "manager") { setRole("partner"); setPage("home"); } else openManagerLogin(); }}>
                {role === "manager" ? "پنل شریک" : "پنل مدیر"}
              </button>
              <button className="header-icon" onClick={() => notify("اعلان جدیدی نداری")} aria-label="اعلان"><Bell size={19}/></button>
              <div className="top-avatar"><MinimalLogo /></div>
            </div>
          </div>
          <div className="header-nav-row">
            <nav className="primary-nav">
              {visibleNav.map((n) => (
                <button key={n.id} className={page === n.id ? "active" : ""} onClick={() => { setPage(n.id); if (n.id === "purchases") setInvoiceType("purchase"); if (n.id === "sales") setInvoiceType("sale"); }}>
                  <n.icon size={17}/><span>{n.label}</span>{n.id === "tina" && <i className="nav-dot"/>}
                </button>
              ))}
            </nav>
            <div className="header-status">
              <span className="online-dot"/> فعال
              <button className="theme-quick" onClick={() => setNeon((v) => !v)}><Zap size={15}/><span>نئون</span><i className={neon ? "switch on" : "switch"}/></button>
              <div className="today-pill"><CalendarDays size={15}/><span>{new Intl.DateTimeFormat("fa-IR-u-ca-persian", {weekday:"short", day:"numeric", month:"short"}).format(new Date())}</span></div>
            </div>
          </div>
        </header>
        {role === "partner" && (
          <section className="partner-balance-strip" aria-label="موجودی حساب‌های فروشگاه">
            <div className="partner-balance-item card-balance"><CreditCard size={19}/><span>موجودی کارت فروشگاه</span><b>{fmt(accountBalances.card)} <small>تومان</small></b></div>
            <div className="partner-balance-item cash-balance"><Wallet size={19}/><span>موجودی نقدی</span><b>{fmt(accountBalances.cash)} <small>تومان</small></b></div>
          </section>
        )}
        <div className="page-wrap">
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                <span className="eyebrow-line" /> دفتر مالی فروشگاه
              </div>
              <h1>{titles[page]}</h1>
              <p>
                {page === "home"
                  ? "همه عملیات روزانه فروشگاه، ساده و مرتب."
                  : page === "tina"
                    ? "با تینا حرف بزن؛ ثبت‌ها را بررسی کن و بعد تأیید کن."
                    : "اطلاعات را شفاف ببین و با چند لمس ثبت کن."}
              </p>
            </div>
            {role === "manager" && <div className="heading-actions">
              <button className="btn btn-outline" onClick={() => setPage("tina")}>
                <Bot size={17} /> پرسیدن از تینا
              </button>
              <button className="btn btn-primary" onClick={() => { setEditingId(null); setTitle(""); setActivityDetail(""); setAmount(""); setCreditSalePaid("0"); setActivityDate(todayISO()); setShowAdd(true); }}>
                <Plus size={17} /> ثبت سریع
              </button>
            </div>}
          </div>
          {page === "home" && role === "partner" && (
            <section className="partner-home">
              <div className="partner-home-heading"><span className="eyebrow">پنل شریک فروشگاه</span><h1>بخش موردنظرت رو انتخاب کن</h1><p>برای مشاهده اطلاعات هر قسمت، روی کاشی آن بزن.</p></div>
              <div className="partner-section-tiles">
                {[
                  { id: "calendar" as Page, title: "تقویم و رویدادها", desc: "گردش مالی و رویدادهای روزانه", icon: CalendarDays, tone: "calendar" },
                  { id: "sales" as Page, title: "فروش‌ها", desc: "فروش‌های ثبت‌شده و جزئیات", icon: TrendingUp, tone: "sales" },
                  { id: "purchases" as Page, title: "خرید و فاکتورها", desc: "فاکتورهای خرید و پرداخت‌ها", icon: ShoppingBag, tone: "purchases" },
                  { id: "inventory" as Page, title: "کاتالوگ و موجودی", desc: "دسته‌بندی کالاها و قیمت‌ها", icon: Boxes, tone: "inventory" },
                  { id: "expenses" as Page, title: "هزینه‌ها و پرداخت‌ها", desc: "مشاهده هزینه‌ها و پرداخت‌ها", icon: ArrowUpLeft, tone: "expenses" },
                  { id: "accounts" as Page, title: "حساب‌ها و اشخاص", desc: "موجودی‌ها و مانده حساب‌ها", icon: Wallet, tone: "accounts" },
                  { id: "settings" as Page, title: "تنظیمات و ظاهر", desc: "رنگ‌بندی، فونت و حالت نمایش", icon: Settings, tone: "settings" },
                ].map((item) => (
                  <button key={item.id} type="button" className={`partner-section-tile ${item.tone}`} onClick={() => { setPage(item.id); if (item.id === "purchases") setInvoiceType("purchase"); if (item.id === "sales") setInvoiceType("sale"); }}>
                    <span className="partner-tile-icon"><item.icon size={25}/></span>
                    <b>{item.title}</b><small>{item.desc}</small><ChevronLeft className="partner-tile-arrow" size={19}/>
                  </button>
                ))}
              </div>
            </section>
          )}
          {page === "home" && role === "manager" && (
            <>
              <section className="welcome-panel">
                <div className="welcome-ornament ornament-left">𓆣</div>
                <div className="welcome-copy">
                  <span className="welcome-kicker">𓂀 مدیریت هوشمند فروشگاه 𓂀</span>
                  <h2>حساب‌وکتاب، به نظمِ پارسه</h2>
                  <p>هر کاری داری، از همین‌جا شروع کن.</p>
                  <div className="welcome-actions">
                    <button onClick={() => setPage("tina")}>
                      <Sparkles size={16} /> گفتگو با تینا
                    </button>
                    <button onClick={() => setPage("settings")}>
                      <Palette size={16} /> انتخاب پوسته
                    </button>
                  </div>
                </div>
                <div className="ornamental-column">
                  <div className="column-cap">𓇌</div>
                  <div className="column-shaft">
                    <span>✧</span>
                    <span>❖</span>
                    <span>✧</span>
                  </div>
                  <div className="column-base" />
                </div>
                <div className="welcome-corner">𐎠</div>
              </section>
              <section className="quick-actions">
                <div className="section-title">
                  <div>
                    <h2>چه کاری می‌خوای انجام بدی؟</h2>
                    <p>عملیات پرکاربرد، همیشه دم دست</p>
                  </div>
                </div>
                <div className="action-grid">
                  <Quick
                    icon={<TrendingUp />}
                    title="ثبت فروش"
                    desc="فروش نقدی یا کارت‌خوان"
                    onClick={() => setPage("sales")}
                    tone="teal"
                  />
                  <Quick
                    icon={<Boxes />}
                    title="کاتالوگ"
                    desc="ثبت دستی کالا و مدیریت محصولات"
                    onClick={() => setPage("inventory")}
                    tone="teal"
                  />
                  <Quick
                    icon={<ShoppingBag />}
                    title="سفارش‌های آنلاین"
                    desc="فاکتور مشتریان و بررسی سفارش‌ها"
                    onClick={() => setPage("webOrders")}
                    tone="blue"
                    badge={webOrders.filter(order => order.status === "pending").length}
                  />
                  <Quick
                    icon={<Search />}
                    title="سفارشات ناموجود"
                    desc="درخواست کالاهای خارج از کاتالوگ"
                    onClick={() => setPage("missingOrders")}
                    tone="rose"
                    badge={cloudRequests.length}
                  />
                  <Quick
                    icon={<ShoppingBag />}
                    title="ثبت خرید جنس"
                    desc="فاکتور و ورود کالا"
                    onClick={() => setPage("purchases")}
                    tone="gold"
                  />
                  <Quick
                    icon={<ReceiptText />}
                    title="ثبت هزینه"
                    desc="خرج‌های مغازه"
                    onClick={() => setPage("expenses")}
                    tone="rose"
                  />
                  <Quick icon={<Wallet />} title="بدهی‌ها" desc="مانده و پرداخت هر فروشنده" onClick={() => setPage("debts")} tone="gold" />
                  <Quick icon={<CalendarCheck />} title="کرایه مغازه" desc="جدول دوره‌ها و واریزی‌ها" onClick={() => setPage("rent")} tone="blue" />
                  <Quick
                    icon={<ArrowDownLeft />}
                    title="مرجوعی کالا"
                    desc="بازپرداخت وجه و برگشت به انبار"
                    onClick={() => {
                      setKind("out"); setActivityTag("مرجوعی فروش"); setAccountSource("card");
                      setTitle(""); setAmount(""); setActivityDetail(""); setReturnProductId(""); setReturnQty("1"); setEditingId(null); setShowAdd(true);
                    }}
                    tone="rose"
                  />
                  <Quick
                    icon={<ArrowDownLeft />}
                    title="دریافت / پرداخت"
                    desc="حساب‌ها و اشخاص"
                    onClick={() => setPage("accounts")}
                    tone="blue"
                  />
                  <Quick
                    icon={<FileImage />}
                    title="عکس فاکتور"
                    desc="خواندن و ثبت فاکتور"
                    onClick={() => {
                      setPage("purchases");
                      setTimeout(() => fileRef.current?.click(), 100);
                    }}
                    tone="purple"
                  />
                  <Quick
                    icon={<Bot />}
                    title="دستیار تینا"
                    desc="ثبت با پیام فارسی"
                    onClick={() => setPage("tina")}
                    tone="teal"
                  />
                  <Quick
                    icon={<CalendarDays />}
                    title="تقویم و رویدادها"
                    desc="رویدادها و گردش مالی هر روز"
                    onClick={() => { setSelectedDay(todayISO()); setPage("calendar"); }}
                    tone="blue"
                  />
                </div>
              </section>
              <section className="dashboard-finance-panel" aria-label="خلاصه مالی امروز و ماه جاری">
                <div className="dashboard-finance-heading">
                  <div>
                    <span className="mini-kicker">نمای مدیریتی</span>
                    <h2>خلاصه گردش مالی</h2>
                    <p>بر پایه رویدادهای مالی ثبت‌شده؛ بدون تغییر در اطلاعات حسابداری</p>
                  </div>
                  <button className="text-link" onClick={() => setPage("reports")}>گزارش‌های مالی <ChevronLeft size={15}/></button>
                </div>
                <div className="dashboard-finance-grid">
                  <article className="dashboard-finance-card">
                    <span>دریافت امروز</span><strong>{fmt(dashboardTodayIn)}</strong><small>تومان</small>
                  </article>
                  <article className="dashboard-finance-card">
                    <span>پرداخت امروز</span><strong>{fmt(dashboardTodayOut)}</strong><small>تومان</small>
                  </article>
                  <article className="dashboard-finance-card">
                    <span>خالص گردش امروز</span><strong dir="ltr">{dashboardTodayNet < 0 ? "−" : ""}{fmt(Math.abs(dashboardTodayNet))}</strong><small>تومان</small>
                  </article>
                  <article className="dashboard-finance-card dashboard-finance-month">
                    <span>خالص گردش ماه جاری</span><strong dir="ltr">{dashboardMonthNet < 0 ? "−" : ""}{fmt(Math.abs(dashboardMonthNet))}</strong><small>تومان</small>
                    <em>دریافت {fmt(dashboardMonthIn)} · پرداخت {fmt(dashboardMonthOut)}</em>
                  </article>
                </div>
                <p className="dashboard-finance-note"><ShieldCheck size={14}/> این خلاصه، گردش وجوه ثبت‌شده است و با «سود خالص» تفاوت دارد؛ برای جلوگیری از نمایش سود اشتباه، بهای تمام‌شده و فاکتورهای نسیه جداگانه محاسبه می‌شوند.</p>
              </section>
              <section className="dashboard-alert-center" aria-label="مرکز کنترل و هشدارهای مدیریتی">
                <div className="dashboard-alert-heading">
                  <div><span className="mini-kicker">کنترل هوشمند فروشگاه</span><h2>موارد نیازمند پیگیری</h2><p>بر اساس موجودی، سفارش‌ها و مانده‌های ثبت‌شده</p></div>
                  <span className="dashboard-alert-live"><i/> به‌روزرسانی با اطلاعات پنل</span>
                </div>
                <div className="dashboard-alert-grid">
                  <button type="button" className={dashboardOutOfStockProducts.length ? "dashboard-alert-card alert-danger" : "dashboard-alert-card"} onClick={() => setPage("inventory")}>
                    <span className="dashboard-alert-icon"><Boxes size={19}/></span><span className="dashboard-alert-label">کالاهای ناموجود</span><strong>{fmt(dashboardOutOfStockProducts.length)}</strong><small>برای بررسی انبار لمس کن</small>
                  </button>
                  <button type="button" className={dashboardLowStockProducts.length ? "dashboard-alert-card alert-warning" : "dashboard-alert-card"} onClick={() => setPage("inventory")}>
                    <span className="dashboard-alert-icon"><Bell size={19}/></span><span className="dashboard-alert-label">موجودی کم (۱ تا ۲ عدد)</span><strong>{fmt(dashboardLowStockProducts.length)}</strong><small>نیازمند بررسی و سفارش کالا</small>
                  </button>
                  <button type="button" className={dashboardPendingOrders.length ? "dashboard-alert-card alert-warning" : "dashboard-alert-card"} onClick={() => setPage("webOrders")}>
                    <span className="dashboard-alert-icon"><ShoppingBag size={19}/></span><span className="dashboard-alert-label">سفارش‌های در انتظار</span><strong>{fmt(dashboardPendingOrders.length)}</strong><small>سفارش‌های تأییدنشده مشتریان</small>
                  </button>
                  <button type="button" className={dashboardPaymentChecks.length ? "dashboard-alert-card alert-warning" : "dashboard-alert-card"} onClick={() => setPage("webOrders")}>
                    <span className="dashboard-alert-icon"><CreditCard size={19}/></span><span className="dashboard-alert-label">فیش‌های نیازمند تأیید</span><strong>{fmt(dashboardPaymentChecks.length)}</strong><small>اعلام پرداخت مشتریان</small>
                  </button>
                  <button type="button" className="dashboard-alert-card" onClick={() => setPage("accounts")}>
                    <span className="dashboard-alert-icon"><ArrowDownLeft size={19}/></span><span className="dashboard-alert-label">طلب از مشتریان</span><strong>{fmt(creditSales)}</strong><small>تومان · مانده فروش نسیه</small>
                  </button>
                  <button type="button" className="dashboard-alert-card" onClick={() => setPage("debts")}>
                    <span className="dashboard-alert-icon"><Wallet size={19}/></span><span className="dashboard-alert-label">بدهی به فروشندگان</span><strong>{fmt(supplierDebt)}</strong><small>تومان · مانده خریدها و بدهی‌ها</small>
                  </button>
                </div>
                <p className="dashboard-alert-footnote">این بخش فقط وضعیت داده‌های ثبت‌شده را نمایش می‌دهد؛ هیچ موجودی، سفارش یا حسابی را خودکار تغییر نمی‌دهد.</p>
              </section>
              <section className="stats-grid">
                <Stat icon={<Wallet />} label="موجودی کارت فروشگاه و نقدی" value={fmt(accountBalances.card + accountBalances.cash)} unit="تومان" onClick={() => openAccountEditor("all")} />
                <Stat icon={<TrendingUp />} label="فروش ثبت‌شده" value={fmt(income)} unit="تومان" onClick={() => setPage("sales")} />
                <Stat icon={<TrendingDown />} label="خرید و هزینه" value={fmt(outcome)} unit="تومان" onClick={() => setPage("expenses")} />
                <Stat icon={<Activity />} label="طلب و بدهی" value={fmt(Math.abs(personBalances.manager) + Math.abs(personBalances.partner) + supplierDebt + creditSales)} unit="تومان" onClick={() => setPage("peopleAccounts")} />
              </section>
              <div className="dashboard-grid">
                <section className="panel">
                  <div className="panel-head">
                    <div>
                      <h2>آخرین گردش حساب</h2>
                      <p>فروش، خرید و پرداخت‌های اخیر</p>
                    </div>
                    <button className="text-link" onClick={() => setPage("reports")}>
                      گزارش کامل <ChevronLeft size={15} />
                    </button>
                  </div>
                  <EntryList
                    entries={entries.slice(0, 4)}
                    onEdit={role === "manager" ? editEntry : undefined}
                    onDetails={setDetailEntry}
                  />
                </section>
                <section className="panel tina-mini">
                  <div className="tina-orb">
                    <Bot size={25} />
                  </div>
                  <span className="mini-kicker">دستیار هوشمند تینا</span>
                  <h3>فقط بگو چه اتفاقی افتاده</h3>
                  <p>«امروز ۳ میلیون فروش نقدی داشتم» یا «این فاکتور خرید رو ثبت کن»</p>
                  <button className="btn btn-primary" onClick={() => setPage("tina")}>
                    شروع گفتگو <ChevronLeft size={15} />
                  </button>
                </section>
              </div>
            </>
          )}
          {page === "tina" && (
            <section className="tina-workspace">
              <div className="tina-head">
                <div className="tina-orb large">
                  <Bot size={29} />
                </div>
                <div>
                  <span className="mini-kicker">دستیار مالی هوشمند</span>
                  <h2>سلام، من تینا هستم</h2>
                  <p>فروش، خرید، هزینه، دریافت، پرداخت، مرجوعی و حساب اشخاص را به زبان خودت بنویس؛ عکس یا PDF فاکتور خرید و فروش را هم همین‌جا بفرست.</p>
                </div>
                <span className="online-state">آماده گفتگو</span>
              </div>
              <div className="chat-messages">
                {chat.map((m, i) => (
                  <div className={`chat-row ${m.role}`} key={i}>
                    <div className="chat-avatar">
                      {m.role === "assistant" ? <Bot size={17} /> : "م"}
                    </div>
                    <div className="chat-bubble">{m.text}</div>
                  </div>
                ))}
              </div>
              {assistantDrafts.length > 0 && (
                <div className="panel assistant-preview">
                  <div className="panel-head">
                    <div>
                      <h3>پیش‌نمایش ثبت مالی</h3>
                      <p>با تأیید تو، هر رویداد در حساب مربوط ثبت می‌شود.</p>
                    </div>
                  </div>
                  {assistantDrafts.map((draft, index) => (
                    <div className="assistant-preview-row" key={`${draft.tag}-${index}`}>
                      <b>{draft.title}</b>
                      <small>{draft.tag}</small>
                      {draft.balanceAccount ? <label>موجودی جدید (تومان)<input type="number" inputMode="numeric" min="0" value={draft.balanceSet ?? 0} onChange={(e) => setAssistantDrafts((current) => current.map((item, i) => i === index ? { ...item, balanceSet: Number(e.target.value), amount: Math.max(1, Number(e.target.value)) } : item))}/></label> : <label>مبلغ (تومان)<input type="number" inputMode="numeric" min="1" value={draft.amount} onChange={(e) => setAssistantDrafts((current) => current.map((item, i) => i === index ? { ...item, amount: Number(e.target.value) } : item))}/></label>}
                      <label>تاریخ<PersianDateInput value={draft.date} onChange={(date) => setAssistantDrafts((current) => current.map((item, i) => i === index ? { ...item, date } : item))}/></label>
                      {draft.balanceAccount ? <label>حساب<select value={draft.balanceAccount} onChange={(e) => setAssistantDrafts((current) => current.map((item, i) => i === index ? { ...item, balanceAccount: (e.target.value || null) as AccountSource | null } : item))}>
                        <option value="cash">موجودی نقدی</option><option value="card">کارت فروشگاه</option>
                      </select></label> : <label>حساب<select value={draft.account || ""} onChange={(e) => setAssistantDrafts((current) => current.map((item, i) => i === index ? { ...item, account: (e.target.value || null) as AccountSource | null } : item))}>
                        <option value="">انتخاب حساب</option><option value="cash">موجودی نقدی</option><option value="card">کارت فروشگاه</option><option value="transit">وجوه در راه کارت‌خوان</option>
                      </select></label>}
                      {draft.tag === "مرجوعی فروش" && <>
                        <label>نام کالا<input value={draft.productName || ""} onChange={(e) => setAssistantDrafts((current) => current.map((item, i) => i === index ? { ...item, productName: e.target.value } : item))}/></label>
                        <label>تعداد مرجوعی<input type="number" min="1" value={draft.quantity ?? ""} onChange={(e) => setAssistantDrafts((current) => current.map((item, i) => i === index ? { ...item, quantity: Number(e.target.value) } : item))}/></label>
                      </>}
                    </div>
                  ))}
                  <div className="opening-balance-actions">
                    <button className="btn btn-primary" onClick={confirmAssistantEntries}>
                      <Check size={15} /> تأیید و ثبت همه
                    </button>
                    <button className="btn btn-outline" onClick={() => setAssistantDrafts([])}>
                      لغو
                    </button>
                  </div>
                </div>
              )}
              <div className="chat-composer">
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      sendChat();
                    }
                  }}
                  placeholder="مثلاً: امروز ۴ میلیون فروش نقدی داشتم..."
                />
                <button className="send-button" onClick={voiceListening ? stopTinaVoiceInput : startTinaVoiceInput} aria-label={voiceListening ? "توقف ضبط صدا" : "صحبت با تینا"} title={voiceListening ? "توقف ضبط صدا" : "صحبت با تینا"}>
                  <Mic size={18} />
                </button>
                <button className="send-button" onClick={() => setVoiceReplies(v => !v)} aria-label={voiceReplies ? "خاموش کردن پاسخ صوتی" : "روشن کردن پاسخ صوتی"} title={voiceReplies ? "پاسخ صوتی روشن" : "پاسخ صوتی خاموش"}>
                  {voiceReplies ? <Volume2 size={18} /> : <VolumeX size={18} />}
                </button>
                <button className="send-button" onClick={sendChat}>
                  <Send size={18} />
                </button>
              </div>
              {voiceError && <p className="prototype-note" role="status">{voiceError}</p>}
              <p className="prototype-note">
                <ShieldCheck size={14} /> تینا پیش از ثبت، جزئیات هر عملیات را برای تأیید تو نمایش می‌دهد. اگر اطلاعاتی مبهم باشد، از تو سؤال می‌پرسد و حدس نمی‌زند.
              </p>
              <div className="tina-invoice-actions">
                <button className="btn btn-outline" onClick={() => { setInvoiceType("purchase"); fileRef.current?.click(); }}><FileImage size={16}/> خواندن فاکتور خرید</button>
                <button className="btn btn-outline" onClick={() => { setInvoiceType("sale"); fileRef.current?.click(); }}><ReceiptText size={16}/> خواندن فاکتور فروش</button>
              </div>
              {invoice && page === "tina" && (
                <InvoicePanel
                  file={invoice} preview={invoicePreview} ready={invoiceReady} invoiceLoading={invoiceLoading}
                  type={invoiceType} onType={setInvoiceType} onPick={() => fileRef.current?.click()}
                  onApprove={approveInvoice} supplier={invoiceSupplier} setSupplier={setInvoiceSupplier}
                  invoiceDate={invoiceDate} setInvoiceDate={setInvoiceDate} paid={invoicePaid} setPaid={setInvoicePaid}
                  cashPaid={invoiceCashPaid} setCashPaid={setInvoiceCashPaid}
                  lines={invoiceLines} setLines={setInvoiceLines} onAddLine={addInvoiceLine}
                />
              )}
            </section>
          )}
          {page === "purchases" && (
            <>
              <section className="operation-banner purchase">
                <div className="op-icon">
                  <ShoppingBag size={23} />
                </div>
                <div>
                  <h2>خرید کالا از تأمین‌کننده</h2>
                  <p>ثبت فاکتور خرید، افزایش موجودی و ثبت بدهی تأمین‌کننده؛ جدا از فروش مشتری.</p>
                </div>
                {role === "manager" && <button
                  className="btn btn-primary"
                  onClick={() => {
                    setInvoiceType("purchase");
                    fileRef.current?.click();
                  }}
                >
                  <Upload size={16} /> بارگذاری فاکتور خرید
                </button>}
              </section>
              {role === "manager" && <InvoicePanel
                file={invoice}
                preview={invoicePreview}
                ready={invoiceReady}
                invoiceLoading={invoiceLoading}
                type="purchase"
                onType={() => setInvoiceType("purchase")}
                onPick={() => fileRef.current?.click()}
                onApprove={() => approveInvoice("purchase")}
                supplier={invoiceSupplier}
                setSupplier={setInvoiceSupplier}
                invoiceDate={invoiceDate}
                setInvoiceDate={setInvoiceDate}
                paid={invoicePaid}
                setPaid={setInvoicePaid}
                cashPaid={invoiceCashPaid}
                setCashPaid={setInvoiceCashPaid}
                lines={invoiceLines}
                setLines={setInvoiceLines}
                onAddLine={addInvoiceLine}
              />}
              <div className="panel invoice-history">
                <div className="panel-head">
                  <div>
                    <h2>سوابق فاکتورها</h2>
                    <p>جزئیات اقلام، تأمین‌کننده، تاریخ و مانده</p>
                  </div>
                </div>
                {invoiceHistory
                  .filter((r) => r.type === "purchase")
                  .map((r) => (
                    <InvoiceHistoryCard
                      key={r.id}
                      record={r}
                      onEdit={role === "manager" ? editInvoiceRecord : undefined}
                      onDelete={role === "manager" ? deleteInvoice : undefined}
                      onPay={
                        role === "manager"
                          ? (record) => {
                              setPayInvoiceId(record.id);
                              setInvoicePaymentAmount(String(record.total - record.paid));
                              setInvoicePaymentSource("card");
                            }
                          : undefined
                      }
                    />
                  ))}
              </div>
              <div className="panel">
                <div className="panel-head">
                  <div>
                    <h2>آخرین خریدهای ثبت‌شده</h2>
                    <p>ورودی کالا به انبار</p>
                  </div>
                  {role === "manager" && <button
                    className="btn btn-outline"
                    onClick={() => {
                      setEditingId(null);
                      setKind("out");
                      setActivityTag("خرید کالا");
                      setTitle("خرید کالا");
                      setActivityDetail("");
                      setAccountSource("card");
                      setActivityDate(todayISO());
                      setAmount("");
                      setShowAdd(true);
                    }}
                  >
                    <Plus size={15} /> خرید دستی
                  </button>}
                </div>
                <EntryList
                  entries={entries.filter((e) => ["خرید", "خرید کالا", "خرید نسیه", "پرداخت خرید"].includes(e.tag))}
                  onEdit={role === "manager" ? editEntry : undefined}
                  onDelete={role === "manager" ? deleteEntry : undefined}
                  onDetails={setDetailEntry}
                />
              </div>
            </>
          )}
          {page === "sales" && (
            <>
              <section className="panel sales-ledger-panel">
                <div className="panel-head sales-ledger-head">
                  <div>
                    <h2>فروش‌های روزانه</h2>
                    <p>هر روز را انتخاب کن تا فروش کارت‌خوان، نقدی و نسیه را جدا ببینی.</p>
                  </div>
                  {role === "manager" && <div className="sales-ledger-actions">
                    <button className="btn btn-outline" onClick={() => { setInvoiceType("sale"); fileRef.current?.click(); }}><FileImage size={16}/> فاکتور فروش</button>
                    <button className="btn btn-primary" onClick={() => { setEditingId(null); setKind("in"); setActivityTag("فروش نقدی"); setTitle(""); setActivityDetail(""); setAccountSource("cash"); setActivityDate(todayISO()); setAmount(""); setShowAdd(true); }}><Plus size={16}/> ثبت فروش جدید</button>
                  </div>}
                </div>
                <div className="sales-table-wrap">
                  <table className="sales-table">
                    <thead><tr><th>تاریخ</th><th>کارت‌خوان</th><th>نقدی</th><th>نسیه</th><th>جمع بدون نسیه</th></tr></thead>
                    <tbody>
                      {(() => {
                        const grouped = new Map<string, { card: number; cash: number; credit: number; rows: Entry[]; invoices: InvoiceRecord[] }>();
                        entries.filter((e) => e.kind === "in" && ["فروش نقدی", "فروش کارت‌خوان", "فروش نسیه"].includes(e.tag)).forEach((e) => {
                          const row = grouped.get(e.date) || { card: 0, cash: 0, credit: 0, rows: [], invoices: [] };
                          row.rows.push(e);
                          if (e.tag === "فروش نسیه" || (!e.account && e.tag.includes("نسیه"))) {
                            if (!creditEntryMatchesInvoice(e, invoiceHistory)) row.credit += e.amount;
                          }
                          else if (e.account === "cash" || e.tag.includes("نقدی")) row.cash += e.amount;
                          else if (e.account === "card" || e.account === "transit" || e.tag.includes("کارت")) row.card += e.amount;
                          grouped.set(e.date, row);
                        });
                        invoiceHistory.filter((r) => r.type === "sale").forEach((invoice) => {
                          const row = grouped.get(invoice.date) || { card: 0, cash: 0, credit: 0, rows: [], invoices: [] };
                          row.invoices.push(invoice);
                          (invoice.payments || []).forEach((payment) => { if (payment.account === "cash") row.cash += payment.amount; else row.card += payment.amount; });
                          row.credit += Math.max(0, invoice.total - invoice.paid);
                          grouped.set(invoice.date, row);
                        });
                        return [...grouped.entries()].sort((a,b) => b[0].localeCompare(a[0])).map(([date, totals]) => (
                          <tr key={date} className={selectedSalesDate === date ? "selected" : ""} onClick={() => setSelectedSalesDate(selectedSalesDate === date ? null : date)}>
                            <td><button className="sales-date-button">{jalali(date)}</button></td><td>{fmt(totals.card)}</td><td>{fmt(totals.cash)}</td><td>{fmt(totals.credit)}</td><td><b>{fmt(totals.card + totals.cash)}</b></td>
                          </tr>
                        ));
                      })()}
                    </tbody>
                  </table>
                  {entries.filter((e) => e.kind === "in" && ["فروش نقدی", "فروش کارت‌خوان", "فروش نسیه"].includes(e.tag)).length === 0 && invoiceHistory.every((r) => r.type !== "sale") && <p className="empty-sales">هنوز فروش روزانه‌ای ثبت نشده است.</p>}
                </div>
                {selectedSalesDate && (() => {
                  const dayRows = entries.filter((e) => e.date === selectedSalesDate && e.kind === "in" && ["فروش نقدی", "فروش کارت‌خوان", "فروش نسیه"].includes(e.tag));
                  const dayInvoices = invoiceHistory.filter((r) => r.type === "sale" && r.date === selectedSalesDate);
                  const card = dayRows.filter((e) => e.tag !== "فروش نسیه" && (e.account === "card" || e.account === "transit" || e.tag.includes("کارت"))).reduce((sum,e)=>sum+e.amount,0) + dayInvoices.reduce((sum,r)=>sum+(r.payments||[]).filter(p=>p.account !== "cash").reduce((a,p)=>a+p.amount,0),0);
                  const cash = dayRows.filter((e) => e.tag !== "فروش نسیه" && (e.account === "cash" || e.tag.includes("نقدی"))).reduce((sum,e)=>sum+e.amount,0) + dayInvoices.reduce((sum,r)=>sum+(r.payments||[]).filter(p=>p.account === "cash").reduce((a,p)=>a+p.amount,0),0);
                  const credit = dayRows.filter((e) => (e.tag === "فروش نسیه" || (!e.account && e.tag.includes("نسیه"))) && !creditEntryMatchesInvoice(e, dayInvoices)).reduce((sum,e)=>sum+e.amount,0) + dayInvoices.reduce((sum,r)=>sum+Math.max(0,r.total-r.paid),0);
                  return <div className="sales-day-detail"><div className="sales-day-detail-head"><b>جزئیات {jalali(selectedSalesDate)}</b><button className="text-link" onClick={() => setSelectedSalesDate(null)}>بستن</button></div><div className="sales-day-metrics"><div><small>فروش کارت‌خوان</small><b>{fmt(card)} تومان</b></div><div><small>فروش نقدی</small><b>{fmt(cash)} تومان</b></div><div><small>فروش نسیه</small><b>{fmt(credit)} تومان</b></div><div><small>جمع فروش بدون نسیه</small><b>{fmt(card + cash)} تومان</b></div></div>{dayRows.map((e)=><button className="sales-detail-line" key={e.id} onClick={()=>setDetailEntry(e)}><span>{e.title}<small>{e.tag} · {e.time}</small></span><b>{fmt(e.amount)} تومان</b></button>)}{dayInvoices.map((r)=><div className="sales-invoice-detail" key={r.id}><b>فاکتور فروش · {r.supplier || "مشتری"}</b><small>{r.lines.map(line=>`${line.name} (${fmt(line.qty)} عدد)`).join("، ")}</small><span>کل فاکتور: {fmt(r.total)} · پرداخت‌شده: {fmt(r.paid)} · نسیه: {fmt(Math.max(0,r.total-r.paid))} تومان</span></div>)}</div>;
                })()}
              </section>
              {role === "manager" && invoice && invoiceType === "sale" && (
                <InvoicePanel
                  file={invoice}
                  preview={invoicePreview}
                  ready={invoiceReady}
                  invoiceLoading={invoiceLoading}
                  type={invoiceType}
                  onType={setInvoiceType}
                  onPick={() => fileRef.current?.click()}
                  onApprove={approveInvoice}
                  supplier={invoiceSupplier}
                  setSupplier={setInvoiceSupplier}
                  invoiceDate={invoiceDate}
                  setInvoiceDate={setInvoiceDate}
                  paid={invoicePaid}
                  setPaid={setInvoicePaid}
                  cashPaid={invoiceCashPaid}
                  setCashPaid={setInvoiceCashPaid}
                  lines={invoiceLines}
                  setLines={setInvoiceLines}
                  onAddLine={addInvoiceLine}
                />
              )}
              <div className="panel invoice-history">
                <div className="panel-head">
                  <div>
                    <h2>سوابق فاکتورهای فروش</h2>
                  </div>
                </div>
                {invoiceHistory.filter((r) => r.type === "sale").map((r) => (
                  <InvoiceHistoryCard key={r.id} record={r} onEdit={role === "manager" ? editInvoiceRecord : undefined} onDelete={role === "manager" ? deleteInvoice : undefined} />
                ))}
                <button className="btn btn-outline" onClick={() => setPage("saleDetails")}>
                  مشاهده جزئیات کالاهای فروخته‌شده
                </button>
              </div>

            </>
          )}
          {page === "saleDetails" && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>جزئیات کالاهای فروخته‌شده</h2>
                  <p>اقلام، تعداد و مبلغ هر فاکتور فروش</p>
                </div>
              </div>
              {invoiceHistory
                .filter((r) => r.type === "sale")
                .map((r) => (
                  <div className="sale-detail-card" key={r.id}>
                    <div className="sale-amount-row">
                      <span>{jalali(r.date)}</span>
                      <b>{fmt(r.total)} تومان</b>
                    </div>
                    {r.lines.map((line) => (
                      <div className="sale-line" key={line.id}>
                        <span>
                          {line.name} · {fmt(line.qty)} عدد
                        </span>
                        <b>{fmt(line.qty * line.unitPrice)} تومان</b>
                      </div>
                    ))}
                  </div>
                ))}
              {invoiceHistory.filter((r) => r.type === "sale").length === 0 && (
                <p className="empty-sales">هنوز فاکتور فروش کالایی ثبت نشده است.</p>
              )}
            </section>
          )}
          {page === "expenses" && (
            <section className="panel">
              <div className="section-title">
                <div>
                  <h2>هزینه‌ها و پرداخت‌های فروشگاه</h2>
                  <p>هزینه جاری، کرایه، حمل‌ونقل، قبوض و برداشت‌ها</p>
                </div>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    setEditingId(null);
                    setKind("out");
                    setActivityTag("هزینه مغازه");
                    setTitle("");
                    setActivityDetail("");
                    setAccountSource("card");
                    setActivityDate(todayISO());
                    setAmount("");
                    setShowAdd(true);
                  }}
                >
                  <Plus size={16} /> ثبت هزینه
                </button>
              </div>
              <EntryList
                entries={entries.filter((e) => e.kind === "out" && !["خرید", "خرید کالا", "خرید نسیه", "پرداخت خرید"].includes(e.tag))}
                onEdit={role === "manager" ? editEntry : undefined}
                onDelete={role === "manager" ? deleteEntry : undefined}
                onDetails={setDetailEntry}
              />
            </section>
          )}
          {page === "debts" && (() => {
            const records=personAccountEvents.filter((e:any)=>e.person==="supplier"&&e.kind==="record");
            const payments=personAccountEvents.filter((e:any)=>e.person==="supplier"&&e.kind==="payment");
            const invoices=invoiceHistory.filter((i:any)=>i.type==="purchase");
            const canonical=(value:string)=>String(value||"").trim().replace(/\s+/g," ").includes("شیروانی")?"شیروانی":String(value||"").trim().replace(/\s+/g," ");
            const names=[...new Set([...records.map((r:any)=>canonical(r.counterparty)),...invoices.map((i:any)=>canonical(i.supplier))].filter(Boolean))];
            const recordLeft=(r:any)=>Math.max(0,Number(r.amount||0)-payments.filter((p:any)=>p.targetId===r.id).reduce((n:number,p:any)=>n+Number(p.amount||0),0));
            const invoiceLeft=(i:any)=>Math.max(0,Number(i.total||0)-Number(i.paid||0));
            const recordsFor=(name:string)=>records.filter((r:any)=>canonical(r.counterparty)===name);
            const invoicesFor=(name:string)=>invoices.filter((i:any)=>canonical(i.supplier)===name);
            const balanceFor=(name:string)=>recordsFor(name).reduce((n:number,r:any)=>n+recordLeft(r),0)+invoicesFor(name).reduce((n:number,i:any)=>n+invoiceLeft(i),0);
            const total=names.reduce((n:number,name:string)=>n+balanceFor(name),0);
            const money=(v:string)=>Number(String(v||"").replace(/[۰-۹]/g,d=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g,d=>String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[٬,،\s]/g,""));
            const applySupplierPayment=(name:string)=>{
              const key="supplier-"+name;
              const draft=personAccountPaymentDrafts[key];
              const amount=money(draft?.amount||"");
              const currentBalance=balanceFor(name);
              if(!draft||amount<=0||amount>currentBalance){notify("مبلغ پرداخت باید بیشتر از صفر و حداکثر برابر مانده کل حساب فروشنده باشد.");return;}
              let left=amount;
              const invoiceUpdates=new Map<number,any>();
              for(const inv of [...invoicesFor(name)].sort((a:any,b:any)=>String(a.date).localeCompare(String(b.date)))){
                if(left<=0)break;
                const due=invoiceLeft(inv); if(due<=0)continue;
                const part=Math.min(left,due);
                const payment={id:Date.now()+amount-left,amount:part,account:supplierPaymentAccount,date:draft.date};
                invoiceUpdates.set(inv.id,{...inv,paid:Number(inv.paid||0)+part,payments:[...(inv.payments||[]),payment]});
                left-=part;
              }
              const recordPayments:any[]=[];
              for(const rec of [...recordsFor(name)].sort((a:any,b:any)=>String(a.date).localeCompare(String(b.date)))){
                if(left<=0)break;
                const due=recordLeft(rec); if(due<=0)continue;
                const part=Math.min(left,due);
                recordPayments.push({id:"sup-pay-"+Date.now()+"-"+recordPayments.length,person:"supplier",kind:"payment",targetId:rec.id,amount:part,date:draft.date,account:supplierPaymentAccount,createdAt:new Date().toISOString()});
                left-=part;
              }
              if(left>0){notify("مانده حساب هنگام ثبت تغییر کرده است؛ دوباره تلاش کن.");return;}
              setInvoiceHistory(v=>v.map((x:any)=>invoiceUpdates.get(x.id)||x));
              if(recordPayments.length)setPersonAccountEvents(v=>[...recordPayments,...v]);
              setEntries(v=>[{id:Date.now()+999,title:"پرداخت بدهی فروشنده "+name,detail:"پرداخت تجمیعی از دفتر بدهی فروشنده",amount,kind:"out",time:new Date().toLocaleTimeString("fa-IR",{hour:"2-digit",minute:"2-digit"}),tag:"پرداخت بدهی",date:draft.date,account:supplierPaymentAccount},...v]);
              setPersonAccountPaymentDrafts(v=>({...v,[key]:{amount:"",date:draft.date}}));
              notify("پرداخت ثبت شد و بین مانده‌های قبلی فروشنده تقسیم شد.");
            };
            return <section className="panel">
              <div className="panel-head"><div><h2>دفتر بدهی فروشنده‌ها</h2><p>برای هر فروشنده فقط آخرین مانده کل نمایش داده می‌شود؛ سابقه در جزئیات است.</p></div><button className="btn btn-outline" onClick={()=>setPage("home")}>بازگشت</button></div>
              <div className="account-cards"><div className="panel account-box"><span>جمع کل مانده بدهی‌ها</span><b>{fmt(total)} تومان</b></div><div className="panel account-box"><span>تعداد فروشنده‌ها</span><b>{fmt(names.length)} نفر</b></div></div>
              {role==="manager"&&<div className="settlement-card"><h3>ثبت مانده حساب جدید</h3>
                <label>نام فروشنده<input className="form-input" value={personAccountCounterparty} onChange={e=>setPersonAccountCounterparty(e.target.value)} placeholder="مثلاً شیروانی"/></label>
                <label>مبلغ مانده (تومان)<input className="form-input" inputMode="numeric" value={personAccountAmount} onChange={e=>setPersonAccountAmount(e.target.value)} placeholder="مبلغ بدهی"/></label>
                <label>تاریخ ثبت<PersianDateInput value={personAccountDate} onChange={setPersonAccountDate}/></label>
                <label>توضیحات<textarea className="form-input" value={personAccountNote} onChange={e=>setPersonAccountNote(e.target.value)} placeholder="توضیحات حساب"/></label>
                <button className="btn btn-primary" disabled={!personAccountCounterparty.trim()||money(personAccountAmount)<=0} onClick={()=>{const row={id:"sup-"+Date.now(),person:"supplier",kind:"record",direction:"debt",counterparty:personAccountCounterparty.trim(),amount:money(personAccountAmount),date:personAccountDate,note:personAccountNote.trim(),createdAt:new Date().toISOString()};setPersonAccountEvents(v=>[row,...v]);setPersonAccountCounterparty("");setPersonAccountAmount("");setPersonAccountNote("");notify("مانده حساب فروشنده ثبت شد.");}}>ثبت مانده حساب</button>
              </div>}
              {names.map(name=><div className="sales-day-detail supplier-account-card" key={name}>
                <div className="sales-day-detail-head"><b>حساب {name}</b><b>آخرین مانده بدهی: {fmt(balanceFor(name))} تومان</b></div>
                {role==="manager"&&balanceFor(name)>0&&<div className="settlement-tools">
                  <label>مبلغ پرداختی (تومان)<input className="form-input" inputMode="numeric" value={personAccountPaymentDrafts["supplier-"+name]?.amount||""} onChange={e=>setPersonAccountPaymentDrafts(v=>({...v,["supplier-"+name]:{amount:e.target.value,date:v["supplier-"+name]?.date||todayISO()}}))}/></label>
                  <label>تاریخ پرداخت<PersianDateInput value={personAccountPaymentDrafts["supplier-"+name]?.date||todayISO()} onChange={date=>setPersonAccountPaymentDrafts(v=>({...v,["supplier-"+name]:{amount:v["supplier-"+name]?.amount||"",date}}))}/></label>
                  <label>روش پرداخت<select className="form-input" value={supplierPaymentAccount} onChange={e=>setSupplierPaymentAccount(e.target.value as AccountSource)}><option value="card">کارت فروشگاه</option><option value="cash">نقدی</option></select></label>
                  <button className="btn btn-primary" disabled={money(personAccountPaymentDrafts["supplier-"+name]?.amount||"")<=0} onClick={()=>applySupplierPayment(name)}>ثبت پرداخت</button>
                </div>}
                <details className="supplier-history-details">
                  <summary>جزئیات · پرداخت‌های قبلی و سوابق حساب</summary>
                  {recordsFor(name).map((r:any)=><div className="sales-day-detail" key={r.id}>
                    <div className="sales-detail-line"><span>مانده ثبت‌شده · {jalali(r.date)}</span><b>{fmt(r.amount)} تومان</b></div>
                    {r.note&&<small>توضیحات: {r.note}</small>}
                    {payments.filter((p:any)=>p.targetId===r.id).map((p:any)=><div className="sales-detail-line" key={p.id}><span>پرداخت · {jalali(p.date)} · {p.account==="card"?"کارت فروشگاه":p.account==="cash"?"نقدی":"نامشخص"}</span><b>{fmt(p.amount)} تومان</b></div>)}
                  </div>)}
                  {invoicesFor(name).map((inv:any)=><div className="sales-day-detail supplier-invoice-row" key={"inv-"+inv.id}>
                    <div className="sales-day-detail-head"><b>فاکتور خرید · {jalali(inv.date)}</b></div>
                    <div className="sales-detail-line"><span>مبلغ فاکتور</span><b>{fmt(inv.total)} تومان</b></div>
                    <div className="sales-detail-line"><span>مانده فاکتور</span><b>{fmt(invoiceLeft(inv))} تومان</b></div>
                    {(inv.payments||[]).map((p:any)=><div className="sales-detail-line" key={p.id}><span>پرداخت · {jalali(p.date)} · {p.account==="card"?"کارت فروشگاه":p.account==="cash"?"نقدی":"نامشخص"}</span><b>{fmt(p.amount)} تومان</b></div>)}
                  </div>)}
                </details>
              </div>)}
              {names.length===0&&<p className="empty-sales">هنوز مانده حسابی ثبت نشده است.</p>}
            </section>;
          })()}
          {page === "rent" && (() => {
            const rows=entries.filter((e:any)=>e.kind==="out"&&(String(e.tag||"").includes("کرایه")||String(e.title||"").includes("کرایه")||String(e.detail||"").includes("کرایه"))).sort((a:any,b:any)=>String(a.date).localeCompare(String(b.date)));
            const total=rows.reduce((n:number,e:any)=>n+Number(e.amount||0),0);
            return <section className="panel">
              <div className="panel-head"><div><h2>دفتر کرایه مغازه</h2><p>جدول پرداخت‌ها؛ برای ویرایش هر ردیف روی همان ردیف بزن.</p></div><button className="btn btn-outline" onClick={()=>setPage("home")}>بازگشت</button></div>
              <div className="account-cards"><div className="panel account-box"><span>جمع کل پرداختی کرایه</span><b>{fmt(total)} تومان</b></div><div className="panel account-box"><span>تعداد پرداخت‌ها</span><b>{fmt(rows.length)} مورد</b></div></div>
              {role==="manager"&&<div className="settlement-card"><h3>ثبت پرداخت کرایه</h3><button className="btn btn-primary" onClick={()=>{setKind("out");setActivityTag("کرایه مغازه");setTitle("کرایه مغازه");setActivityDetail("");setAccountSource("card");setActivityDate(todayISO());setAmount("");setEditingId(null);setShowAdd(true);}}>ثبت واریزی جدید</button></div>}
              <div className="table-wrap" style={{overflowX:"auto",width:"100%"}}>
                <table className="data-table rent-ledger-table" style={{width:"100%",minWidth:"680px",borderCollapse:"collapse",tableLayout:"fixed"}}>
                  <thead><tr><th style={{textAlign:"center",width:"7%"}}>ردیف</th><th style={{textAlign:"right",width:"35%"}}>دوره اجاره / توضیحات</th><th style={{textAlign:"center",width:"19%"}}>تاریخ پرداخت</th><th style={{textAlign:"center",width:"18%"}}>روش پرداخت</th><th style={{textAlign:"left",width:"21%"}}>مبلغ (تومان)</th></tr></thead>
                  <tbody>{rows.map((e:any,i:number)=><tr key={e.id} onClick={()=>role==="manager"&&editEntry(e)} title={role==="manager"?"برای ویرایش این ردیف بزن":"اطلاعات پرداخت کرایه"} style={{cursor:role==="manager"?"pointer":"default"}}>
                    <td style={{textAlign:"center"}}>{fmt(i+1)}</td>
                    <td style={{textAlign:"right",whiteSpace:"normal"}}>{e.detail||e.title}</td>
                    <td style={{textAlign:"center",whiteSpace:"nowrap"}}>{jalali(e.date)}</td>
                    <td style={{textAlign:"center",whiteSpace:"nowrap"}}>{e.account==="card"?"کارت فروشگاه":e.account==="cash"?"نقدی":e.account==="transit"?"وجه در راه":"نامشخص"}</td>
                    <td style={{textAlign:"left",whiteSpace:"nowrap",fontWeight:700}}>{fmt(e.amount)}</td>
                  </tr>)}
                  {rows.length===0&&<tr><td colSpan={5} style={{textAlign:"center"}}>هنوز پرداخت کرایه ثبت نشده است.</td></tr>}</tbody>
                </table>
              </div>
            </section>;
          })()}
          {page === "peopleAccounts" && (() => {
            const personLabel = personAccountPerson === "manager" ? "مدیر" : "شریک";
            const records = personAccountEvents.filter((e:any) => e.person === personAccountPerson && e.kind === "record");
            const payments = personAccountEvents.filter((e:any) => e.person === personAccountPerson && e.kind === "payment");
            const remainingFor = (record:any) => Math.max(0, Number(record.amount || 0) - payments.filter((p:any) => p.targetId === record.id).reduce((n:number,p:any) => n + Number(p.amount || 0), 0));
            const totalClaim = records.filter((r:any) => r.direction === "claim").reduce((n:number,r:any) => n + remainingFor(r), 0);
            const totalDebt = records.filter((r:any) => r.direction === "debt").reduce((n:number,r:any) => n + remainingFor(r), 0);
            const normalizeMoney = (v:string) => Number(String(v || "").replace(/[۰-۹]/g,d=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g,d=>String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[٬,،\\s]/g,""));
            if (personAccountView === "select") return <section className="panel"><div className="panel-head"><div><h2>طلب و بدهی</h2><p>حساب موردنظر را انتخاب کن</p></div><button className="btn btn-outline" onClick={()=>setPage("home")}>بازگشت</button></div><div className="account-cards"><button className="panel account-box account-box-button" onClick={()=>{setPersonAccountPerson("manager");setPersonAccountView("detail");}}><b>مدیر</b><small>مشاهده طلب‌ها، بدهی‌ها و پرداخت‌ها</small></button><button className="panel account-box account-box-button" onClick={()=>{setPersonAccountPerson("partner");setPersonAccountView("detail");}}><b>شریک</b><small>مشاهده طلب‌ها، بدهی‌ها و پرداخت‌ها</small></button></div></section>;
            return <section className="panel">
              <div className="panel-head"><div><h2>دفتر حساب مدیر و شریک</h2><p>طلب‌ها، بدهی‌ها و پرداخت‌های هر شخص با تاریخ و ماندهٔ دقیق</p></div><button className="btn btn-outline" onClick={()=>setPage("home")}>بازگشت</button></div>
              <div className="account-cards">
                <button className={personAccountPerson==="manager"?"btn btn-primary":"btn btn-outline"} onClick={()=>setPersonAccountPerson("manager")}>مدیر</button>
                <button className={personAccountPerson==="partner"?"btn btn-primary":"btn btn-outline"} onClick={()=>setPersonAccountPerson("partner")}>شریک</button>
              </div>
              <div className="account-cards">
                <div className="panel account-box"><span>طلب از دیگران</span><b>{fmt(totalClaim)} تومان</b></div>
                <div className="panel account-box"><span>بدهی به دیگران</span><b>{fmt(totalDebt)} تومان</b></div>
              </div>
              {role === "manager" && <div className="settlement-card">
                <h3>ثبت رویداد برای {personLabel}</h3>
                <label>نوع حساب<select className="form-input" value={personAccountDirection} onChange={e=>setPersonAccountDirection(e.target.value as "claim"|"debt")}><option value="claim">طلب از</option><option value="debt">بدهی به</option></select></label>
                <label>نام شخص / طرف حساب<input className="form-input" value={personAccountCounterparty} onChange={e=>setPersonAccountCounterparty(e.target.value)} placeholder="نام شخص را وارد کن"/></label>
                <label>مبلغ (تومان)<input className="form-input" inputMode="numeric" value={personAccountAmount} onChange={e=>setPersonAccountAmount(e.target.value)} placeholder="مبلغ"/></label>
                <label>تاریخ<PersianDateInput value={personAccountDate} onChange={setPersonAccountDate}/><small className="date-hint">تاریخ شمسی: {jalali(personAccountDate)}</small></label>
                <label>شرح (اختیاری)<input className="form-input" value={personAccountNote} onChange={e=>setPersonAccountNote(e.target.value)} placeholder="توضیحات رویداد"/></label>
                <button className="btn btn-primary" disabled={!personAccountCounterparty.trim() || normalizeMoney(personAccountAmount)<=0} onClick={()=>{
                  const amountValue=normalizeMoney(personAccountAmount);
                  const row={id:"pa-"+Date.now()+"-"+Math.random().toString(36).slice(2,8),person:personAccountPerson,kind:"record",direction:personAccountDirection,counterparty:personAccountCounterparty.trim(),amount:amountValue,date:personAccountDate,note:personAccountNote.trim(),createdAt:new Date().toISOString()};
                  setPersonAccountEvents(v=>[row,...v]);setPersonAccountCounterparty("");setPersonAccountAmount("");setPersonAccountNote("");notify("رویداد حساب "+personLabel+" ثبت شد.");
                }}>ثبت طلب / بدهی</button>
              </div>}
              <div className="panel-head"><h3>سوابق {personLabel}</h3></div>
              {[...records].sort((a:any,b:any)=>String(b.date).localeCompare(String(a.date))).map((record:any)=><div className="sales-day-detail" key={record.id}>
                <div className="sales-day-detail-head"><b>{record.direction==="claim"?"طلب از":"بدهی به"} {record.counterparty}</b><span>{jalali(record.date)}</span></div>
                <div>مبلغ اولیه: {fmt(record.amount)} تومان</div><div>مانده: <b>{fmt(remainingFor(record))} تومان</b></div>
                {record.note && <small>{record.note}</small>}
                {payments.filter((p:any)=>p.targetId===record.id).map((p:any)=><div className="sales-detail-line" key={p.id}><span>پرداخت / تسویه · {jalali(p.date)}</span><b>{fmt(p.amount)} تومان</b></div>)}
                {role==="manager" && remainingFor(record)>0 && <div className="settlement-tools"><label>مبلغ پرداخت / تسویه<input className="form-input" inputMode="numeric" value={personAccountPaymentDrafts[record.id]?.amount||""} onChange={e=>setPersonAccountPaymentDrafts(v=>({...v,[record.id]:{amount:e.target.value,date:v[record.id]?.date||todayISO()}}))}/></label><label>تاریخ پرداخت<PersianDateInput value={personAccountPaymentDrafts[record.id]?.date||todayISO()} onChange={date=>setPersonAccountPaymentDrafts(v=>({...v,[record.id]:{amount:v[record.id]?.amount||"",date}}))}/><small className="date-hint">تاریخ شمسی: {jalali(personAccountPaymentDrafts[record.id]?.date||todayISO())}</small></label><button className="btn btn-outline" disabled={normalizeMoney(personAccountPaymentDrafts[record.id]?.amount||"")<=0 || normalizeMoney(personAccountPaymentDrafts[record.id]?.amount||"")>remainingFor(record)} onClick={()=>{
                  const draft=personAccountPaymentDrafts[record.id];const amountValue=normalizeMoney(draft?.amount||"");if(!draft||amountValue<=0||amountValue>remainingFor(record))return;
                  setPersonAccountEvents(v=>[{id:"pap-"+Date.now()+"-"+Math.random().toString(36).slice(2,8),person:personAccountPerson,kind:"payment",targetId:record.id,amount:amountValue,date:draft.date,createdAt:new Date().toISOString()},...v]);
                  setPersonAccountPaymentDrafts(v=>({...v,[record.id]:{amount:"",date:draft.date}}));notify("پرداخت ثبت شد و مانده به‌روزرسانی شد.");
                }}>ثبت پرداخت</button><button className="btn btn-primary" onClick={()=>{
                  const rest=remainingFor(record);setPersonAccountEvents(v=>[{id:"pap-"+Date.now()+"-"+Math.random().toString(36).slice(2,8),person:personAccountPerson,kind:"payment",targetId:record.id,amount:rest,date:personAccountPaymentDrafts[record.id]?.date||todayISO(),createdAt:new Date().toISOString(),note:"تسویه کامل"},...v]);notify("تسویه کامل ثبت شد.");
                }}>تسویه کامل</button></div>}
              </div>)}
              {records.length===0 && <p className="empty-sales">هنوز برای {personLabel} طلب یا بدهی ثبت نشده است.</p>}
            </section>;
          })()}
          {page === "accounts" && (
            <>
              {role === "manager" && (
                <section className="panel opening-balance-panel">
                  <div className="panel-head">
                    <div>
                      <h2>موجودی اول دوره</h2>
                      <p>
                        مانده واقعی هر حساب را وارد کن؛ تراکنش‌های ثبت‌شده به این مبالغ اضافه یا از
                        آن‌ها کم می‌شوند.
                      </p>
                    </div>
                    <button
                      className="btn btn-outline"
                      onClick={() => {
                        setOpeningDraft({
                          cash: String(openingBalances.cash),
                          card: String(openingBalances.card),
                          transit: String(openingBalances.transit),
                        });
                        setOpeningEditorOpen((v) => !v);
                      }}
                    >
                      <Edit3 size={15} /> {openingEditorOpen ? "بستن" : "تنظیم موجودی"}
                    </button>
                  </div>
                  {!openingBalancesConfigured && (
                    <p className="opening-warning">
                      موجودی اول دوره هنوز ثبت نشده؛ ارقام حساب‌ها فعلاً صفر هستند.
                    </p>
                  )}
                  {openingEditorOpen && (
                    <div className="opening-balance-editor">
                      {(
                        [
                          ["cash", "موجودی نقدی"],
                          ["card", "موجودی کارت فروشگاه"],
                          ["transit", "وجوه در راه کارت‌خوان"],
                        ] as [AccountSource, string][]
                      ).map(([key, label]) => (
                        <label className="opening-balance-field" key={key}>
                          <span>{label} (تومان)</span>
                          <input
                            inputMode="numeric"
                            type="number"
                            min="0"
                            value={openingDraft[key]}
                            onChange={(e) =>
                              setOpeningDraft((v) => ({ ...v, [key]: e.target.value }))
                            }
                            placeholder="مبلغ را وارد کن"
                          />
                        </label>
                      ))}
                      <div className="opening-balance-actions">
                        <button
                          className="btn btn-primary"
                          onClick={() => {
                            const values = Object.fromEntries(
                              (Object.keys(emptyBalances) as AccountSource[]).map((key) => [
                                key,
                                Number(openingDraft[key].replaceAll(",", "").replaceAll("٬", "")),
                              ]),
                            ) as AccountBalances;
                            if (
                              Object.values(values).some(
                                (value) => !Number.isFinite(value) || value < 0,
                              )
                            ) {
                              notify("مبلغ‌ها باید عدد معتبر و صفر یا بیشتر باشند");
                              return;
                            }
                            setOpeningBalances(values);
                            setOpeningBalancesConfigured(true);
                            setOpeningEditorOpen(false);
                            notify("موجودی اول دوره ذخیره شد");
                          }}
                        >
                          <Save size={15} /> ذخیره موجودی‌ها
                        </button>
                        <button
                          className="btn btn-outline"
                          onClick={() => setOpeningEditorOpen(false)}
                        >
                          انصراف
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              )}
              <div className="account-cards">
                {role === "manager" ? <>
                  <button className="panel account-box account-box-button" onClick={() => openAccountEditor("card")} type="button"><CreditCard /><span>موجودی کارت فروشگاه</span><b>{fmt(accountBalances.card)} تومان</b><small>برای ویرایش موجودی لمس کن</small></button>
                  <button className="panel account-box account-box-button" onClick={() => openAccountEditor("cash")} type="button"><Wallet /><span>موجودی نقدی</span><b>{fmt(accountBalances.cash)} تومان</b><small>برای ویرایش موجودی لمس کن</small></button>
                </> : <>
                  <div className="panel account-box"><CreditCard /><span>موجودی کارت فروشگاه</span><b>{fmt(accountBalances.card)} تومان</b><small>فقط مشاهده</small></div>
                  <div className="panel account-box"><Wallet /><span>موجودی نقدی</span><b>{fmt(accountBalances.cash)} تومان</b><small>فقط مشاهده</small></div>
                </>}
                <button type="button" className="panel account-box account-box-button" onClick={() => { setPersonBalanceDraft(personBalances); document.querySelector(".person-balance-editor")?.scrollIntoView({ behavior: "smooth", block: "center" }); }}>
                  <Activity />
                  <span>طلب و بدهی مدیر و شریک</span>
                  <b>{fmt(Math.abs(personBalances.manager) + Math.abs(personBalances.partner))} تومان</b>
                  <small>برای مشاهده و ویرایش حساب مدیر و شریک لمس کن</small>
                </button>
              </div>
              <section className="panel account-obligations">
                <div className="panel-head">
                  <div>
                    <h2>بدهی‌ها و طلب‌های فروشگاه</h2>
                    <p>مانده فاکتورهای خرید، فروش‌های نسیه و حساب مدیر و شریک</p>
                  </div>
                </div>
                <div className="account-cards">
                  <div className="panel account-box">
                    <ReceiptText />
                    <span>بدهی به فروشنده‌ها</span>
                    <b>{fmt(supplierDebt)} تومان</b>
                    <small>مانده فاکتورهای خرید ثبت‌شده</small>
                  </div>
                  <div className="panel account-box">
                    <TrendingUp />
                    <span>نسیه‌ها / طلب از مشتری</span>
                    <b>{fmt(creditSales)} تومان</b>
                    <small>فروش‌های نسیه و مانده فاکتور فروش</small>
                  </div>
                </div>
                {role === "manager" && <div className="settlement-tools">
                  <div className="settlement-card">
                    <h3>وصول نسیه مشتریان</h3>
                    <p>مانده فعلی: <b>{fmt(creditSales)} تومان</b></p>
                    <label>مبلغ دریافتی (تومان)<input className="form-input" type="number" inputMode="numeric" value={creditPaymentAmount} onChange={e=>setCreditPaymentAmount(e.target.value)} placeholder="مبلغ پرداخت‌شده"/></label>
                    <label>واریز به حساب<select className="form-input" value={creditPaymentAccount} onChange={e=>setCreditPaymentAccount(e.target.value as AccountSource)}><option value="cash">موجودی نقدی</option><option value="card">کارت فروشگاه</option></select></label>
                    <button className="btn btn-primary" disabled={creditSales<=0} onClick={()=>registerCreditCollection(false)}>ثبت دریافت نسیه</button>
                    <button className="btn btn-outline" disabled={creditSales<=0} onClick={()=>registerCreditCollection(true)}>تسویه کامل و صفر کردن نسیه‌ها</button>
                  </div>
                  <div className="settlement-card">
                    <h3>پرداخت بدهی فروشگاه</h3>
                    <p>مانده فعلی: <b>{fmt(supplierDebt)} تومان</b></p>
                    <label>مبلغ پرداختی (تومان)<input className="form-input" type="number" inputMode="numeric" value={supplierPaymentAmount} onChange={e=>setSupplierPaymentAmount(e.target.value)} placeholder="مبلغ پرداخت‌شده"/></label>
                    <label>کسر از حساب<select className="form-input" value={supplierPaymentAccount} onChange={e=>setSupplierPaymentAccount(e.target.value as AccountSource)}><option value="card">کارت فروشگاه</option><option value="cash">موجودی نقدی</option></select></label>
                    <button className="btn btn-primary" disabled={supplierDebt<=0} onClick={()=>registerSupplierPayment(false)}>ثبت پرداخت و کسر از موجودی</button>
                    <button className="btn btn-outline" disabled={supplierDebt<=0} onClick={()=>registerSupplierPayment(true)}>پرداخت کل بدهی</button>
                  </div>
                </div>}
                <div className="person-balance-editor">
                  {(
                    [
                      ["manager", "حساب مدیر"],
                      ["partner", "حساب شریک"],
                    ] as [keyof PersonBalances, string][]
                  ).map(([key, label]) => (
                    <div className="person-balance-row" key={key}>
                      <div>
                        <b>{label}</b>
                        <small>
                          {personBalances[key] > 0
                            ? "فروشگاه به این شخص بدهکار است"
                            : personBalances[key] < 0
                              ? "این شخص به فروشگاه بدهکار است"
                              : "حساب تسویه است"}
                        </small>
                      </div>
                      {role === "manager" ? <>
                        <label>
                          <span>مبلغ خالص (تومان)</span>
                          <input type="number" inputMode="numeric" value={personBalanceDraft[key]} onChange={(e) => setPersonBalanceDraft((v) => ({ ...v, [key]: Number(e.target.value) || 0 }))}/>
                        </label>
                        <button className="btn btn-outline" onClick={() => { setPersonBalances((v) => ({ ...v, [key]: Number(personBalanceDraft[key]) || 0 })); notify(`حساب ${key === "manager" ? "مدیر" : "شریک"} ذخیره شد`); }}>ذخیره</button>
                      </> : <strong>{fmt(personBalances[key])} تومان</strong>}
                      {role === "manager" && (
                        <button
                          className="icon-btn"
                          title="حذف مانده"
                          onClick={() => {
                            setPersonBalances((v) => ({ ...v, [key]: 0 }));
                            setPersonBalanceDraft((v) => ({ ...v, [key]: 0 }));
                            notify("مانده حساب پاک شد");
                          }}
                        >
                          <X size={15} />
                        </button>
                      )}
                    </div>
                  ))}
                  <small className="date-hint">
                    عدد مثبت: فروشگاه بدهکار است · عدد منفی: مدیر یا شریک به فروشگاه بدهکار است.
                  </small>
                </div>
              </section>
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>حساب اشخاص</h2>
                    <p>بدهکاران، بستانکاران و تأمین‌کنندگان</p>
                  </div>
                  {role === "manager" && <button className="btn btn-primary" onClick={() => notify("فرم حساب اشخاص در نسخه بعدی تکمیل می‌شود")}>افزودن شخص</button>}
                </div>
                <div className="person-row">
                  <div className="person-avatar"><MinimalLogo /></div>
                  <div>
                    <b>مرتضی</b>
                    <small>بدهی مرتضی به کارت فروشگاه</small>
                  </div>
                  <strong>۲۹,۰۰۰,۰۰۰ تومان</strong>
                  <span className="soft-badge">بدهکار به فروشگاه</span>
                </div>
              </section>
            </>
          )}
          {page === "inventory" && (
            <>
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>
                      <Boxes size={18} /> کاتالوگ محصولات و موجودی
                    </h2>
                    <p>دسته‌بندی، قیمت خرید و فروش، تخفیف و موجودی هر کالا</p>
                  </div>
                  {role === "manager" && (
                    <div className="panel-actions" style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                      <button className="btn btn-outline" type="button" onClick={() => { setInvoiceType("purchase"); setPage("purchases"); setTimeout(() => fileRef.current?.click(), 150); }}>
                        <Sparkles size={15} /> ثبت با عکس فاکتور (تینا)
                      </button>
                      <button className="btn btn-primary" onClick={() => openProduct()}>
                        <Plus size={15} /> افزودن دستی کالا
                      </button>
                      <button className="btn btn-outline" type="button" onClick={() => {
                        if (!selectedDiscountIds.length) { notify("ابتدا محصولات موردنظر را از فهرست انتخاب کن."); return; }
                        setDiscountProduct(null); setDiscountCategory(""); setDiscountValue("10"); setDiscountUntil(tehranTodayISO()); setDiscountUntilJalali(jalaliDateInput(tehranTodayISO()));
                      }}>
                        <Tag size={15} /> پیشنهاد ویژه گروهی ({fmt(selectedDiscountIds.length)})
                      </button>
                    </div>
                  )}
                </div>
                <div className="search-box catalog-search">
                  <Search size={16} />
                  <input
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="جستجوی نام محصول در کاتالوگ..."
                  />
                </div>
                {role === "partner" ? (
                  <nav className="partner-category-bar" aria-label="دسته‌بندی محصولات">
                    {["همه محصولات", ...categories].map((category) => {
                      const value = category === "همه محصولات" ? "همه دسته‌ها" : category;
                      return (
                        <button
                          key={category}
                          type="button"
                          className={selectedCategory === value ? "active" : ""}
                          onClick={() => setSelectedCategory(value)}
                        >
                          {category}
                        </button>
                      );
                    })}
                  </nav>
                ) : (
                  <div className="category-picker-wrap">
                    <button
                      className="category-picker"
                      onClick={() => setCategoryMenuOpen((v) => !v)}
                      aria-expanded={categoryMenuOpen}
                    >
                      <span>{selectedCategory}</span>
                      <ChevronDown size={17} />
                    </button>
                    {categoryMenuOpen && (
                      <div className="category-dropdown-menu">
                        {["همه دسته‌ها", ...categories].map((category) => (
                          <button
                            key={category}
                            className={selectedCategory === category ? "selected" : ""}
                            onClick={() => {
                              setSelectedCategory(category);
                              setCategoryMenuOpen(false);
                            }}
                          >
                            {category}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {role === "manager" && selectedCategory !== "همه دسته‌ها" && (
                  <button
                    className="btn btn-outline category-discount"
                    onClick={() => {
                      setDiscountProduct(null);
                      setSelectedDiscountIds([]);
                      setDiscountCategory(selectedCategory);
                      setDiscountValue("10");
                      setDiscountUntil(tehranTodayISO());
                    }}
                  >
                    تخفیف برای کل دسته «{selectedCategory}»
                  </button>
                )}
                {role === "manager" && (
                  <div className="price-mode-panel">
                    <b>قیمت‌گذاری گروهی بر اساس قیمت خرید</b>
                    <div className="detail-grid">
                      <label className="field-label">
                        محدوده اعمال
                        <select className="form-input" value={bulkTarget} onChange={(e) => setBulkTarget(e.target.value)}>
                          <option value="همه دسته‌ها">تمام محصولات</option>
                          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </label>
                      <label className="field-label">
                        درصد سود
                        <input className="form-input" type="number" inputMode="decimal" min="0" max="1000" value={bulkMarkup} onChange={(e) => setBulkMarkup(e.target.value)} />
                      </label>
                    </div>
                    <button className="btn btn-primary" type="button" onClick={() => {
                      const pct = Number(bulkMarkup);
                      if (!Number.isFinite(pct) || pct < 0 || pct > 1000) { notify("درصد سود باید بین صفر تا ۱۰۰۰ باشد."); return; }
                      const targets = products.filter((p) => (bulkTarget === "همه دسته‌ها" || p.category === bulkTarget) && p.buy > 0);
                      if (!targets.length) { notify("در این محدوده کالایی با قیمت خرید ثبت‌شده پیدا نشد."); return; }
                      if (!window.confirm(`قیمت فروش ${targets.length} کالا بر اساس ${fmt(pct)}٪ سود محاسبه و جایگزین شود؟`)) return;
                      const ids = new Set(targets.map((p) => p.id));
                      setProducts((current) => current.map((p) => ids.has(p.id) ? { ...p, sell: Math.round(p.buy * (1 + pct / 100)), sellManual: true } : p));
                      setPriceMode("");
                      notify(`قیمت فروش ${targets.length} کالا با سود ${fmt(pct)}٪ ثبت شد.`);
                    }}>اعمال درصد و ذخیره قیمت‌ها</button>
                    <small>قیمت‌ها بر اساس قیمت خرید هر کالا محاسبه می‌شوند. بعداً می‌توانی قیمت هر محصول را جداگانه ویرایش کنی.</small>
                  </div>
                )}
                <div className="product-list">
                  {visibleProducts.map((p) => (
                    <div className="product-row" key={p.id}>
                      {role === "manager" && (
                        <label className="discount-select-check" title="انتخاب برای پیشنهاد ویژه">
                          <input type="checkbox" aria-label={`انتخاب ${p.name} برای تخفیف`} checked={selectedDiscountIds.includes(p.id)} onChange={(e) => setSelectedDiscountIds(current => e.target.checked ? [...current, p.id] : current.filter(id => id !== p.id))} />
                          <span>انتخاب</span>
                        </label>
                      )}
                      <div className="product-symbol">
                        {p.imageUrl ? <img src={p.imageUrl} alt={p.name} style={{width:"100%",height:"100%",objectFit:"cover",borderRadius:10}} /> : <Boxes size={19} />}
                      </div>
                      <div className="product-info">
                        <b>{p.name}</b>
                        <small>
                          {p.category} · موجودی: {fmt(p.stock)} عدد
                        </small>
                        {role === "partner" ? (
                          <div className="partner-product-prices">
                            <div className="partner-price-cell">
                              <span>قیمت خرید</span>
                              <b>{p.buy > 0 ? `${fmt(p.buy)} تومان` : "ثبت نشده"}</b>
                            </div>
                            <div className="partner-price-cell sale">
                              <span>قیمت فروش</span>
                              <b>{sellingPrice(p) !== null ? `${fmt(sellingPrice(p)! * (isDiscountActive(p.discount, p.discountUntil) ? (100 - p.discount) / 100 : 1))} تومان` : "تعیین نشده"}</b>
                            </div>
                          </div>
                        ) : (
                          <div className="product-prices">
                            {sellingPrice(p) !== null && <strong>{fmt(sellingPrice(p)! * (isDiscountActive(p.discount, p.discountUntil) ? (100 - p.discount) / 100 : 1))} تومان</strong>}
                            {isDiscountActive(p.discount, p.discountUntil) && <span className="discount-chip">{fmt(p.discount)}٪ تخفیف تا {jalali(p.discountUntil)}</span>}
                          </div>
                        )}
                        {role === "manager" && (() => {
                          const rating = managerRatings[p.id];
                          if (!rating) return <small style={{display:"block",marginTop:6,color:"var(--muted)"}}>در حال دریافت امتیاز مشتریان…</small>;
                          const shown = rating.overrideRating ?? rating.averageRating;
                          return <div style={{marginTop:8,padding:"8px 10px",borderRadius:10,background:"var(--surface-2, rgba(127,127,127,.08))"}}>
                            <div style={{display:"flex",alignItems:"center",gap:7,flexWrap:"wrap"}}>
                              <b style={{fontSize:12}}>امتیاز مشتریان:</b>
                              <span style={{fontSize:12}}>{rating.averageRating.toFixed(1)} از ۵ · {fmt(rating.ratingCount)} رأی</span>
                              {rating.overrideRating !== null && <small style={{color:"var(--accent,#b8860b)"}}>امتیاز دستی فعال: {rating.overrideRating.toFixed(1)}</small>}
                            </div>
                            <div style={{display:"flex",alignItems:"center",gap:4,marginTop:5}}>
                              {[1,2,3,4,5].map(n => <button key={n} type="button" className="icon-btn" title={`تنظیم امتیاز نمایشی روی ${n} از ۵`} aria-label={`تنظیم امتیاز روی ${n}`} onClick={() => setManagerProductRating(p,n)} style={{color:shown>=n?"#e5a000":"var(--muted)",fontSize:22,width:30,height:30,padding:0}}>★</button>)}
                              <button type="button" className="btn btn-outline" onClick={() => setManagerProductRating(p,null)} style={{fontSize:11,padding:"5px 8px"}}>بازگشت به میانگین</button>
                            </div>
                            <small style={{display:"block",marginTop:3,color:"var(--muted)"}}>امتیاز نمایشی در لینک مشتریان: {shown.toFixed(1)} از ۵</small>
                          </div>;
                        })()}
                      </div>
                      {role === "manager" && (
                        <button
                          className="icon-btn"
                          onClick={() => {
                            setDiscountCategory("");
                            setSelectedDiscountIds([]);
                            setDiscountProduct(p.id);
                            setDiscountValue(String(p.discount || 10));
                            setDiscountUntil(p.discountUntil || tehranTodayISO()); setDiscountUntilJalali(jalaliDateInput(p.discountUntil || tehranTodayISO()));
                          }}
                          title="تخفیف زمان‌دار"
                        >
                          <Tag size={17} />
                        </button>
                      )}
                      <button
                        className="icon-btn"
                        onClick={() => openProduct(p)}
                        title={role === "partner" ? "ویرایش قیمت فروش" : "ویرایش کالا"}
                      >
                        <Edit3 size={17} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
              {productModalOpen && (
                <div className="modal-backdrop">
                  <div className="modal">
                    <div className="modal-head">
                      <div>
                        <span className="eyebrow">مدیریت کالا</span>
                        <h2>ویرایش محصول</h2>
                      </div>
                      <button className="icon-btn" onClick={() => setProductModalOpen(false)}>
                        <X size={19} />
                      </button>
                    </div>
                    <label className="field-label">نام محصول</label>
                    <input
                      className="form-input"
                      value={productName}
                      readOnly={role === "partner"}
                      onChange={(e) => setProductName(e.target.value)}
                    />
                    {role === "manager" && (
                      <>
                        <label className="field-label">دسته‌بندی</label>
                        <select
                          className="form-input"
                          value={productCategory}
                          onChange={(e) => setProductCategory(e.target.value)}
                        >
                          {categories.map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                        <div className="detail-grid">
                          <label className="field-label">
                            موجودی
                            <input
                              className="form-input"
                              inputMode="decimal"
                              value={productStock}
                              onChange={(e) => setProductStock(e.target.value)}
                            />
                          </label>
                          <label className="field-label">
                            قیمت خرید
                            <input
                              className="form-input"
                              inputMode="numeric"
                              value={productBuy}
                              onChange={(e) => setProductBuy(e.target.value)}
                            />
                          </label>
                        </div>
                      </>
                    )}
                    {role === "manager" && (
                      <>
                        <label className="field-label">عکس محصول (حداکثر ۴۰۰ کیلوبایت)
                          <input className="form-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            if (file.size > 400 * 1024) { notify("حجم عکس باید کمتر از ۴۰۰ کیلوبایت باشد."); e.currentTarget.value = ""; return; }
                            const reader = new FileReader();
                            reader.onload = () => setProductImage(String(reader.result || ""));
                            reader.readAsDataURL(file);
                          }} />
                        </label>
                        {productImage && <div style={{display:"flex",alignItems:"center",gap:12,margin:"8px 0"}}><img src={productImage} alt="پیش‌نمایش عکس کالا" style={{width:88,height:88,objectFit:"cover",borderRadius:12}}/><button type="button" className="btn btn-outline" onClick={() => setProductImage(null)}>حذف عکس</button></div>}
                      </>
                    )}
                    <label className="field-label">
                      قیمت فروش دستی (تومان)
                      <input
                        className="form-input"
                        inputMode="numeric"
                        value={productSell}
                        placeholder="قیمت فروش را وارد کن"
                        onChange={(e) => setProductSell(e.target.value)}
                      />
                    </label>
                    <button className="btn btn-primary modal-submit" onClick={saveProduct}>
                      <Save size={16} /> ذخیره محصول
                    </button>
                    {role === "manager" && productEdit && (
                      <button className="btn btn-outline modal-submit" onClick={deleteProduct}>
                        حذف این محصول
                      </button>
                    )}
                  </div>
                </div>
              )}
              {(discountProduct !== null || !!discountCategory || selectedDiscountIds.length > 0) && (
                <div className="modal-backdrop">
                  <div className="modal">
                    <div className="modal-head">
                      <div>
                        <span className="eyebrow">فروش ویژه</span>
                        <h2>
                          {selectedDiscountIds.length
                            ? `پیشنهاد ویژه برای ${fmt(selectedDiscountIds.length)} محصول`
                            : discountCategory
                              ? `تخفیف دسته ${discountCategory}`
                              : "تخفیف زمان‌دار محصول"}
                        </h2>
                      </div>
                      <button
                        className="icon-btn"
                        onClick={() => {
                          setDiscountProduct(null);
                          setDiscountCategory("");
                          setSelectedDiscountIds([]);
                        }}
                      >
                        <X size={19} />
                      </button>
                    </div>
                    <label className="field-label">درصد تخفیف</label>
                    <input
                      className="form-input"
                      inputMode="numeric"
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                    />
                    <label className="field-label">مهلت پایان تخفیف</label>
                    <input
                      className="form-input jalali-date-input"
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      placeholder="۱۴۰۵/۰۹/۳۰"
                      value={discountUntilJalali}
                      onChange={(e) => {
                        const value = e.target.value;
                        setDiscountUntilJalali(value);
                        const iso = jalaliDateToISO(value);
                        if (iso) setDiscountUntil(iso);
                      }}
                      onBlur={() => {
                        const iso = jalaliDateToISO(discountUntilJalali);
                        if (iso) { setDiscountUntil(iso); setDiscountUntilJalali(jalaliDateInput(iso)); }
                      }}
                    />
                    <p className="date-hint">تاریخ را شمسی وارد کن؛ نمونه: ۱۴۰۵/۰۹/۳۰</p>
                    <button className="btn btn-primary modal-submit" onClick={() => { void saveDiscount(); }}>
                      <Save size={16} /> ذخیره تخفیف
                    </button>
                    <button
                      className="btn btn-outline modal-submit"
                      onClick={() => { void saveDiscount(0); }}
                    >
                      حذف تخفیف
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          {page === "calendar" && (
            <CalendarView
              entries={entries}
              invoices={invoiceHistory}
              selectedDay={selectedDay}
              setSelectedDay={setSelectedDay}
              onEditEntry={role === "manager" ? editEntry : undefined}
              onDeleteEntry={role === "manager" ? deleteEntry : undefined}
              onDetailsEntry={setDetailEntry}
              onEditInvoice={role === "manager" ? editInvoiceRecord : undefined}
            />
          )}
          {page === "audit" && (
            <AuditAgent entries={entries} invoices={invoiceHistory} personAccountEvents={personAccountEvents} openingBalances={openingBalances} personBalances={personBalances} />
          )}
          {page === "reports" && (() => {
            const from = reportFrom <= reportTo ? reportFrom : reportTo;
            const to = reportFrom <= reportTo ? reportTo : reportFrom;
            const inRange = entries.filter((e) => e.date >= from && e.date <= to);
            const sales = inRange.filter((e) => e.tag.includes("فروش") && !["مرجوعی فروش", "دریافت فروش", "دریافت اولیه فروش نسیه"].includes(e.tag));
            const salesInvoices = invoiceHistory.filter((r) => r.type === "sale" && r.date >= from && r.date <= to);
            const cardSales = sales.filter((e) => e.tag !== "فروش نسیه" && (e.account === "card" || e.account === "transit" || e.tag.includes("کارت"))).reduce((sum,e)=>sum+e.amount,0) + salesInvoices.reduce((sum,r)=>sum+(r.payments||[]).filter(p=>p.account !== "cash").reduce((a,p)=>a+p.amount,0),0);
            const cashSales = sales.filter((e) => e.tag !== "فروش نسیه" && (e.account === "cash" || e.tag.includes("نقدی"))).reduce((sum,e)=>sum+e.amount,0) + salesInvoices.reduce((sum,r)=>sum+(r.payments||[]).filter(p=>p.account === "cash").reduce((a,p)=>a+p.amount,0),0);
            const creditSales = sales.filter((e) => (e.tag === "فروش نسیه" || (!e.account && e.tag.includes("نسیه"))) && !creditEntryMatchesInvoice(e, salesInvoices)).reduce((sum,e)=>sum+e.amount,0) + salesInvoices.reduce((sum,r)=>sum+Math.max(0,r.total-r.paid),0);
            const purchaseInvoices = invoiceHistory.filter((r) => r.type === "purchase" && r.date >= from && r.date <= to);
            const manualPurchases = inRange.filter((e) => ["خرید کالا", "خرید نسیه", "خرید"].includes(e.tag)).reduce((sum,e)=>sum+e.amount,0);
            const purchaseTotal = purchaseInvoices.reduce((sum,r)=>sum+r.total,0) + manualPurchases;
            const payments = inRange.filter((e) => e.kind === "out").reduce((sum,e)=>sum+e.amount,0);
            const balancesAtEnd: AccountBalances = { ...openingBalances };
            entries.filter((e) => e.date <= to && e.account && !isCreditSaleFaceEntry(e)).forEach((e) => { const key = e.account as AccountSource; balancesAtEnd[key] += e.kind === "in" ? e.amount : -e.amount; });
            const supplierOutstanding = Math.max(0, invoiceHistory.filter((r)=>r.type === "purchase" && r.date <= to).reduce((sum,r)=>sum+Math.max(0,r.total-r.paid),0) + entries.filter((e)=>e.date<=to && e.tag === "خرید نسیه").reduce((sum,e)=>sum+e.amount,0) - entries.filter((e)=>e.date<=to && e.tag === "پرداخت بدهی").reduce((sum,e)=>sum+e.amount,0));
            return <section className="panel report-range-panel">
              <div className="panel-head"><div><h2>گزارش حسابداری در بازه دلخواه</h2><p>از تاریخ شروع تا تاریخ پایان؛ جمع فروش، خرید، پرداخت‌ها و مانده حساب‌ها</p></div></div>
              <div className="report-range-fields"><label>از تاریخ<PersianDateInput value={reportFrom} onChange={setReportFrom}/></label><label>تا تاریخ<PersianDateInput value={reportTo} onChange={setReportTo}/></label></div>
              <div className="report-range-caption">بازه گزارش: {jalali(from)} تا {jalali(to)}</div>
              <div className="report-range-grid">
                <div><span>فروش کارت‌خوان</span><b>{fmt(cardSales)} تومان</b></div>
                <div><span>فروش نقدی</span><b>{fmt(cashSales)} تومان</b></div>
                <div><span>فروش نسیه</span><b>{fmt(creditSales)} تومان</b></div>
                <div className="report-highlight"><span>کل فروش بدون نسیه</span><b>{fmt(cardSales+cashSales)} تومان</b></div>
                <div><span>مبلغ کل خرید جنس</span><b>{fmt(purchaseTotal)} تومان</b></div>
                <div><span>کل پرداختی‌ها</span><b>{fmt(payments)} تومان</b></div>
                <div><span>مانده بدهی به فروشنده‌ها</span><b>{fmt(supplierOutstanding)} تومان</b></div>
                <div><span>مانده حساب مدیر</span><b>{fmt(personBalances.manager)} تومان</b></div>
                <div><span>مانده حساب شریک</span><b>{fmt(personBalances.partner)} تومان</b></div>
                <div><span>موجودی کارت فروشگاه تا پایان بازه</span><b>{fmt(balancesAtEnd.card)} تومان</b></div>
                <div><span>موجودی نقدی تا پایان بازه</span><b>{fmt(balancesAtEnd.cash)} تومان</b></div>
                <div><span>وجوه در راه کارت‌خوان</span><b>{fmt(balancesAtEnd.transit)} تومان</b></div>
              </div>
              <div className="report-range-subhead">گردش‌های ثبت‌شده در این بازه</div>
              <EntryList entries={inRange} onEdit={editEntry} onDetails={setDetailEntry}/>
            </section>;
          })()}
          {page === "webOrders" && (role === "manager" || role === "partner") && (
            <section className="panel">
              <div className="panel-head"><div><h2>سفارش‌های آنلاین</h2><p>فاکتورهای جداگانه مشتریان و وضعیت بررسی هر سفارش · بروزرسانی خودکار هر ۱۰ ثانیه</p></div><div className="web-order-actions"><button className="btn btn-outline" onClick={() => setOrdersRefreshKey(v => v + 1)}>بروزرسانی سفارش‌ها</button><button className="btn btn-outline" onClick={() => window.open("/shop", "_blank")}>مشاهده فروشگاه مشتری</button></div></div>
              {webOrdersError && <div className="soft-badge" role="alert" style={{display:"block",marginBottom:12,color:"#a33"}}>خطای دریافت سفارش‌ها: {webOrdersError}</div>}
              {webOrders.length === 0 ? <div className="empty-state"><ShoppingBag size={30}/><h3>{webOrdersError ? "سفارش‌ها بارگذاری نشدند" : "هنوز سفارشی ثبت نشده"}</h3><p>{webOrdersError ? "خطای بالا را بررسی کن یا دوباره بروزرسانی بزن." : "فروشگاه مشتری را باز کن و یک سفارش آزمایشی بفرست."}</p>{!webOrdersError && <a className="btn btn-primary" href="/shop" target="_blank" rel="noreferrer">باز کردن لینک فروشگاه</a>}</div> : <div className="web-order-list">
                {webOrders.map((order) => <article className="web-order-card online-order-card" key={order.id}>
                  <div className="web-order-top"><div><b>{order.customerName}</b><small>فاکتور شماره {fmt(order.orderNumber || 0)} · {order.phone}</small></div><strong>{fmt(order.total)} تومان</strong></div>
                  <div className="web-order-lines">{order.items.map((item,i)=><div key={`${order.id}-${i}`}><span>{item.name} · {fmt(item.qty)} عدد</span><b>{fmt(item.lineTotal)} تومان</b></div>)}</div>
                  {(order.city||order.address)&&<div className="online-customer-address"><b>آدرس مشتری</b><span>{[order.city,order.address].filter(Boolean).join("، ")}</span></div>}
                  {order.note&&<p>توضیحات: {order.note}</p>}
                  <div className="online-order-status-row"><span className={`online-status status-${order.status}`}>{({pending:"در انتظار بررسی",approved:"تأیید سفارش · منتظر پرداخت",rejected:"رد شده",fulfilled:"ارسال شد",cancelled:"لغو شده"} as Record<string,string>)[order.status] || order.status}</span>{order.paymentReportedAt&&!order.paymentVerifiedAt&&<span className="online-status status-payment-reported">مشتری اعلام پرداخت کرده</span>}{order.paymentVerifiedAt&&<span className="online-status status-payment-verified">پرداخت تأیید شده</span>}</div>
                  {order.receiptImageData&&<div className="online-receipt"><div><b>فیش پرداخت مشتری</b><small>عکس فیش همراه اعلام پرداخت دریافت شده</small></div><button type="button" className="online-receipt-link" onClick={()=>setExpandedReceiptOrderId(v=>v===order.id?null:order.id)}><img src={order.receiptImageData} alt={`پیش‌نمایش فیش فاکتور ${order.orderNumber}`} /><span>{expandedReceiptOrderId===order.id?"بستن فیش":"مشاهده فیش"}</span></button>{expandedReceiptOrderId===order.id&&<div className="online-receipt-viewer" role="dialog" aria-modal="true" aria-label="تصویر فیش پرداخت"><button type="button" className="online-receipt-close" onClick={()=>setExpandedReceiptOrderId(null)}>بستن تصویر ✕</button><img src={order.receiptImageData} alt={`فیش پرداخت کامل فاکتور ${order.orderNumber}`} /></div>}</div>}
                  <p className="online-order-total">مبلغ کامل فاکتور: <b>{fmt(order.total)} تومان</b></p>
                  <div className="web-order-actions online-order-actions"><a href={`tel:${order.phone}`} className="btn btn-outline">تماس با مشتری</a>
                    {order.status === "pending" && <><button className="btn btn-order-approve" onClick={() => reviewWebOrder(order,"approved")}>تأیید سفارش</button><button className="btn btn-order-reject" onClick={() => reviewWebOrder(order,"rejected")}>رد سفارش</button></>}
                    {order.status === "approved" && order.paymentReportedAt && !order.paymentVerifiedAt && <button className="btn btn-order-payment" disabled={payingOrderId===order.id} onClick={()=>confirmOnlinePayment(order)}>{payingOrderId===order.id?"در حال بررسی…":"تأیید دریافت وجه کامل"}</button>}
                    {order.status === "approved" && order.paymentVerifiedAt && <button className="btn btn-order-ship" onClick={()=>markOnlineOrderSent(order)}>ثبت ارسال سفارش</button>}
                    {order.status === "pending" && <button className="btn btn-order-muted" onClick={() => reviewWebOrder(order,"cancelled")}>لغو سفارش</button>}
                    {(["pending", "rejected", "cancelled"].includes(order.status)) && <button className="btn btn-order-muted" onClick={() => deleteWebOrder(order)}>حذف</button>}
                  </div>
                </article>)}
              </div>}
              <div className="panel-head" style={{marginTop:24}}><div><h2>مشتریان فروشگاه</h2><p>سوابق هر مشتری فقط در پنل مدیریت و شریک نمایش داده می‌شود.</p></div><b>{fmt(cloudCustomers.length)} مشتری فعال</b></div>
              {cloudCustomers.length === 0 ? <div className="empty-state"><h3>هنوز مشتری‌ای ثبت نشده</h3><p>با ثبت اولین سفارش یا درخواست مشتری، اطلاعات او اینجا نمایش داده می‌شود.</p></div> : <div className="web-order-list">{cloudCustomers.map((customer:any) => {
                const history = webOrders.filter(o => o.customerId === customer.id);
                const customerRequests = cloudRequests.filter((r:any) => r.customer_id === customer.id);
                const editing = editingCustomerId === customer.id;
                const expanded = expandedCustomerId === customer.id;
                return <article className="web-order-card" key={customer.id}>
                  <div className="web-order-top"><div><b>{customer.name}</b><small>{customer.phone} · {customer.city || "شهر ثبت نشده"}</small></div><strong>{fmt(history.length)} سفارش</strong></div>
                  <div className="web-order-actions"><button className="btn btn-outline" onClick={() => setExpandedCustomerId(expanded ? null : customer.id)}>{expanded ? "بستن سوابق" : "مشاهده سوابق"}</button><button className="btn btn-outline" onClick={() => editing ? setEditingCustomerId(null) : startCustomerEdit(customer)}>{editing ? "انصراف" : "ویرایش اطلاعات"}</button><button className="btn btn-outline" onClick={() => archiveCustomer(customer)}>حذف مشتری</button></div>
                  {editing && <div className="shop-customer" style={{marginTop:12}}><input className="form-input" value={customerDraft.name} onChange={e=>setCustomerDraft(v=>({...v,name:e.target.value}))} placeholder="نام مشتری"/><input className="form-input" value={customerDraft.phone} onChange={e=>setCustomerDraft(v=>({...v,phone:e.target.value}))} placeholder="شماره موبایل"/><input className="form-input" value={customerDraft.city} onChange={e=>setCustomerDraft(v=>({...v,city:e.target.value}))} placeholder="شهر"/><input className="form-input" value={customerDraft.address} onChange={e=>setCustomerDraft(v=>({...v,address:e.target.value}))} placeholder="آدرس"/><button className="btn btn-primary" onClick={()=>saveCustomerEdit(customer.id)}>ذخیره تغییرات</button></div>}
                  {expanded && <div style={{marginTop:14}}><b>سوابق سفارش‌ها</b>{history.length ? history.map(o=><div key={o.id} className="web-order-lines"><span>سفارش · {new Date(o.createdAt).toLocaleDateString("fa-IR-u-ca-persian")} · {o.status}</span><b>{fmt(o.total)} تومان</b></div>) : <p>سفارشی برای این مشتری ثبت نشده.</p>}<b style={{display:"block",marginTop:12}}>درخواست کالا</b>{customerRequests.length ? customerRequests.map((r:any)=><div key={r.id} className="web-order-lines"><span>{r.product_name} · {r.status}</span><small>{new Date(r.created_at).toLocaleDateString("fa-IR-u-ca-persian")}</small></div>) : <p>درخواست کالایی ثبت نشده.</p>}</div>}
                </article>;
              })}</div>}
            </section>
          )}
          {page === "missingOrders" && (role === "manager" || role === "partner") && (
            <section className="panel">
              <div className="panel-head">
                <div>
                  <h2>سفارشات ناموجود</h2>
                  <p>درخواست کالاهایی که فعلاً در کاتالوگ موجود نیستند؛ نام، برند، توضیحات و عکس مشتری اینجا نمایش داده می‌شود.</p>
                </div>
                <div className="web-order-actions">
                  <span className="soft-badge" style={{background:"#fee2e2",color:"#b91c1c",border:"1px solid #fecaca",fontWeight:800}}>{fmt(cloudRequests.length)} درخواست</span>
                  <button className="btn btn-primary" style={{background:"linear-gradient(135deg,#0f766e,#14b8a6)",borderColor:"#0f766e",color:"#fff"}} onClick={() => setOrdersRefreshKey(v => v + 1)}>⟳ بروزرسانی</button>
                </div>
              </div>
              {cloudRequests.length === 0 ? (
                <div className="empty-state"><Search size={30}/><h3>درخواست ناموجودی ثبت نشده</h3><p>وقتی مشتری کالایی خارج از کاتالوگ درخواست کند، اینجا نمایش داده می‌شود.</p></div>
              ) : (
                <div className="web-order-list">
                  {cloudRequests.map((req:any) => {
                    const customer = cloudCustomers.find(c => c.id === req.customer_id);
                    const statusLabel: Record<string,string> = { pending: "در انتظار بررسی", approved: "تأیید شده", rejected: "رد شده", fulfilled: "تهیه شد", cancelled: "لغو شده" };
                    return <article className="web-order-card online-order-card" key={req.id}>
                      <div className="web-order-top">
                        <div><b>{req.product_name}</b><small>{customer?.name || "مشتری"} · {customer?.phone || ""}{customer?.city ? ` · ${customer.city}` : ""}</small></div>
                        <span className={`online-status status-${req.status}`}>{statusLabel[req.status] || "در انتظار بررسی"}</span>
                      </div>
                      {req.note && <div className="online-customer-address"><b>برند / توضیحات</b><span style={{whiteSpace:"pre-wrap"}}>{req.note}</span></div>}
                      {req.image_data && <div className="online-receipt"><div><b>عکس کالای درخواستی</b><small>برای بزرگ‌نمایی لمس کن</small></div><button type="button" className="request-image-open" onClick={() => setExpandedRequestImage(req.image_data)} aria-label="بزرگ‌نمایی عکس کالای درخواستی"><img src={req.image_data} alt="عکس کالای درخواستی" className="shop-request-preview" /></button></div>}
                      <div className="web-order-actions online-order-actions">
                        <span className="soft-badge">{new Date(req.created_at).toLocaleString("fa-IR-u-ca-persian")}</span>
                        {role === "manager" && req.status === "pending" && <><button className="btn btn-order-approve" onClick={() => reviewMissingRequest(req, "approved")}><Check size={15}/> تأیید</button><button className="btn btn-order-reject" onClick={() => reviewMissingRequest(req, "rejected")}><X size={15}/> رد</button></>}
                        <button className="btn btn-outline" onClick={async()=>{const token=authSessionRef.current.access_token;try{const rows=await rest(`/rest/v1/customer_product_request_messages?select=id,sender_role,message,created_at&request_id=eq.${req.id}&order=created_at.asc`,{},token);setRequestChatMessages(v=>({...v,[req.id]:rows||[]}));setRequestChatOpen(v=>v===req.id?null:req.id)}catch{notify("گفت‌وگو بارگذاری نشد.")}}}><MessageCircle size={16}/> گفت‌وگو</button>
                        <button className="btn btn-outline" onClick={async()=>{try{await rest(`/rest/v1/customer_product_requests?id=eq.${req.id}`,{method:"DELETE"},authSessionRef.current.access_token);setCloudRequests(v=>v.filter(x=>x.id!==req.id));notify("درخواست حذف شد.")}catch{notify("حذف درخواست انجام نشد.")}}}>حذف درخواست</button>
                      </div>
                      {expandedRequestImage && <div className="request-image-viewer" role="dialog" aria-modal="true" aria-label="نمایش بزرگ عکس کالا" onClick={() => setExpandedRequestImage(null)}><button type="button" onClick={() => setExpandedRequestImage(null)}>بستن تصویر <X size={18}/></button><img src={expandedRequestImage} alt="عکس بزرگ کالای درخواستی" onClick={event => event.stopPropagation()} /></div>}
                      {requestChatOpen===req.id&&<div className="panel" style={{marginTop:12,padding:12,background:"var(--surface-2,#f8fafc)"}}><b>گفت‌وگو با {customer?.name||"مشتری"}</b><div style={{display:"grid",gap:8,maxHeight:260,overflowY:"auto",margin:"10px 0"}}>{(requestChatMessages[req.id]||[]).map((m:any)=><div key={m.id} style={{justifySelf:m.sender_role==="manager"?"start":"end",maxWidth:"85%",padding:10,borderRadius:12,background:m.sender_role==="manager"?"#dcfce7":"#e0e7ff"}}><small>{m.sender_role==="manager"?"شما":"مشتری"} · {new Date(m.created_at).toLocaleString("fa-IR-u-ca-persian")}</small><div style={{whiteSpace:"pre-wrap"}}>{m.message}</div></div>)}</div><textarea value={requestChatDrafts[req.id]||""} onChange={e=>setRequestChatDrafts(v=>({...v,[req.id]:e.target.value}))} placeholder="پاسخ، توضیح موجودی یا سؤال خود را بنویسید…"/><button className="btn btn-primary" disabled={requestChatSending===req.id||!(requestChatDrafts[req.id]||"").trim()} onClick={async()=>{const msg=(requestChatDrafts[req.id]||"").trim();setRequestChatSending(req.id);try{await rest("/rest/v1/customer_product_request_messages",{method:"POST",body:JSON.stringify({request_id:req.id,sender_role:"manager",message:msg})},authSessionRef.current.access_token);const rows=await rest(`/rest/v1/customer_product_request_messages?select=id,sender_role,message,created_at&request_id=eq.${req.id}&order=created_at.asc`,{},authSessionRef.current.access_token);setRequestChatMessages(v=>({...v,[req.id]:rows||[]}));setRequestChatDrafts(v=>({...v,[req.id]:""}));notify("پیام برای مشتری ارسال شد.")}catch{notify("ارسال پیام انجام نشد.")}finally{setRequestChatSending(null)}}}>ارسال پیام</button></div>}
                    </article>;
                  })}
                </div>
              )}
            </section>
          )}
          {page === "settings" && (
            <>
              {role === "manager" && <section className="panel">
                <div className="panel-head"><div><h2>دعوت امن شریک</h2><p>کد یک‌بارمصرف دعوت ۴۸ ساعت اعتبار دارد و فقط از همین پنل ساخته می‌شود.</p></div><ShieldCheck size={22}/></div>
                <button className="btn btn-primary" onClick={generatePartnerInvite}>ساخت کد دعوت شریک</button>
                {partnerInvite && <div className="form-input" style={{marginTop:12,wordBreak:"break-all",fontFamily:"monospace"}}>{partnerInvite}</div>}
              </section>}
              <section className="panel theme-panel">
                <div className="section-title">
                  <div>
                    <h2>
                      <Palette size={18} /> رنگ و ظاهر برنامه
                    </h2>
                    <p>پوسته دلخواهت را انتخاب کن؛ هر زمان خواستی عوضش کن.</p>
                  </div>
                </div>
                <div className="theme-grid">
                  {themes.map((t) => (
                    <button
                      key={t.id}
                      className={`theme-choice ${theme === t.id ? "selected" : ""}`}
                      onClick={() => setTheme(t.id)}
                    >
                      <i className={`swatch-${t.id}`} />
                      <span>{t.name}</span>
                      {theme === t.id && <Check size={16} />}
                    </button>
                  ))}
                </div>
                <div className="neon-setting">
                  <div className="neon-symbol">
                    <Zap size={20} />
                  </div>
                  <div>
                    <b>حالت نئونی</b>
                    <small>حاشیه نورانی باریک دور کادرها و گزینه‌های انتخاب‌شده</small>
                  </div>
                  <button
                    className={`toggle ${neon ? "active" : ""}`}
                    onClick={() => setNeon((v) => !v)}
                    aria-label="تغییر حالت نئونی"
                  >
                    <i />
                    <span className="toggle-state">{neon ? "روشن" : "خاموش"}</span>
                  </button>
                </div>
                <div className="theme-preview" aria-live="polite">
                  <div className="theme-preview-copy">
                    <b>پیش‌نمایش پوسته انتخاب‌شده</b>
                    <small>رنگ «{themes.find((t) => t.id === theme)?.name || "لاجوردی شاهانه"}» روی صفحه‌ها، کاشی‌ها و دکمه‌ها اعمال می‌شود.</small>
                  </div>
                  <div className="theme-preview-sample">
                    <span className="theme-preview-dot" />
                    <b>نمونه کادر فعال</b>
                    <span className="theme-preview-button">ثبت اطلاعات</span>
                  </div>
                </div>
              </section>
              <section className="panel font-panel">
                <div className="section-title">
                  <div>
                    <h2>
                      <FileText size={18} /> اندازه نوشته‌ها
                    </h2>
                    <p>
                      چون نوشته‌های قبلی ریز بودند، اندازه کل نوشته‌های برنامه را از اینجا بزرگ کن.
                    </p>
                  </div>
                </div>
                <div className="font-grid">
                  {[
                    { id: "normal", name: "معمولی", sample: "متوسط" },
                    { id: "large", name: "درشت", sample: "خوانا و درشت" },
                    { id: "xlarge", name: "خیلی درشت", sample: "خیلی خوانا" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      className={`font-choice ${fontSize === f.id ? "selected" : ""}`}
                      onClick={() => setFontSize(f.id)}
                    >
                      <span>{f.sample}</span>
                      <b>{f.name}</b>
                      {fontSize === f.id && <Check size={16} />}
                    </button>
                  ))}
                </div>
                <div className="font-scale-control"><label htmlFor="font-scale">بزرگ‌نمایی نوشته‌ها <b>{fontScale}٪</b></label><input id="font-scale" type="range" min="100" max="160" step="5" value={fontScale} onChange={(e)=>setFontScale(e.target.value)}/><div><span>۱۰۰٪</span><span>۱۶۰٪</span></div><small>اندازه متن‌ها و نوشته‌های ریز در همه صفحه‌ها بزرگ‌تر می‌شود.</small></div>
              </section>
              <section className="panel">
                <div className="section-title">
                  <div>
                    <h2>
                      <Palette size={18} /> حالت نمایش
                    </h2>
                    <p>روشن یا تاریک؛ جدا از رنگ‌بندی اصلی برنامه.</p>
                  </div>
                </div>
                <div className="font-grid">
                  <button
                    className={`font-choice ${appearance === "light" ? "selected" : ""}`}
                    onClick={() => setAppearance("light")}
                  >
                    <span>☀️ حالت روشن</span>
                    {appearance === "light" && <Check size={16} />}
                  </button>
                  <button
                    className={`font-choice ${appearance === "dark" ? "selected" : ""}`}
                    onClick={() => setAppearance("dark")}
                  >
                    <span>🌙 حالت تاریک</span>
                    {appearance === "dark" && <Check size={16} />}
                  </button>
                </div>
              </section>
              {role === "manager" && <section className="panel">
                <div className="section-title">
                  <div>
                    <h2>
                      <Upload size={18} /> انتقال سوابق فروش حسابیار ابزار
                    </h2>
                    <p>
                      فقط فروش‌های روزانه نقدی و کارت‌خوان، با تاریخ اصلی؛ خریدها، بدهی‌ها و گردش
                      موجودی منتقل نمی‌شوند.
                    </p>
                  </div>
                </div>
                <div className="import-summary">
                  <b>۲۳ سابقه فروش آماده انتقال</b>
                  <small>۱۷ کارت‌خوان · ۶ نقدی · از ۱۳ تا ۲۹ آبان ۱۴۰۵</small>
                </div>
                <button className="btn btn-primary" onClick={importLegacyDailySales}>
                  <Upload size={16} /> انتقال فروش‌های روزانه به حسابدار ابزار
                </button>
              </section>}
              {role === "manager" && <section className="panel online-payment-settings">
                <div className="section-title"><div><h2><CreditCard size={18}/> اطلاعات کارت‌به‌کارت سفارش‌ها</h2><p>این اطلاعات بعد از تأیید سفارش برای مشتری نمایش داده می‌شود.</p></div></div>
                <label className="form-field"><span>نام صاحب کارت</span><input className="form-input" value={cardHolderName} onChange={e=>setCardHolderName(e.target.value)} placeholder="نام و نام خانوادگی صاحب کارت" autoComplete="cc-name"/></label>
                <label className="form-field"><span>شماره کارت ۱۶ رقمی</span><input className="form-input" value={cardNumber} onChange={e=>setCardNumber(e.target.value.replace(/[^0-9۰-۹\s-]/g, ""))} placeholder="شماره کارت را وارد کن" inputMode="numeric" dir="ltr" maxLength={23}/></label>
                <button className="btn btn-primary" onClick={saveOnlinePaymentDetails} disabled={savingCardDetails}>{savingCardDetails?"در حال ذخیره…":"ذخیره اطلاعات کارت"}</button>
                <small className="online-payment-help">شماره کارت برای مشتری قابل کپی است. تأیید پرداخت فقط پس از بررسی مدیر انجام می‌شود.</small>
              </section>}
              <section className="panel">
                <h2>اعلان سفارش‌های مشتری</h2>
                <div className="neon-setting">
                  <div className="neon-symbol">
                    <Bell size={20} />
                  </div>
                  <div>
                    <b>اعلان سفارش جدید از لینک مشتریان</b>
                    <small>
                      اجازه اعلان مرورگر؛ پس از ساخت لینک مشتری و اتصال سفارش‌ها، سفارش جدید به تو
                      خبر داده می‌شود.
                    </small>
                  </div>
                  <button
                    className={`toggle ${notifyOrders ? "active" : ""}`}
                    onClick={toggleOrderNotifications}
                    aria-label="فعال یا غیرفعال کردن اعلان سفارش"
                  >
                    <i />
                  </button>
                </div>
                <div className="neon-setting"><div className="neon-symbol"><Volume2 size={20}/></div><div><b>هشدار صوتی سفارش‌ها</b><small>با رسیدن سفارش جدید یا اعلام پرداخت مشتری، هنگام باز بودن پنل صدای هشدار پخش می‌شود.</small></div><button className={`toggle ${soundAlerts ? "active" : ""}`} onClick={toggleSoundAlerts} aria-label="فعال یا غیرفعال کردن هشدار صوتی"><i/></button></div>
              </section>
              <section className="panel">
                <h2>تنظیمات حسابداری</h2>
                <div className="setting-row">
                  <div>
                    <b>تفکیک خرید از فروش</b>
                    <small>خرید، فروش و هزینه در دفترهای جدا ثبت می‌شوند.</small>
                  </div>
                  <span className="soft-badge">فعال در طراحی</span>
                </div>
                <div className="setting-row">
                  <div>
                    <b>تأیید پیش از ثبت</b>
                    <small>هیچ عملیات مالی بدون تأیید مدیر نهایی نمی‌شود.</small>
                  </div>
                  <span className="soft-badge">الزامی</span>
                </div>
              </section>
            </>
          )}
          {payInvoiceId !== null && (
            <div className="modal-backdrop">
              <div className="modal">
                <div className="modal-head">
                  <div>
                    <span className="eyebrow">تسویه فاکتور خرید</span>
                    <h2>ثبت پرداخت به فروشنده</h2>
                  </div>
                  <button className="icon-btn" onClick={() => setPayInvoiceId(null)}>
                    <X size={18} />
                  </button>
                </div>
                <label className="field-label">مبلغ پرداختی</label>
                <input
                  className="form-input"
                  inputMode="numeric"
                  value={invoicePaymentAmount}
                  onChange={(e) => setInvoicePaymentAmount(e.target.value)}
                />
                <label className="field-label">کسر از موجودی</label>
                <select
                  className="form-input"
                  value={invoicePaymentSource}
                  onChange={(e) => setInvoicePaymentSource(e.target.value as AccountSource)}
                >
                  <option value="cash">موجودی نقدی</option>
                  <option value="card">کارت فروشگاه</option>
                </select>
                <button className="btn btn-primary modal-submit" onClick={addInvoicePayment}>
                  ثبت پرداخت و کسر از موجودی
                </button>
              </div>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
            hidden
            onChange={(e) => chooseFile(e.target.files?.[0])}
          />
          <footer className="page-footer">
            <span>
              حسابدار ابزار <i>•</i> نسخه موبایل فروشگاه
            </span>
            <span>
              <ShieldCheck size={14} /> اطلاعات روی همین دستگاه ذخیره می‌شود.
            </span>
          </footer>
        </div>
      </main>
      <nav className="mobile-tabbar">
        {(role === "manager"
          ? [
              { id: "home" as Page, label: "خانه", icon: LayoutDashboard },
              { id: "sales" as Page, label: "فروش", icon: TrendingUp },
              { id: "tina" as Page, label: "تینا", icon: Bot },
              { id: "purchases" as Page, label: "خرید", icon: ShoppingBag },
              { id: "settings" as Page, label: "تنظیمات", icon: Settings },
            ]
          : [
              { id: "calendar" as Page, label: "تقویم", icon: CalendarDays },
              { id: "sales" as Page, label: "فروش", icon: TrendingUp },
              { id: "purchases" as Page, label: "خرید", icon: ShoppingBag },
              { id: "inventory" as Page, label: "کاتالوگ", icon: Boxes },
              { id: "webOrders" as Page, label: "سفارش‌ها", icon: ShoppingBag },
              { id: "expenses" as Page, label: "هزینه‌ها", icon: ArrowUpLeft },
              { id: "accounts" as Page, label: "حساب‌ها", icon: Wallet },
            ]
        ).map((n) => (
          <button
            key={n.id}
            className={page === n.id ? "mobile-tab active" : "mobile-tab"}
            onClick={() => setPage(n.id)}
          >
            <n.icon size={19} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
      {managerCodeModal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setManagerCodeModal(false);
          }}
        >
          <div className="modal manager-code-modal">
            <div className="modal-head">
              <div>
                <span className="eyebrow">دسترسی امن</span>
                <h2>{managerCodeMode === "setup" ? "ساخت کد مدیر" : "ورود به پنل مدیر"}</h2>
              </div>
              <button className="icon-btn" onClick={() => setManagerCodeModal(false)}>
                <X size={19} />
              </button>
            </div>
            <p className="modal-note">
              {managerCodeMode === "setup"
                ? "یک کد ۴ رقمی فقط برای مدیر انتخاب کن. شریک برای ورود به پنل مدیر باید این کد را داشته باشد."
                : "برای ورود به پنل مدیر، کد ۴ رقمی مدیر را وارد کن."}
            </p>
            <label className="field-label">کد ۴ رقمی مدیر</label>
            <input
              className="form-input manager-code-input"
              inputMode="numeric"
              maxLength={4}
              type="password"
              value={managerCode}
              onChange={(e) => setManagerCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
              autoFocus
            />
            {managerCodeMode === "setup" && (
              <>
                <label className="field-label">تکرار کد</label>
                <input
                  className="form-input manager-code-input"
                  inputMode="numeric"
                  maxLength={4}
                  type="password"
                  value={managerCodeConfirm}
                  onChange={(e) =>
                    setManagerCodeConfirm(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                />
              </>
            )}
            <button className="btn btn-primary modal-submit" onClick={submitManagerLogin}>
              {managerCodeMode === "setup" ? "ذخیره کد و ورود مدیر" : "ورود به پنل مدیر"}
            </button>
          </div>
        </div>
      )}
      {showAdd && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAdd(false);
          }}
        >
          <div className="modal">
            <div className="modal-head">
              <div>
                <span className="eyebrow">ثبت سریع</span>
                <h2>{editingId ? "ویرایش تراکنش" : "ثبت تراکنش جدید"}</h2>
              </div>
              <button
                className="icon-btn"
                onClick={() => {
                  setShowAdd(false);
                  setEditingId(null);
                }}
              >
                <X size={19} />
              </button>
            </div>
            {activityTag !== "مرجوعی فروش" && <div className="kind-switch">
              <button className={kind === "in" ? "chosen" : ""} onClick={() => { setKind("in"); if (!["فروش کارت‌خوان", "فروش نقدی", "فروش نسیه", "وصول نسیه", "سایر دریافت‌ها", "واریز به حساب"].includes(activityTag)) setActivityTag("سایر دریافت‌ها"); }}>
                <ArrowDownLeft size={17} /> دریافتی / فروش
              </button>
              <button className={kind === "out" ? "chosen" : ""} onClick={() => { setKind("out"); if (["فروش کارت‌خوان", "فروش نقدی", "فروش نسیه", "وصول نسیه", "سایر دریافت‌ها", "واریز به حساب"].includes(activityTag)) setActivityTag("سایر پرداخت‌ها"); }}>
                <ArrowUpLeft size={17} /> پرداختی / خرید
              </button>
            </div>}
            <label className="field-label">نوع دقیق عملیات</label>
            <select
              className="form-input"
              value={activityTag}
              onChange={(e) => {
                setActivityTag(e.target.value);
                if (e.target.value !== "فروش نسیه") setCreditSalePaid("0");
                if (e.target.value === "فروش نقدی") setAccountSource("cash");
                else if (e.target.value === "فروش کارت‌خوان") setAccountSource("card");
                else if (
                  [
                    "خرید کالا",
                    "خرید نسیه",
                    "مرجوعی فروش",
                    "هزینه مغازه",
                    "پرداخت بدهی",
                    "برداشت شخصی",
                    "سایر پرداخت‌ها",
                  ].includes(e.target.value)
                )
                  setAccountSource("card");
                setKind(
                  [
                    "فروش کارت‌خوان",
                    "فروش نقدی",
                    "فروش نسیه",
                    "وصول نسیه",
                    "سایر دریافت‌ها",
                    "واریز به حساب",
                  ].includes(e.target.value)
                    ? "in"
                    : "out",
                );
              }}
            >
              {[
                "فروش کارت‌خوان",
                "فروش نقدی",
                "فروش نسیه",
                "وصول نسیه",
                "مرجوعی فروش",
                "خرید کالا",
                "خرید نسیه",
                "هزینه مغازه",
                "پرداخت بدهی",
                "برداشت شخصی",
                "واریز به حساب",
                "سایر دریافت‌ها",
                "سایر پرداخت‌ها",
              ].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            {activityTag === "مرجوعی فروش" && (
              <>
                <label className="field-label">انتخاب کالای مرجوعی</label>
                <select className="form-input" value={returnProductId} onChange={(e) => { setReturnProductId(e.target.value ? Number(e.target.value) : ""); const p = products.find((x) => x.id === Number(e.target.value)); if (p) setTitle(p.name); }}>
                  <option value="">یک کالا انتخاب کن</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} · موجودی فعلی: {p.stock}</option>)}
                </select>
                <label className="field-label">تعداد مرجوعی</label>
                <input className="form-input" type="number" min="1" inputMode="numeric" value={returnQty} onChange={(e) => setReturnQty(e.target.value)} />
              </>
            )}
            <label className="field-label">شرح عملیات / نام کالا یا شخص</label>
            <input
              className="form-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثلاً فروش قفل به آقای ... یا خرید از ..."
            />
            <label className="field-label">توضیحات تکمیلی</label>
            <input
              className="form-input"
              value={activityDetail}
              onChange={(e) => setActivityDetail(e.target.value)}
              placeholder="تعداد، شماره فاکتور، نام مشتری یا توضیح دیگر"
            />
            {activityTag !== "فروش نسیه" && (
              <>
                <label className="field-label">{activityTag === "مرجوعی فروش" ? "حساب بازپرداخت وجه مشتری" : "منبع دریافت / پرداخت"}</label>
                <select
                  className="form-input"
                  value={accountSource}
                  onChange={(e) => setAccountSource(e.target.value as AccountSource)}
                >
                  <option value="cash">موجودی نقدی</option>
                  <option value="card">کارت فروشگاه</option>
                  {activityTag !== "مرجوعی فروش" && <option value="transit">وجوه در راه کارت‌خوان</option>}
                </select>
              </>
            )}
            <label className="field-label">{activityTag === "فروش نسیه" ? "مبلغ کل فروش به تومان" : "مبلغ به تومان"}</label>
            <input
              className="form-input"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={activityTag === "فروش نسیه" ? "مثلاً ۲۴۰۰۰۰۰" : "مبلغ را وارد کن"}
            />
            {activityTag === "فروش نسیه" && (
              <>
                <label className="field-label">مبلغی که مشتری پرداخت کرده</label>
                <input
                  className="form-input"
                  inputMode="numeric"
                  value={creditSalePaid}
                  onChange={(e) => setCreditSalePaid(e.target.value)}
                  placeholder="مثلاً ۴۷۰۰۰۰؛ اگر چیزی نداده صفر"
                />
                {Number(creditSalePaid.replaceAll(",", "").replaceAll("٬", "")) > 0 && (
                  <>
                    <label className="field-label">حساب دریافت مبلغ پرداخت‌شده</label>
                    <select className="form-input" value={accountSource} onChange={(e) => setAccountSource(e.target.value as AccountSource)}>
                      <option value="cash">موجودی نقدی</option>
                      <option value="card">کارت فروشگاه</option>
                      <option value="transit">وجوه در راه کارت‌خوان</option>
                    </select>
                  </>
                )}
                <div className="invoice-total">
                  <span>مانده نسیه مشتری</span>
                  <b>{fmt(Math.max(0, (Number(amount.replaceAll(",", "").replaceAll("٬", "")) || 0) - (Number(creditSalePaid.replaceAll(",", "").replaceAll("٬", "")) || 0)))} تومان</b>
                </div>
              </>
            )}
            <label className="field-label">تاریخ فعالیت</label>
            <PersianDateInput value={activityDate} onChange={setActivityDate}/>
            <small className="date-hint">تاریخ شمسی: {jalali(activityDate)}</small>
            <p className="modal-note">
              <CircleHelp size={15} /> {activityTag === "مرجوعی فروش" ? "مبلغ بازپرداخت از حساب انتخاب‌شده کسر و تعداد کالای مرجوعی دوباره به موجودی انبار اضافه می‌شود." : "پرداخت خرید از کارت فروشگاه یا موجودی نقدی انتخاب‌شده کسر می‌شود."}
            </p>
            <button className="btn btn-primary modal-submit" onClick={addEntry}>
              <Check size={17} /> {activityTag === "مرجوعی فروش" ? "ثبت مرجوعی و بازپرداخت" : editingId ? "ذخیره ویرایش" : "ثبت تراکنش"}
            </button>
          </div>
        </div>
      )}
      {detailEntry && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDetailEntry(null);
          }}
        >
          <div className="modal">
            <div className="modal-head">
              <div>
                <span className="eyebrow">جزئیات فعالیت</span>
                <h2>{detailEntry.title}</h2>
              </div>
              <button className="icon-btn" onClick={() => setDetailEntry(null)}>
                <X size={19} />
              </button>
            </div>
            <div className="detail-grid">
              <span>
                تاریخ شمسی<b>{jalali(detailEntry.date)}</b>
              </span>
              <span>
                ساعت ثبت<b>{detailEntry.time}</b>
              </span>
              <span>
                نوع فعالیت<b>{detailEntry.tag}</b>
              </span>
              <span>
                مبلغ<b>{fmt(detailEntry.amount)} تومان</b>
              </span>
            </div>
            <div className="modal-actions">
              <button
                className="btn btn-outline"
                onClick={() => {
                  setDetailEntry(null);
                  editEntry(detailEntry);
                }}
              >
                <Edit3 size={15} /> ویرایش
              </button>
              <button className="btn btn-primary" onClick={() => setDetailEntry(null)}>
                بستن
              </button>
            </div>
          </div>
        </div>
      )}
      {accountEditorOpen && (
        <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setAccountEditorOpen(false);}}>
          <div className="modal account-editor-modal" key="combined-account-editor">
            <div className="modal-head"><div><span className="eyebrow">ویرایش مانده حساب</span><h2>ویرایش موجودی حساب‌ها</h2></div><button className="icon-btn" onClick={()=>setAccountEditorOpen(false)}><X size={18}/></button></div>
            <div className="account-editor-grid account-editor-two">
              <div className="account-editor-item"><label htmlFor="edit-shop-card">موجودی کارت فروشگاه</label><input id="edit-shop-card" className="form-input" inputMode="numeric" type="text" dir="ltr" value={accountEditorDraft.card} onChange={e=>setAccountEditorDraft(v=>({...v,card:e.target.value}))} placeholder="مثلاً ۵۰۰۰۰۰۰۰"/><small>تومان</small></div>
              <div className="account-editor-item"><label htmlFor="edit-shop-cash">موجودی نقدی</label><input id="edit-shop-cash" className="form-input" inputMode="numeric" type="text" dir="ltr" value={accountEditorDraft.cash} onChange={e=>setAccountEditorDraft(v=>({...v,cash:e.target.value}))} placeholder="مثلاً ۳۰۰۰۰۰۰"/><small>تومان</small></div>
            </div>
            <div className="account-total-editor"><span>موجودی کل (کارت + نقدی)</span><b>{fmt((Number(accountEditorDraft.card.replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[٬,،\s]/g, "")) || 0) + (Number(accountEditorDraft.cash.replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[٬,،\s]/g, "")) || 0))} تومان</b><small>جمع موجودی کارت فروشگاه و موجودی نقدی</small></div>
            <button className="btn btn-primary modal-submit" type="button" onClick={saveAccountEditor}><Save size={16}/> ذخیره موجودی کارت و نقدی</button>
          </div>
        </div>
      )}
      {toast && (
        <div className="toast-message">
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
function Quick({
  icon,
  title,
  desc,
  onClick,
  tone,
  badge,
}: {
  icon: any;
  title: string;
  desc: string;
  onClick: () => void;
  tone: string;
  badge?: number;
}) {
  return (
    <button className="quick-card" onClick={onClick}>
      {badge !== undefined && badge > 0 && <span className="quick-badge">{fmt(badge)} جدید</span>}
      <span className={`quick-icon ${tone}`}>{icon}</span>
      <span className="quick-text">
        <b>{title}</b>
        <small>{desc}</small>
      </span>
      <ChevronLeft size={17} />
    </button>
  );
}
function MinimalLogo() {
  return <svg className="minimal-logo" viewBox="0 0 48 48" aria-hidden="true"><path d="M14 22v-5a10 10 0 0 1 20 0v5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round"/><rect x="10" y="21" width="28" height="19" rx="6" fill="none" stroke="currentColor" strokeWidth="3.2"/><circle cx="24" cy="29" r="2.6" fill="currentColor"/><path d="M24 31.5v4" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round"/></svg>;
}
function Stat({ icon, label, value, unit, onClick }: { icon: any; label: string; value: string; unit: string; onClick?: () => void }) {
  const Tag = onClick ? "button" : "section";
  return (
    <Tag className={`stat-card ${onClick ? "stat-card-clickable" : ""}`} onClick={onClick} type={onClick ? "button" : undefined}>
      <span className="stat-icon">{icon}</span>
      <span className="stat-label">{label}</span>
      <div className="stat-value">
        {value}
        <small>{unit}</small>
      </div>
    </Tag>
  );
}
function ClockIcon() {
  return <Activity />;
}
function EntryList({
  entries,
  onEdit,
  onDelete,
  onDetails,
}: {
  entries: Entry[];
  onEdit?: (e: Entry) => void;
  onDelete?: (e: Entry) => void;
  onDetails?: (e: Entry) => void;
}) {
  return (
    <div className="entry-list">
      {entries.length ? (
        entries.map((e) => (
          <div
            className="entry-row"
            key={e.id}
            onClick={() => onDetails?.(e)}
            role="button"
            tabIndex={0}
          >
            <span className={e.kind === "in" ? "entry-icon in" : "entry-icon out"}>
              {e.kind === "in" ? <ArrowDownLeft size={17} /> : <ArrowUpLeft size={17} />}
            </span>
            <div className="entry-name">
              <b>{e.title}</b>
              <small>{e.detail}</small>
              <small className="entry-tag">{e.tag}</small>
              <small className="jalali-inline">
                {jalali(e.date)} · {e.time}
              </small>
            </div>
            <div className="entry-amount">
              <b className={e.kind === "in" ? "amount-in" : "amount-out"}>
                {e.kind === "in" ? "+" : "−"}
                {fmt(e.amount)}
              </b>
              <small>تومان</small>
            </div>
            <div className="row-actions">
              <button className="icon-btn row-edit" onClick={(ev) => { ev.stopPropagation(); onEdit?.(e); }} title="ویرایش"><Edit3 size={16} /></button>
              {onDelete && <button className="icon-btn danger-icon" onClick={(ev) => { ev.stopPropagation(); onDelete(e); }} title="حذف"><Trash2 size={16} /></button>}
            </div>
          </div>
        ))
      ) : (
        <div className="empty-row">هنوز موردی ثبت نشده است.</div>
      )}
    </div>
  );
}
function faDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}
function jalaliParts(date: Date) {
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(date);
  const get = (type: string) => Number(faDigits(parts.find((p) => p.type === type)?.value || "0"));
  return { year: get("year"), month: get("month"), day: get("day") };
}
function localISO(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function jalaliToISO(value: string) {
  const m = value.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/);
  if (!m) return value;
  const target = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  const d = new Date(target.year + 621, 2, 15, 12);
  for (let i = 0; i < 400; i++) {
    const j = jalaliParts(d);
    if (j.year === target.year && j.month === target.month && j.day === target.day)
      return localISO(d);
    const before =
      j.year < target.year ||
      (j.year === target.year &&
        (j.month < target.month || (j.month === target.month && j.day < target.day)));
    d.setDate(d.getDate() + (before ? 1 : -1));
  }
  return value;
}
function jalaliInputValue(iso: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return ""; const p=jalaliParts(new Date(iso+"T12:00:00")); return `${p.year}/${String(p.month).padStart(2,"0")}/${String(p.day).padStart(2,"0")}`.replace(/\d/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]); }
function PersianDateInput({value,onChange,className="form-input"}:{value:string;onChange:(iso:string)=>void;className?:string}) {
 const [draft,setDraft]=useState(()=>jalaliInputValue(value)); const [invalid,setInvalid]=useState(false);
 useEffect(()=>{setDraft(jalaliInputValue(value));setInvalid(false);},[value]);
 return <span className="persian-date-field"><input className={className} type="text" inputMode="numeric" dir="ltr" lang="fa" autoComplete="off" placeholder="۱۴۰۵/۰۹/۲۲" value={draft} aria-invalid={invalid} onChange={e=>{setDraft(e.target.value);setInvalid(false);}} onBlur={()=>{if(!draft.trim()){onChange("");setInvalid(false);return;} const converted=jalaliToISO(faDigits(draft).replace(/[.\-]/g,"/").trim()); if(/^\d{4}-\d{2}-\d{2}$/.test(converted)){onChange(converted);setDraft(jalaliInputValue(converted));setInvalid(false);}else setInvalid(true);}}/><small className={invalid?"date-hint date-error":"date-hint"}>{invalid?"تاریخ شمسی معتبر نیست؛ نمونه: ۱۴۰۵/۰۹/۲۲":"تاریخ شمسی · سال/ماه/روز"}</small></span>;
}
function parseFinancialMessage(message: string): AssistantDraft[] {
  const normalized = message
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[٬,]/g, "");
  let date = todayISO();
  if (/دیروز/.test(normalized)) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    date = localISO(d);
  }
  const dateMatch = normalized.match(/(14\d{2}[\/-]\d{1,2}[\/-]\d{1,2}|20\d{2}-\d{2}-\d{2})/);
  if (dateMatch) {
    const converted =
      dateMatch[1].includes("-") && dateMatch[1].startsWith("20")
        ? dateMatch[1]
        : jalaliToISO(dateMatch[1]);
    if (/^\d{4}-\d{2}-\d{2}$/.test(converted)) date = converted;
  } else {
    const monthNames: Record<string, number> = {
      "فروردین":1,"اردیبهشت":2,"خرداد":3,"تیر":4,"مرداد":5,"شهریور":6,
      "مهر":7,"آبان":8,"آذر":9,"دی":10,"بهمن":11,"اسفند":12,
    };
    const namedDate = normalized.match(/(?:تاریخ\s*)?(\d{1,2})\s*(فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند)/);
    if (namedDate) {
      const jalaliYear = jalaliParts(new Date()).year;
      const converted = jalaliToISO(`${jalaliYear}/${monthNames[namedDate[2]]}/${Number(namedDate[1])}`);
      if (/^\d{4}-\d{2}-\d{2}$/.test(converted)) date = converted;
    }
  }
  const balanceDrafts: AssistantDraft[] = [];
  const balancePatterns: [RegExp, AccountSource, string][] = [
    [/(?:موجودی\s*(?:کل\s*)?کارت(?:\s*فروشگاه)?|موجودی\s*کارت\s*فروشگاه)\s*(?:برابر|است|شد|باشه)?\s*([0-9.]+)\s*(میلیون|مليون|هزار)?/, "card", "تنظیم موجودی کارت"],
    [/(?:موجودی\s*(?:کل\s*)?نقدی|موجودی\s*نقد)\s*(?:برابر|است|شد|باشه)?\s*([0-9.]+)\s*(میلیون|مليون|هزار)?/, "cash", "تنظیم موجودی نقدی"],
  ];
  for (const [pattern, account, tag] of balancePatterns) {
    const m = normalized.match(pattern);
    if (!m) continue;
    const amount = Math.round(Number(m[1]) * (m[2] === "میلیون" || m[2] === "مليون" ? 1000000 : m[2] === "هزار" ? 1000 : 1));
    if (Number.isFinite(amount) && amount >= 0 && amount <= 100000000000) {
      balanceDrafts.push({ title: tag === "تنظیم موجودی کارت" ? "تنظیم موجودی کارت فروشگاه" : "تنظیم موجودی نقدی", detail: "تغییر مستقیم مانده حساب از دستیار هوشمند", amount: Math.max(1, amount), kind: "in", tag, date, account: null, balanceAccount: account, balanceSet: amount });
    }
  }
  if (balanceDrafts.length) return balanceDrafts;
  const matches = [...normalized.matchAll(/(\d+(?:\.\d+)?)\s*(میلیون|مليون|هزار)?/g)];
  const drafts: AssistantDraft[] = [];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const index = match.index ?? 0;
    if (normalized[index + match[0].length] === "/" || normalized[index + match[0].length] === "-")
      continue;
    const nextIndex = matches[i + 1]?.index ?? Math.min(normalized.length, index + 95);
    let context = normalized.slice(index, nextIndex);
    const dateStart = dateMatch?.index ?? -1;
    if (dateStart >= 0 && index >= dateStart && index < dateStart + dateMatch![0].length) continue;
    if (!/(فروش|خرید|پرداخت|هزینه|وصول|دریافت)/.test(context)) {
      const before = normalized.slice(Math.max(0, index - 55), index);
      const lastJoin = Math.max(
        before.lastIndexOf(" و "),
        before.lastIndexOf("؛"),
        before.lastIndexOf("."),
      );
      context = `${lastJoin >= 0 ? before.slice(lastJoin + 2) : before} ${context}`;
    }
    const amount = Math.round(
      Number(match[1]) *
        (match[2] === "میلیون" || match[2] === "مليون" ? 1000000 : match[2] === "هزار" ? 1000 : 1),
    );
    if (!amount || amount > 100000000000) continue;
    const isSale = /فروش|فروخت|فروخته/.test(context);
    const isCard = /کارت.?خوان|کارتخوان|کارت فروشگاه/.test(context);
    const isCash = /نقدی|نقد/.test(context);
    const isPurchase = /خرید/.test(context);
    const isExpense = /هزینه|پرداخت|خرج|خرجی/.test(context);
    if (isSale && isCard)
      drafts.push({
        title: "فروش کارت‌خوان",
        detail: "ثبت‌شده از دستیار هوشمند",
        amount,
        kind: "in",
        tag: "فروش کارت‌خوان",
        date,
        account: "card",
      });
    else if (isSale && isCash)
      drafts.push({
        title: "فروش نقدی",
        detail: "ثبت‌شده از دستیار هوشمند",
        amount,
        kind: "in",
        tag: "فروش نقدی",
        date,
        account: "cash",
      });
    else if (isPurchase || isExpense)
      drafts.push({
        title: isPurchase ? "خرید کالا" : "هزینه مغازه",
        detail: "ثبت‌شده از دستیار هوشمند؛ منبع پرداخت را پیش از ثبت بررسی کن",
        amount,
        kind: "out",
        tag: isPurchase ? "خرید کالا" : "هزینه مغازه",
        date,
        account: isCash ? "cash" : isCard ? "card" : null,
      });
    else if (/وصول|دریافت/.test(context))
      drafts.push({
        title: "دریافت وجه",
        detail: "ثبت‌شده از دستیار هوشمند",
        amount,
        kind: "in",
        tag: "سایر دریافت‌ها",
        date,
        account: isCash ? "cash" : isCard ? "card" : null,
      });
  }
  return drafts;
}

function mergeLegacyDailySales(existing: Entry[]): Entry[] {
  const rows = [
    [1, "1405/08/13", 3180000, "کارت‌خوان"],
    [2, "1405/08/14", 648000, "کارت‌خوان"],
    [3, "1405/08/15", 2245000, "کارت‌خوان"],
    [4, "1405/08/16", 2153000, "نقدی"],
    [5, "1405/08/16", 4590000, "کارت‌خوان"],
    [6, "1405/08/17", 85000, "نقدی"],
    [7, "1405/08/17", 1129000, "کارت‌خوان"],
    [8, "1405/08/18", 300000, "نقدی"],
    [9, "1405/08/18", 1212000, "کارت‌خوان"],
    [22, "1405/08/19", 10253000, "کارت‌خوان"],
    [44, "1405/08/20", 3612000, "کارت‌خوان"],
    [45, "1405/08/20", 40000, "نقدی"],
    [49, "1405/08/21", 3903000, "کارت‌خوان"],
    [50, "1405/08/22", 462000, "کارت‌خوان"],
    [57, "1405/08/23", 2459000, "کارت‌خوان"],
    [73, "1405/08/24", 230000, "نقدی"],
    [75, "1405/08/24", 2396000, "کارت‌خوان"],
    [76, "1405/08/25", 6072000, "کارت‌خوان"],
    [77, "1405/08/26", 2831000, "کارت‌خوان"],
    [78, "1405/08/27", 2421000, "کارت‌خوان"],
    [85, "1405/08/28", 4315000, "کارت‌خوان"],
    [86, "1405/08/29", 2415000, "کارت‌خوان"],
    [87, "1405/08/29", 25000, "نقدی"],
  ] as const;
  const fixed = existing.map((e) => {
    const m = e.detail.match(/^انتقال از حسابیار ابزار · شناسه (\d+)$/);
    const row = m
      ? rows.find((r) => r[0] === Number(m[1]))
      : rows.find((r) => e.id === 900000 + r[0]);
    if (!row) return e;
    return {
      ...e,
      title: `فروش ${row[3]}`,
      detail: "",
      amount: row[2],
      kind: "in" as const,
      tag: row[3] === "نقدی" ? "فروش نقدی" : "فروش کارت‌خوان",
      date: jalaliToISO(row[1]),
      account: (row[3] === "نقدی" ? "cash" : "card") as AccountSource,
    };
  });
  const knownIds = new Set(fixed.map((e) => e.id));
  const added = rows
    .filter((r) => !knownIds.has(900000 + r[0]))
    .map((r) => ({
      id: 900000 + r[0],
      title: `فروش ${r[3]}`,
      detail: "",
      amount: r[2],
      kind: "in" as const,
      time: "",
      tag: r[3] === "نقدی" ? "فروش نقدی" : "فروش کارت‌خوان",
      date: jalaliToISO(r[1]),
      account: (r[3] === "نقدی" ? "cash" : "card") as AccountSource,
    }));
  return [...added, ...fixed];
}
function CalendarView({
  entries,
  invoices,
  selectedDay,
  setSelectedDay,
  onEditEntry,
  onDeleteEntry,
  onDetailsEntry,
  onEditInvoice,
}: {
  entries: Entry[];
  invoices: InvoiceRecord[];
  selectedDay: string | null;
  setSelectedDay: (v: string) => void;
  onEditEntry?: (e: Entry) => void;
  onDeleteEntry?: (e: Entry) => void;
  onDetailsEntry?: (e: Entry) => void;
  onEditInvoice?: (r: InvoiceRecord) => void;
}) {
  const [anchor, setAnchor] = useState(todayISO());
  const anchorDate = new Date(`${anchor}T12:00:00`);
  const parts = jalaliParts(anchorDate);
  const first = new Date(anchorDate);
  while (jalaliParts(first).day !== 1) first.setDate(first.getDate() - 1);
  const gridStart = new Date(first);
  gridStart.setDate(gridStart.getDate() - ((first.getDay() + 1) % 7));
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return d;
  });
  const monthName = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    month: "long",
    year: "numeric",
  }).format(first);
  const move = (delta: number) => {
    const d = new Date(first);
    d.setDate(d.getDate() + (delta > 0 ? 35 : -10));
    setAnchor(localISO(d));
  };
  const selected = selectedDay || todayISO();
  const selectedEntries = entries.filter((e) => e.date === selected);
  const selectedInvoices = invoices.filter((r) => r.date === selected);
  const totalEvents = selectedEntries.length + selectedInvoices.length;
  const groups = Array.from(
    selectedEntries
      .reduce((map, e) => {
        const key = e.tag || "سایر رویدادها";
        const g = map.get(key) || { count: 0, income: 0, outcome: 0 };
        g.count++;
        if (e.kind === "in") g.income += receivedEntryAmount(e);
        else g.outcome += e.amount;
        map.set(key, g);
        return map;
      }, new Map<string, { count: number; income: number; outcome: number }>())
      .entries(),
  );
  const dayIncome = selectedEntries
    .filter((e) => e.kind === "in")
    .reduce((a, e) => a + receivedEntryAmount(e), 0);
  const dayOutcome = selectedEntries
    .filter((e) => e.kind === "out")
    .reduce((a, e) => a + e.amount, 0);
  return (
    <section className="calendar-layout">
      <div className="panel calendar-panel">
        <div className="calendar-head">
          <div>
            <span className="eyebrow">تقویم مالی</span>
            <h2>{monthName}</h2>
            <p>روزهای دارای فعالیت با نشانگر مشخص شده‌اند؛ روی هر روز بزن.</p>
          </div>
          <div className="calendar-nav">
            <button className="icon-btn" onClick={() => move(-1)} aria-label="ماه قبل">
              <ChevronDown size={17} style={{ transform: "rotate(90deg)" }} />
            </button>
            <button className="btn btn-outline" onClick={() => setAnchor(todayISO())}>
              امروز
            </button>
            <button className="icon-btn" onClick={() => move(1)} aria-label="ماه بعد">
              <ChevronDown size={17} style={{ transform: "rotate(-90deg)" }} />
            </button>
          </div>
        </div>
        <div className="calendar-weekdays">
          {["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"].map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="calendar-grid">
          {days.map((d) => {
            const iso = localISO(d),
              jp = jalaliParts(d),
              inMonth = jp.month === parts.month && jp.year === parts.year,
              count =
                entries.filter((e) => e.date === iso).length +
                invoices.filter((r) => r.date === iso).length,
              isToday = iso === todayISO();
            return (
              <button
                key={iso}
                className={`calendar-day ${inMonth ? "" : "muted"} ${iso === selected ? "selected" : ""} ${isToday ? "today" : ""}`}
                onClick={() => setSelectedDay(iso)}
              >
                <b>{jp.day}</b>
                {count > 0 && <span className="calendar-count">{fmt(count)} فعالیت</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="panel calendar-details">
        <div className="panel-head">
          <div>
            <h2>جزئیات {jalali(selected)}</h2>
            <p>{fmt(totalEvents)} رویداد ثبت‌شده در این روز</p>
          </div>
        </div>
        {totalEvents > 0 && (
          <>
            <div className="calendar-day-totals">
              <div>
                <span>فروش کارت‌خوان</span>
                <b>
                  {fmt(
                    selectedEntries
                      .filter((e) => e.tag === "فروش کارت‌خوان")
                      .reduce((a, e) => a + e.amount, 0),
                  )}{" "}
                  تومان
                </b>
              </div>
              <div>
                <span>فروش نقدی</span>
                <b>
                  {fmt(
                    selectedEntries
                      .filter((e) => e.tag === "فروش نقدی")
                      .reduce((a, e) => a + e.amount, 0),
                  )}{" "}
                  تومان
                </b>
              </div>
              <div>
                <span>فروش نسیه</span>
                <b>
                  {fmt(
                    legacyCreditEntriesTotal(selectedEntries, selectedInvoices) +
                    selectedInvoices
                      .filter((r) => r.type === "sale")
                      .reduce((a, r) => a + Math.max(0, r.total - r.paid), 0),
                  )}{" "}
                  تومان
                </b>
              </div>
              <div>
                <span>وصول نسیه</span>
                <b>
                  {fmt(
                    selectedEntries
                      .filter((e) => e.tag === "وصول نسیه")
                      .reduce((a, e) => a + e.amount, 0),
                  )}{" "}
                  تومان
                </b>
              </div>
              <div>
                <span>جمع همه دریافتی‌ها</span>
                <b>{fmt(dayIncome)} تومان</b>
              </div>
              <div>
                <span>جمع همه پرداختی‌ها</span>
                <b>{fmt(dayOutcome)} تومان</b>
              </div>
            </div>
            <div className="calendar-category-list">
              {groups.map(([tag, g]) => (
                <div className="calendar-category" key={tag}>
                  <b>{tag}</b>
                  <span>{fmt(g.count)} مورد</span>
                  <strong>{fmt(g.income + g.outcome)} تومان</strong>
                </div>
              ))}
            </div>
          </>
        )}
        <EntryList entries={selectedEntries} onEdit={onEditEntry} onDelete={onDeleteEntry} onDetails={onDetailsEntry} />
        {selectedInvoices.map((record) => (
          <div className="calendar-invoice-event" key={`invoice-${record.id}`}>
            <div className="sale-amount-row">
              <span>
                {record.type === "purchase" ? "فاکتور خرید" : "فاکتور فروش"} ·{" "}
                {record.supplier || "بدون نام شخص"}
              </span>
              <b>{fmt(record.total)} تومان</b>
            </div>
            <small>
              پرداخت‌شده: {fmt(record.paid)} · مانده: {fmt(Math.max(0, record.total - record.paid))}{" "}
              تومان
            </small>
            {onEditInvoice && (
              <button className="btn btn-outline calendar-invoice-edit" onClick={() => onEditInvoice(record)}>
                <Edit3 size={15} /> ویرایش جزئیات فاکتور
              </button>
            )}
            {record.lines.map((line) => (
              <div className="sale-line" key={line.id}>
                <span>
                  {line.name} · {fmt(line.qty)} عدد
                </span>
                <b>{fmt(line.unitPrice * line.qty)} تومان</b>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
function InvoiceHistoryCard({
  record,
  onEdit,
  onDelete,
  onPay,
}: {
  record: InvoiceRecord;
  onEdit?: (r: InvoiceRecord) => void;
  onDelete?: (r: InvoiceRecord) => void;
  onPay?: (r: InvoiceRecord) => void;
}) {
  return (
    <div className="invoice-history-card">
      <div>
        <b>
          {record.supplier ||
            (record.type === "purchase" ? "تأمین‌کننده ثبت نشده" : "مشتری ثبت نشده")}
        </b>
        <small>
          {jalali(record.date)} · {record.lines.length} قلم کالا
        </small>
      </div>
      <div>
        <strong>{fmt(record.total)} تومان</strong>
        <small>
          پرداخت: {fmt(record.paid)} · مانده: {fmt(Math.max(0, record.total - record.paid))}
        </small>
      </div>
      {record.type === "purchase" && record.paid < record.total && onPay && (
        <button className="btn btn-outline" onClick={() => onPay(record)}>
          ثبت پرداخت
        </button>
      )}
      {onEdit && <button className="icon-btn" onClick={() => onEdit(record)} title="ویرایش فاکتور"><Edit3 size={16} /></button>}
      {onDelete && <button className="icon-btn danger-icon" onClick={() => onDelete(record)} title="حذف فاکتور"><Trash2 size={16} /></button>}
      <details>
        <summary>جزئیات اقلام و پرداخت‌ها</summary>
        {record.payments?.map((payment) => (
          <p key={payment.id}>
            پرداخت {fmt(payment.amount)} تومان ·{" "}
            {(payment.account as string) === "cashbox"
              ? "کارت فروشگاه"
              : payment.account === "cash"
                ? "نقدی"
                : payment.account === "card"
                  ? "کارت فروشگاه"
                  : "وجوه در راه"}{" "}
            · {jalali(payment.date)}
          </p>
        ))}
        {record.lines.map((l) => (
          <p key={l.id}>
            {l.name} · {l.category} · {fmt(l.qty)} × {fmt(l.unitPrice)} = {fmt(l.qty * l.unitPrice)}{" "}
            تومان
          </p>
        ))}
      </details>
    </div>
  );
}
function InvoicePanel({
  file,
  preview,
  ready,
  invoiceLoading,
  type,
  onType,
  onPick,
  onApprove,
  supplier,
  setSupplier,
  invoiceDate,
  setInvoiceDate,
  paid,
  setPaid,
  cashPaid,
  setCashPaid,
  lines,
  setLines,
  onAddLine,
}: {
  file: File | null;
  preview: string;
  ready: boolean;
  invoiceLoading: boolean;
  type: "purchase" | "sale";
  onType: (v: "purchase" | "sale") => void;
  onPick: () => void;
  onApprove: () => void;
  supplier: string;
  setSupplier: (v: string) => void;
  invoiceDate: string;
  setInvoiceDate: (v: string) => void;
  paid: string;
  setPaid: (v: string) => void;
  cashPaid: string;
  setCashPaid: (v: string) => void;
  lines: InvoiceLine[];
  setLines: (v: InvoiceLine[] | ((p: InvoiceLine[]) => InvoiceLine[])) => void;
  onAddLine: () => void;
}) {
  const total = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  return (
    <section className="panel invoice-panel">
      <div className="panel-head">
        <div>
          <h2>
            <FileImage size={18} /> ثبت از روی عکس فاکتور
          </h2>
          <p>فاکتور خرید و فروش جداست؛ اطلاعات را پیش از تأیید کنترل کن.</p>
        </div>
      </div>
      <div className="invoice-tabs">
        <button className={type === "purchase" ? "active" : ""} onClick={() => onType("purchase")}>
          فاکتور خرید
        </button>
        <button className={type === "sale" ? "active" : ""} onClick={() => onType("sale")}>
          فاکتور فروش
        </button>
      </div>
      {!file ? (
        <button className="upload-zone" onClick={onPick}>
          <span>
            <Upload size={23} />
          </span>
          <b>تصویر یا PDF فاکتور را انتخاب کن</b>
          <small>
            {invoiceLoading
              ? "در حال خواندن خودکار فاکتور با تینا…"
              : "پس از بارگذاری، اطلاعات فاکتور برای بررسی و تأیید آماده می‌شود."}
          </small>
        </button>
      ) : (
        <div className="invoice-review">
          {preview && file.type.startsWith("image/") ? (
            <img src={preview} alt="پیش‌نمایش فاکتور" />
          ) : (
            <div className="file-placeholder">
              <FileText size={36} />
              <b>{file.name}</b>
            </div>
          )}
          <div className="invoice-data">
            <span className="soft-badge">
              {type === "purchase" ? "فاکتور خرید" : "فاکتور فروش"}
            </span>
            <h3>{file.name}</h3>
            <p>
              {invoiceLoading
                ? "تینا نام فروشنده را جدا از ردیف کالاها و هر کالا را با دسته، تعداد و قیمت خرید استخراج می‌کند…"
                : "نام فروشنده، تاریخ و مبلغ‌های فاکتور جدا از نام و مشخصات کالاها ثبت می‌شوند."}
            </p>
            {type === "sale" && (
              <>
                <label className="field-label">نام مشتری</label>
                <input
                  className="form-input"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  placeholder="نام مشتری"
                />
                <label className="field-label">تاریخ فاکتور</label>
                <PersianDateInput value={invoiceDate} onChange={setInvoiceDate}/>
                
              </>
            )}
            <div className="invoice-lines">
              <div className="invoice-lines-head">
                <b>اقلام فاکتور</b>
                <button className="text-link" onClick={onAddLine}>
                  <Plus size={14} /> افزودن قلم
                </button>
              </div>
              {lines.map((l, i) => (
                <div className="invoice-line" key={l.id}>
                  <input
                    placeholder="نام محصول"
                    value={l.name}
                    onChange={(e) =>
                      setLines((v) =>
                        v.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                name: e.target.value,
                                category: inferCategory(e.target.value),
                              }
                            : x,
                        ),
                      )
                    }
                  />
                  <select
                    value={l.category}
                    onChange={(e) =>
                      setLines((v) =>
                        v.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)),
                      )
                    }
                  >
                    {categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <input
                    inputMode="decimal"
                    type="number"
                    min="0"
                    placeholder="تعداد"
                    value={l.qty}
                    onChange={(e) =>
                      setLines((v) =>
                        v.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) } : x)),
                      )
                    }
                  />
                  <input
                    inputMode="numeric"
                    type="number"
                    min="0"
                    placeholder="قیمت واحد"
                    value={l.unitPrice || ""}
                    onChange={(e) =>
                      setLines((v) =>
                        v.map((x, j) =>
                          j === i ? { ...x, unitPrice: Number(e.target.value) } : x,
                        ),
                      )
                    }
                  />
                  <b>{fmt(l.qty * l.unitPrice)}</b>
                  <button
                    className="icon-btn"
                    onClick={() => setLines((v) => v.filter((x) => x.id !== l.id))}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
            {type === "purchase" && (
              <div className="purchase-invoice-header">
                <div className="invoice-lines-head">
                  <b>مشخصات فاکتور خرید</b>
                  <small>پس از تکمیل همه کالاها وارد شود</small>
                </div>
                <label className="field-label">نام فروشنده</label>
                <input
                  className="form-input"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  placeholder="نام فروشنده / تأمین‌کننده"
                />
                <label className="field-label">تاریخ خرید</label>
                <PersianDateInput value={invoiceDate} onChange={setInvoiceDate}/>
                
              </div>
            )}
            <div className="invoice-total">
              <span>{type === "purchase" ? "مبلغ کل فاکتور خرید" : "جمع کل اقلام"}</span>
              <b>{fmt(total)} تومان</b>
            </div>
            <label className="field-label">پرداخت از کارت فروشگاه</label>
            <input className="form-input" inputMode="numeric" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="مبلغ پرداخت کارت" />
            <label className="field-label">پرداخت نقدی</label>
            <input className="form-input" inputMode="numeric" value={cashPaid} onChange={(e) => setCashPaid(e.target.value)} placeholder="مبلغ پرداخت نقدی" />
            <div className="invoice-total">
              <span>جمع پرداخت‌شده</span>
              <b>{fmt((Number(paid) || 0) + (Number(cashPaid) || 0))} تومان</b>
            </div>
            <div className="invoice-total">
              <span>مانده بدهی فاکتور</span>
              <b>{fmt(Math.max(0, total - (Number(paid) || 0) - (Number(cashPaid) || 0)))} تومان</b>
            </div>
            <button className="btn btn-primary" onClick={onApprove} disabled={invoiceLoading}>
              <Check size={16} />
              {ready ? "فاکتور ثبت شد" : "تأیید و ثبت فاکتور"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
