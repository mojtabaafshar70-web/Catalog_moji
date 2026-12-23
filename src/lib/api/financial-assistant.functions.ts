import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import process from "node:process";
import { bindings } from "../bindings.server";

const SUPABASE_URL = "https://wvraepsxjuizpajkkeay.supabase.co";
const SUPABASE_PUBLIC_KEY = "sb_publishable_uRpFRMsg5aIwLqMWIFDlbg_i0WsQhww";

async function hasActiveSession(accessToken: string): Promise<boolean> {
  if (!accessToken || accessToken.length < 20) return false;
  try {
    const headers = { apikey: SUPABASE_PUBLIC_KEY, Authorization: `Bearer ${accessToken}` };
    const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers, signal: AbortSignal.timeout(8000),
    });
    if (!userResponse.ok) return false;
    const user = await userResponse.json() as { id?: string };
    if (!user.id) return false;
    const profileResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?select=is_active&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      { headers, signal: AbortSignal.timeout(8000) },
    );
    if (!profileResponse.ok) return false;
    const profiles = await profileResponse.json() as { is_active?: boolean }[];
    return profiles[0]?.is_active === true;
  } catch {
    return false;
  }
}

const inputSchema = z.object({
  message: z.string().min(1).max(5000),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  accessToken: z.string().min(20).max(4096),
});

const eventSchema = z.object({
  title: z.string().min(1).max(160),
  detail: z.string().max(500).default(""),
  amount: z.coerce.number().positive().max(100_000_000_000),
  kind: z.enum(["in", "out"]),
  tag: z.enum([
    "فروش کارت‌خوان",
    "فروش نقدی",
    "فروش نسیه",
    "وصول نسیه",
    "خرید کالا",
    "خرید نسیه",
    "پرداخت بدهی",
    "هزینه مغازه",
    "برداشت شخصی",
    "سایر دریافت‌ها",
    "سایر پرداخت‌ها",
    "مرجوعی فروش",
    "تنظیم موجودی کارت",
    "تنظیم موجودی نقدی",
  ]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  account: z.enum(["cash", "card", "transit"]).nullable().default(null),
  balanceTarget: z.enum(["manager", "partner"]).nullable().default(null),
  balanceDelta: z.coerce.number().default(0),
  balanceAccount: z.enum(["cash", "card", "transit"]).nullable().default(null),
  balanceSet: z.coerce.number().min(0).nullable().default(null),
  productName: z.string().max(160).optional(),
  quantity: z.coerce.number().positive().max(100000).optional(),
  supplierAction: z.enum(["record","payment"]).optional(),
  supplierName: z.string().max(160).optional(),
  supplierTargetId: z.string().max(160).optional(),
  note: z.string().max(500).optional(),
});

const resultSchema = z.object({ events: z.array(eventSchema).max(20) });

export const understandFinancialMessage = createServerFn({ method: "POST" })
  .validator(inputSchema)
  .handler(async ({ data }) => {
    if (!(await hasActiveSession(data.accessToken))) return { ok: false as const, configured: true as const, events: [] };
    const apiKey = bindings().GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) return { ok: false as const, configured: false as const, events: [] };

    const prompt = `تو دستیار حسابداری یک فروشگاه ابزار و یراق هستی. پیام کاربر را به رویدادهای مالی مستقل تبدیل کن. امروز ${data.today} است. پیام ممکن است چند رویداد و چند مبلغ داشته باشد.
فقط JSON معتبر با ساختار {"events":[...]} برگردان؛ هیچ توضیح یا markdown نده.
هر رویداد باید این فیلدها را داشته باشد: title, detail, amount, kind, tag, date, account, balanceTarget, balanceDelta, balanceAccount, balanceSet. برای مرجوعی همچنین productName و quantity را برگردان. برای تنظیم مستقیم موجودی، balanceAccount را cash یا card و balanceSet را عدد موجودی جدید بگذار؛ این رویداد نباید در entries به‌عنوان فروش یا هزینه ثبت شود.
amount همیشه عدد مثبت به تومان باشد. اعداد فارسی/عربی را درست بخوان. لحن کاربر ممکن است کاملاً خودمانی و محاوره‌ای باشد؛ عبارت‌هایی مثل «فروختم»، «کارت کشیدم»، «نقد گرفتم»، «جنس آوردم»، «پول دادم»، «تسویه کردم»، «پس دادم» و «مرجوع شد» را بر اساس معنی تشخیص بده. تاریخ را به میلادی YYYY-MM-DD تبدیل کن؛ اگر تاریخ گفته نشده امروز را بگذار. اگر تاریخ یا مبلغ یک رویداد واقعاً مبهم است آن رویداد را حذف کن، حدس نزن.
قواعد حساب‌ها: فروش کارت‌خوان => kind=in, tag="فروش کارت‌خوان", account="card". فروش نقدی => in, "فروش نقدی", account="cash". فروش نسیه => in, "فروش نسیه", account=null. وصول نسیه => in, "وصول نسیه", account را طبق گفته کاربر cash یا card بگذار. خریدی که پرداخت شده => out, "خرید کالا", account فقط طبق منبع گفته‌شده cash یا card. خرید پرداخت‌نشده/نسیه => out, "خرید نسیه", account=null. پرداخت بدهی فروشنده => out, "پرداخت بدهی", account cash یا card. هزینه مغازه => out, "هزینه مغازه", account طبق گفته کاربر. اگر موضوع کرایه مغازه است، title را دقیقاً "کرایه مغازه" بگذار و detail را با بازه اجاره (مثلاً ۲۰ آذر تا ۲۰ دی) و نام گیرنده/صاحب‌حساب در صورت ذکرشده کامل کن؛ date فقط تاریخ واقعی پرداخت است. اگر منبع پرداخت برای خرید/هزینه مشخص نیست، account=null و در detail بنویس «منبع پرداخت مشخص نشده؛ قبل از ثبت باید انتخاب شود».
هر فروش نقدی یا کارت‌خوان باید رویداد جدا باشد، حتی اگر در یک پیام هر دو گفته شده باشند. هیچ‌وقت مبالغ دو رویداد را با هم جمع نکن. عددی که پس از واژه‌هایی مثل «تعداد»، «عدد»، «قلم» یا «مورد» آمده تعداد کالا است، نه مبلغ پول. اگر مبلغ کل خرید و مبلغ پرداخت‌شده هر دو گفته شده‌اند، دو رویداد بساز: مانده پرداخت‌نشده با tag خرید نسیه و مبلغ پرداخت‌شده با tag خرید کالا و حساب انتخاب‌شده. اگر فقط پرداخت جزئی به بدهی قبلی است از tag پرداخت بدهی استفاده کن.
اگر کاربر گفت مدیر یا شریک به فروشگاه پول داده یا از فروشگاه پول گرفته، رویداد را با balanceTarget برابر manager یا partner و balanceDelta تنظیم کن: عدد مثبت یعنی فروشگاه به آن شخص بدهکارتر می‌شود؛ عدد منفی یعنی بدهی فروشگاه به او کمتر می‌شود/او به فروشگاه بدهکار می‌شود. اگر رویداد فقط دریافت/پرداخت عادی است balanceTarget=null و balanceDelta=0.
برای فروش قلمی/جزئی که نام کالا و تعداد دارد: برای هر قلم یک رویداد مستقل بساز؛ amount مبلغ فروش همان قلم، kind=in، tag مطابق روش دریافت (فروش کارت‌خوان/فروش نقدی/فروش نسیه)، productName نام دقیق کالا همان‌طور که کاربر گفته و quantity تعداد صحیح فروخته‌شده. اگر مبلغ کل چند قلم داده شده و تفکیک قیمت هر قلم معلوم نیست، رویداد قلمی نساز و فقط فروش کلی را ثبت کن؛ هیچ قیمت یا تعدادی را حدس نزن. ثبت رویداد قلمی باعث کسر تعداد از موجودی همان کالا می‌شود. برای خرید کالای قلمی نیز فقط وقتی نام کالا و تعداد صریح است productName و quantity را بده؛ ثبت خرید کالا باعث افزایش موجودی همان کالا می‌شود. برای خرید نسیه‌ای که بعداً پرداخت می‌شود، فقط رویداد خرید کالا/خرید نسیه اولیه موجودی را تغییر دهد؛ پرداخت بدهی بعدی نباید موجودی را دوباره زیاد کند.
برای مرجوعی کالای فروخته‌شده: kind=out، tag="مرجوعی فروش"، amount=مبلغی که به مشتری پس داده می‌شود، account فقط cash یا card طبق گفته کاربر، productName نام دقیق کالا مطابق کاتالوگ و quantity تعداد مرجوعی. اگر نام کالا یا تعداد یا حساب بازپرداخت معلوم نیست، رویداد را حذف کن یا account=null بگذار تا پیش از ثبت از کاربر سؤال شود؛ هرگز کالا یا تعداد را حدس نزن. مرجوعی باعث افزایش موجودی همان کالا می‌شود.
اگر کاربر صریحاً گفت «موجودی کارت فروشگاه X است»، «موجودی کارت X»، «موجودی نقدی X است» یا «موجودی نقدی X»، آن را تنظیم مستقیم موجودی تشخیص بده: برای کارت tag="تنظیم موجودی کارت"، balanceAccount="card" و balanceSet=X؛ برای نقدی tag="تنظیم موجودی نقدی"، balanceAccount="cash" و balanceSet=X. اگر گفت «موجودی کل کارت و نقدی X است» یا منظور جمع دو حساب بود، آن را مبهم بدان و رویداد تنظیم موجودی نساز. برای تنظیم مستقیم موجودی، amount را برابر max(X,1) قرار بده تا فقط برای اعتبارسنجی باشد.
برای بدهی فروشنده از tag خرید نسیه و پرداخت بدهی استفاده کن. برای طلب مشتری از فروش نسیه و وصول نسیه استفاده کن. اگر پیام درباره ثبت مانده حساب فروشنده با نام مشخص است، فیلد supplierAction="record"، supplierName=نام فروشنده، note=توضیحات و kind=out,tag="خرید نسیه",account=null,title="مانده حساب فروشنده" را برگردان؛ این مورد فاکتور یا هزینه عادی نیست. اگر پیام درباره پرداخت از حساب فروشنده مشخص است (مثلاً «۱۵ میلیون از حساب شیروانی از کارت فروشگاه پرداخت شد تاریخ ۲۴ آذر»)، supplierAction="payment"، supplierName، amount، account="card" یا "cash"، date و note را برگردان؛ اگر روش پرداخت مشخص نیست آن را مبهم بگذار تا سؤال شود. پرداخت فروشنده فقط یک‌بار به یک مانده باز همان شخص وصل شود؛ اگر چند مانده باز هست، قبل از ساخت رویداد سؤال کن. اگر کاربر درباره «گزارش کل بدهی‌ها» پرسید، رویداد مالی نساز و events را خالی برگردان.
اگر هیچ رویداد مالی روشنی وجود ندارد events خالی بده.
پیام کاربر: ${data.message}`;

    let response: Response | null = null;
    const fallbackModels = ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.1-flash-lite"];
    for (let attempt = 0; attempt < fallbackModels.length; attempt++) {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${fallbackModels[attempt]}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(15_000),
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" },
          }),
        },
      );
      if (response.status !== 503 || attempt === fallbackModels.length - 1) break;
      const retryBody = await response.clone().text().catch(() => "");
      console.warn("Tina financial AI model overloaded; switching model", { failedModel: fallbackModels[attempt], nextModel: fallbackModels[attempt + 1], detail: retryBody.slice(0, 300) });
    }
    if (!response?.ok) {
      console.error("Tina financial AI request failed", { status: response?.status ?? 0 });
      return { ok: false as const, configured: true as const, events: [] };
    }
    const payload = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const raw = payload.candidates?.[0]?.content?.parts?.find(
      (part) => typeof part.text === "string",
    )?.text;
    if (!raw) return { ok: false as const, configured: true as const, events: [] };
    try {
      const parsed = resultSchema.parse(JSON.parse(raw));
      return { ok: true as const, configured: true as const, events: parsed.events };
    } catch {
      return { ok: false as const, configured: true as const, events: [] };
    }
  });


const chatInputSchema = z.object({
  message: z.string().min(1).max(5000),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  accessToken: z.string().min(20).max(4096),
});

export const chatWithTina = createServerFn({ method: "POST" })
  .validator(chatInputSchema)
  .handler(async ({ data }) => {
    try {
      if (!(await hasActiveSession(data.accessToken))) return { ok: false as const, text: "", reason: "session" as const };
      const apiKey = bindings().GEMINI_API_KEY || process.env.GEMINI_API_KEY;
      if (!apiKey) return { ok: false as const, text: "", reason: "key" as const };
      const prompt = `تو تینا هستی، دستیار فارسی‌زبان و صمیمی فروشگاه ابزارآلات مجتبی. امروز ${data.today} است.
به سلام و احوال‌پرسی و پرسش‌های عمومی، طبیعی و کوتاه جواب بده. گفت‌وگوی عادی را به ثبت مالی تبدیل نکن.
اگر کاربر قصد ثبت خرید، فروش، هزینه یا پرداخت دارد، اطلاعات لازم را بپرس و بگو هیچ چیز بدون تأیید ثبت نمی‌شود. اطلاعات، عدد یا تاریخ نساز.
پاسخ کوتاه، گرم و فارسی باشد.
پیام کاربر: ${data.message}`;
      let response: Response | null = null;
      const fallbackModels = ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.1-flash-lite"];
      for (let attempt = 0; attempt < fallbackModels.length; attempt++) {
        response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${fallbackModels[attempt]}:generateContent`, {
          method: "POST",
          signal: AbortSignal.timeout(15000),
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 350 } }),
        });
        if (response.status !== 503 || attempt === fallbackModels.length - 1) break;
        const retryBody = await response.clone().text().catch(() => "");
        console.warn("Tina chat AI model overloaded; switching model", { failedModel: fallbackModels[attempt], nextModel: fallbackModels[attempt + 1], detail: retryBody.slice(0, 300) });
      }
      if (!response?.ok) {
        const status = response?.status ?? 0;
        console.error("Tina chat AI request failed", { status });
        return { ok: false as const, text: "", reason: status === 503 ? "gemini_overloaded" as const : "gemini_http" as const, status };
      }
      const payload = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const replyText = payload.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
      return replyText ? { ok: true as const, text: replyText } : { ok: false as const, text: "", reason: "gemini_empty" as const };
    } catch (error) {
      console.error("Tina chat request failed", error instanceof Error ? error.message : "unknown_error");
      return { ok: false as const, text: "", reason: "network" as const };
    }
  });
