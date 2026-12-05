import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase-client";

const uploadInput = z.object({
  imageBase64: z.string().min(1).max(550_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  accessToken: z.string().min(20).max(4096),
});

export const uploadProductImageServer = createServerFn({ method: "POST" })
  .validator(uploadInput)
  .handler(async ({ data }) => {
    const binary = atob(data.imageBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: data.mimeType });
    if (blob.size > 400 * 1024) {
      throw new Error("حجم عکس باید کمتر از ۴۰۰ کیلوبایت باشد.");
    }

    const extension = data.mimeType === "image/png" ? "png" : data.mimeType === "image/webp" ? "webp" : "jpg";
    const path = `${crypto.randomUUID()}.${extension}`;
    let response: Response;
    try {
      response = await fetch(`${SUPABASE_URL}/storage/v1/object/product-images/${path}`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${data.accessToken}`,
          "Content-Type": data.mimeType,
          "x-upsert": "false",
        },
        body: blob,
      });
    } catch (error: any) {
      console.error("Product image storage request failed", error);
      throw new Error("ارتباط سرور با فضای ذخیره‌سازی برقرار نشد؛ چند لحظه بعد دوباره تلاش کن.");
    }

    if (!response.ok) {
      const detail = await response.text();
      console.error("Product image storage rejected upload", response.status, detail);
      throw new Error(detail || `بارگذاری عکس انجام نشد (${response.status}).`);
    }

    return `${SUPABASE_URL}/storage/v1/object/public/product-images/${path}`;
  });
