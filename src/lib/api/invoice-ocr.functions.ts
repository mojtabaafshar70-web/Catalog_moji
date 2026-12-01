import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import process from "node:process";
import { bindings } from "../bindings.server";

const MAX_INVOICE_BYTES = 8 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_INVOICE_BYTES / 3) * 4;
const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;

const inputSchema = z.object({
  data: z
    .string()
    .min(20)
    .max(MAX_BASE64_LENGTH)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  mimeType: z.enum(allowedMimeTypes),
  type: z.enum(["purchase", "sale"]),
});

const resultSchema = z.object({
  supplier: z.string().optional().default(""),
  date: z.string().optional().default(""),
  paid: z.coerce.number().optional().default(0),
  lines: z
    .array(
      z.object({
        name: z.string(),
        category: z.string(),
        qty: z.coerce.number().nonnegative(),
        unitPrice: z.coerce.number().nonnegative(),
      }),
    )
    .default([]),
});

const promptFor = (type: "purchase" | "sale") => `
این تصویر/سند یک فاکتور ${type === "purchase" ? "خرید از تأمین‌کننده" : "فروش به مشتری"} است.
اطلاعات فاکتور را با دقت از روی تصویر استخراج کن.
فقط و فقط یک JSON معتبر بدون markdown برگردان با این ساختار:
{
  "supplier": "نام ${type === "purchase" ? "فروشنده یا تأمین‌کننده" : "مشتری"} یا خالی",
  "date": "تاریخ فاکتور به میلادی و دقیقاً با قالب YYYY-MM-DD؛ اگر تاریخ شمسی است خودت به میلادی تبدیل کن، و اگر خوانا نیست خالی",
  "paid": 0,
  "lines": [
    {"name":"نام کامل کالا بدون نام فروشنده","category":"یکی از: قفل، سیلندر و مغزی، دستگیره، لولا، ابزار، یراق‌آلات، چسب و ملزومات، سایر","qty":1,"unitPrice":0}
  ]
}
تمام مبلغ‌ها را در واحد تومان برگردان. اگر روی فاکتور صراحتاً «ریال» درج شده، مبلغ را بر ۱۰ تقسیم کن تا تومان شود؛ اگر واحد پول مشخص نیست، عدد را بدون تبدیل برگردان و در detail یا نام کالا حدس نزن (واحد را برای بازبینی کاربر روشن بگذار).
تمام اقلام را جداگانه استخراج کن. تعداد و قیمت واحد را از جمع کل خط تشخیص بده.
نام فروشنده فقط در فیلد مستقل supplier قرار می‌گیرد؛ هرگز نام فروشنده، نام شرکت، شماره فاکتور یا اطلاعات سربرگ را به ابتدا یا انتهای نام کالا اضافه نکن.
هر ردیف lines فقط یک کالای مستقل باشد و name فقط نام خود کالا/مدل آن باشد؛ category دسته همان کالا، qty تعداد و unitPrice ${type === "purchase" ? "قیمت خرید واحد" : "قیمت فروش واحد"} همان کالا است.
در هر دو نوع فاکتور، فقط مبلغی را که صراحتاً به‌عنوان پرداخت‌شده/دریافت‌شده درج شده در paid قرار بده؛ اگر پرداخت مشخص نیست صفر بگذار و از مبلغ کل نتیجه‌گیری نکن.
اگر یک مورد مبهم بود حدس نزن؛ آن فیلد را خالی یا صفر بگذار.
`;

export const extractInvoice = createServerFn({ method: "POST" })
  .validator(inputSchema)
  .handler(async ({ data }) => {
    const apiKey = bindings().GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey)
      return {
        ok: false as const,
        configured: false as const,
        error: "GEMINI_API_KEY تنظیم نشده است.",
      };

    let response: Response;
    try {
      response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        {
          method: "POST",
          signal: AbortSignal.timeout(25_000),
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { inlineData: { mimeType: data.mimeType, data: data.data } },
                  { text: promptFor(data.type) },
                ],
              },
            ],
            generationConfig: { temperature: 0, responseMimeType: "application/json" },
          }),
        },
      );
    } catch {
      return {
        ok: false as const,
        configured: true as const,
        error: "ارتباط با سرویس OCR برقرار نشد یا زمان پاسخ تمام شد؛ دوباره تلاش کن.",
      };
    }

    if (!response.ok) {
      return {
        ok: false as const,
        configured: true as const,
        error: `سرویس OCR پاسخ خطا داد (کد ${response.status}). بعداً دوباره تلاش کن.`,
      };
    }

    const payload = (await response.json()) as any;
    const text = payload?.candidates?.[0]?.content?.parts?.find(
      (part: any) => typeof part?.text === "string",
    )?.text;
    if (!text)
      return {
        ok: false as const,
        configured: true as const,
        error: "از فاکتور پاسخی دریافت نشد.",
      };

    try {
      const parsed = resultSchema.parse(JSON.parse(text));
      return { ok: true as const, configured: true as const, data: parsed };
    } catch {
      return {
        ok: false as const,
        configured: true as const,
        error: "پاسخ OCR قابل خواندن نبود؛ فاکتور را دستی بررسی کن.",
      };
    }
  });
