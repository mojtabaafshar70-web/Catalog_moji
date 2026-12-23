import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Search, MapPin, Phone, ShoppingBag, Plus, Minus, Trash2, Send, ArrowUpRight, Store, BadgePercent, Camera, History, UserRound, LogOut, Check, MessageCircle, Star } from "lucide-react";
import { rest, rpc } from "@/lib/supabase-client";

export const Route = createFileRoute("/shop")({ component: PublicShop });
type ShopProduct = { id: string; name: string; category: string; description?: string; stock: number; sell: number; discount?: number; discountUntil?: string; imageUrl?: string | null };
const discountExpiryMs = (date: string) => date ? new Date(`${date}T20:30:00.000Z`).getTime() : 0;
const isDiscountActive = (p: ShopProduct, now: number) => Number(p.discount || 0) > 0 && discountExpiryMs(p.discountUntil || "") > now;
type ProductRating = { product_id: string; average_rating: number; rating_count: number; can_rate: boolean; customer_rating: number | null };
type CartLine = { product: ShopProduct; qty: number };
type Customer = { id:string; name:string; phone:string; city?:string|null; address?:string|null; last_order_at?:string|null };
type Order = { order_id:string; order_number:number; status:string; customer_name:string; customer_phone:string; total_amount:number; deposit_amount:number; manager_note?:string|null; created_at:string; reviewed_at?:string|null; customer_payment_reported_at?:string|null; payment_verified_at?:string|null; card_number?:string|null; card_holder_name?:string|null };
const fmt = (n: number) => new Intl.NumberFormat("fa-IR").format(n);
const normalizePhone = (s:string) => s.replace(/[۰-۹]/g,d=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\s/g,"");
function token(): string { const bytes=new Uint8Array(32); crypto.getRandomValues(bytes); return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join(""); }
function PublicShop() {
  const [products,setProducts]=useState<ShopProduct[]>([]), [query,setQuery]=useState(""), [cart,setCart]=useState<CartLine[]>([]), [selectedCategory,setSelectedCategory]=useState("همه محصولات"), [categoryMenuOpen,setCategoryMenuOpen]=useState(false), [detailProduct,setDetailProduct]=useState<ShopProduct|null>(null);
  const [ratingSummaries,setRatingSummaries]=useState<Record<string,ProductRating>>({}), [ratingSavingId,setRatingSavingId]=useState<string|null>(null);
  const [name,setName]=useState(""), [phone,setPhone]=useState(""), [city,setCity]=useState(""), [address,setAddress]=useState(""), [note,setNote]=useState("");
  const [customer,setCustomer]=useState<Customer|null>(null), [orders,setOrders]=useState<Order[]>([]), [accessToken,setAccessToken]=useState("");
  const [loading,setLoading]=useState(true), [sending,setSending]=useState(false), [sent,setSent]=useState(false), [error,setError]=useState(""), [paymentReportingId,setPaymentReportingId]=useState<string|null>(null);
  const [receiptDataByOrder,setReceiptDataByOrder]=useState<Record<string,string>>({}), [paymentConfirmedByOrder,setPaymentConfirmedByOrder]=useState<Record<string,boolean>>({}), [receiptProcessingId,setReceiptProcessingId]=useState<string|null>(null);
  const [requestName,setRequestName]=useState(""), [requestNote,setRequestNote]=useState(""), [requestImage,setRequestImage]=useState(""), [requestSent,setRequestSent]=useState(false), [requests,setRequests]=useState<any[]>([]);
  const [requestChats,setRequestChats]=useState<Record<string,any[]>>({}), [requestChatDrafts,setRequestChatDrafts]=useState<Record<string,string>>({}), [requestChatSending,setRequestChatSending]=useState<string|null>(null);
  const requestChatsRef=useRef<Record<string,any[]>>({});
  const [clockNow,setClockNow]=useState(Date.now());
  useEffect(()=>{const timer=window.setInterval(()=>setClockNow(Date.now()),1000);return()=>window.clearInterval(timer)},[]);

  useEffect(()=>{
    document.title = customer?.name ? `${customer.name} | ابزارآلات مجتبی` : "فروشگاه ابزارآلات مجتبی";
    let alive=true;
    let catalogTimer: number | undefined;
    (async()=>{
      const refreshCatalog=async()=>{
        try {
          const data=await rest(`/rest/v1/public_catalog?select=id,name,description,category,sale_price,stock,image_url,discount_percent,discount_until&order=name.asc`);
          if(alive) setProducts((data||[]).map((p:any)=>({id:p.id,name:p.name,category:p.category||"سایر",description:p.description||"",stock:Number(p.stock||0),sell:Number(p.sale_price||0),discount:Number(p.discount_percent||0),discountUntil:p.discount_until||"",imageUrl:p.image_url||null})));
        } catch(e:any) { if(alive) setError("اتصال فروشگاه برقرار نشد. لطفاً چند لحظه بعد دوباره تلاش کن."); }
      };
      await refreshCatalog();
      catalogTimer=window.setInterval(refreshCatalog,15000);
      try {
        const saved=localStorage.getItem("hesabdar-customer-token");
        if(saved && saved.length>=32) {
          const [profile,rows,requestRows]=await Promise.all([
            rpc("get_customer_profile",{p_access_token:saved}),
            rpc("get_customer_orders",{p_access_token:saved}),
            rpc("get_customer_requests",{p_access_token:saved})
          ]);
          if(alive && profile && profile.id) { setAccessToken(saved); setCustomer(profile); setName(profile.name||""); setPhone(profile.phone||""); setCity(profile.city||""); setAddress(profile.address||""); setOrders(rows||[]); setRequests(requestRows||[]); }
        }
      } catch { /* stale token: start a fresh customer session */ }
      if(alive) setLoading(false);
    })();
    return()=>{alive=false;if(catalogTimer!==undefined)window.clearInterval(catalogTimer)};
  },[]);

  useEffect(()=>{
    let alive=true;
    (async()=>{
      try {
        const rows=await rpc("get_product_rating_summaries",{p_access_token:accessToken||null});
        if(alive) setRatingSummaries(Object.fromEntries((rows||[]).map((r:ProductRating)=>[r.product_id,r])));
      } catch { /* ratings are supplemental; keep the catalog usable if unavailable */ }
    })();
    return()=>{alive=false};
  },[accessToken,products.length]);

  async function submitProductRating(productId:string,value:number){
    if(!accessToken){setError("برای ثبت امتیاز، ابتدا با ثبت سفارش و شماره موبایل، حساب مشتری خود را فعال کن.");return;}
    setRatingSavingId(productId);setError("");
    try{
      await rpc("submit_customer_product_rating",{p_access_token:accessToken,p_product_id:productId,p_rating:value});
      const rows=await rpc("get_product_rating_summaries",{p_access_token:accessToken});
      setRatingSummaries(Object.fromEntries((rows||[]).map((r:ProductRating)=>[r.product_id,r])));
    }catch(e:any){setError(e?.message||"ثبت امتیاز فقط پس از دریافت سفارش ممکن است.");}
    finally{setRatingSavingId(null);}
  }

  useEffect(()=>{requestChatsRef.current=requestChats},[requestChats]);

  useEffect(()=>{
    if(!accessToken) return;
    let alive=true;
    const poll=async()=>{
      try{
        const [rows,requestRows]=await Promise.all([
          rpc("get_customer_orders",{p_access_token:accessToken}),
          rpc("get_customer_requests",{p_access_token:accessToken})
        ]);
        if(alive){setOrders(rows||[]);setRequests(requestRows||[]);}
        const requestIds: string[] = (requestRows || []).map((request: any) => String(request.id));
        await Promise.all(requestIds.map(async requestId=>{
          try{
            const messages=await rpc("get_customer_request_messages",{p_access_token:accessToken,p_request_id:requestId});
            if(alive)setRequestChats(v=>({...v,[requestId]:messages||[]}));
          }catch{}
        }));
      }catch{}
    };
    void poll();
    const id=window.setInterval(poll,10000);
    return()=>{alive=false;window.clearInterval(id)};
  },[accessToken]);

  const catalogCategories=useMemo(()=>Array.from(new Set(products.filter(p=>p.stock>0).map(p=>p.category||"سایر"))).sort((a,b)=>a.localeCompare(b,"fa")),[products]);
  const visible=useMemo(()=>products.filter(p=>p.stock>0&&(selectedCategory==="همه محصولات"||p.category===selectedCategory)&&p.name.toLocaleLowerCase("fa").includes(query.trim().toLocaleLowerCase("fa"))).sort((a,b)=>a.name.localeCompare(b.name,"fa")),[products,query,selectedCategory]);
  const activeDiscounts=useMemo(()=>products.filter(p=>p.stock>0&&isDiscountActive(p,clockNow)).sort((a,b)=>(b.discount||0)-(a.discount||0)),[products,clockNow]);
  const price=(p:ShopProduct)=>{const active=isDiscountActive(p,clockNow);return Math.round(p.sell*(active?(100-(p.discount||0))/100:1));};
  const total=cart.reduce((s,x)=>s+x.qty*price(x.product),0);
  function add(p:ShopProduct,delta:number){setCart(old=>{const current=old.find(x=>x.product.id===p.id)?.qty||0;const next=Math.max(0,Math.min(p.stock,current+delta));return next?[...old.filter(x=>x.product.id!==p.id),{product:p,qty:next}]:old.filter(x=>x.product.id!==p.id);});}

  async function ensureToken(){ if(accessToken) return accessToken; const t=token(); setAccessToken(t); localStorage.setItem("hesabdar-customer-token",t); return t; }
  async function sendOrder(){
    const ph=normalizePhone(phone);
    if(!name.trim()||!/^09\d{9}$/.test(ph)||!cart.length) return;
    setSending(true);setError("");
    try{
      const t=await ensureToken();
      const result=await rpc("submit_customer_order",{p_access_token:t,p_name:name.trim(),p_phone:ph,p_city:city.trim()||null,p_address:address.trim()||null,p_note:note.trim()||null,p_items:cart.map(x=>({product_id:x.product.id,quantity:x.qty,item_note:null}))});
      setSent(true);setCart([]);setNote("");
      const profile=await rpc("get_customer_profile",{p_access_token:t}); const rows=await rpc("get_customer_orders",{p_access_token:t});
      setCustomer(profile);setOrders(rows||[]);setRequests(await rpc("get_customer_requests",{p_access_token:t})||[]);setName(profile?.name||name.trim());setPhone(profile?.phone||ph);
    }catch(e:any){setError(e?.message||"ارسال سفارش انجام نشد.");}
    finally{setSending(false)}
  }
  async function refreshHistory(){ if(!accessToken)return; try{setOrders(await rpc("get_customer_orders",{p_access_token:accessToken})||[]);setRequests(await rpc("get_customer_requests",{p_access_token:accessToken})||[])}catch{} }
  async function handleReceiptImage(orderId:string,file?:File){
    if(!file)return;
    if(!file.type.startsWith("image/")){setError("فقط عکس فیش قابل ارسال است.");return;}
    if(file.size>8*1024*1024){setError("حجم عکس فیش خیلی زیاد است. لطفاً یک عکس واضح با حجم کمتر از ۸ مگابایت انتخاب کن.");return;}
    setReceiptProcessingId(orderId);setError("");
    try{
      const bitmap=await createImageBitmap(file,{imageOrientation:"from-image"});
      const maxSide=1200;
      const scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext("2d");
      if(!ctx)throw new Error("canvas unavailable");
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      bitmap.close();
      let blob:Blob|null=null;
      for(const quality of [0.78,0.68,0.58]){
        blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
        if(blob && blob.size<=700*1024)break;
      }
      if(!blob)throw new Error("image compression failed");
      if(blob.size>900*1024)throw new Error("عکس فیش بعد از فشرده‌سازی هنوز بزرگ است. یک عکس ساده‌تر انتخاب کن.");
      const reader=new FileReader();
      reader.onload=()=>{setReceiptDataByOrder(v=>({...v,[orderId]:String(reader.result||"")}));setPaymentConfirmedByOrder(v=>({...v,[orderId]:false}));setReceiptProcessingId(null);};
      reader.onerror=()=>{setReceiptProcessingId(null);setError("خواندن عکس فیش انجام نشد.");};
      reader.readAsDataURL(blob);
    }catch(e:any){setReceiptProcessingId(null);setError(e?.message||"پردازش عکس فیش انجام نشد.");}
  }
  async function reportPayment(order:Order){
    const receiptData=receiptDataByOrder[order.order_id]||"";
    const paymentConfirmed=!!paymentConfirmedByOrder[order.order_id];
    if(!accessToken||order.status!=="approved"||order.payment_verified_at||order.customer_payment_reported_at)return;
    if(!receiptData||!paymentConfirmed)return;
    try{setPaymentReportingId(order.order_id);await rpc("report_customer_payment",{p_access_token:accessToken,p_order_id:order.order_id,p_receipt_image_data:receiptData});setReceiptDataByOrder(v=>{const n={...v};delete n[order.order_id];return n;});setPaymentConfirmedByOrder(v=>{const n={...v};delete n[order.order_id];return n;});await refreshHistory();}
    catch(e:any){setError(e?.message||"ارسال فیش و اعلام پرداخت انجام نشد.");}
    finally{setPaymentReportingId(null)}
  }
  function scrollToCart(){document.getElementById("shop-checkout")?.scrollIntoView({behavior:"smooth",block:"start"});}
  async function copyCardNumber(value:string){
    try{await navigator.clipboard.writeText(value);setError("شماره کارت کپی شد.");window.setTimeout(()=>setError(""),2200)}
    catch{setError("کپی خودکار در این مرورگر ممکن نیست؛ شماره کارت را دستی انتخاب کن.")}
  }
  function resetCustomer(){localStorage.removeItem("hesabdar-customer-token");setAccessToken("");setCustomer(null);setOrders([]);setRequests([]);setRequestChats({});requestChatsRef.current={};setName("");setPhone("");setCity("");setAddress("");}
  function handleRequestImage(file?:File){if(!file)return;if(!file.type.startsWith("image/")){setError("فقط عکس قابل ارسال است.");return}if(file.size>500*1024){setError("برای ارسال مطمئن، حجم عکس باید کمتر از ۵۰۰ کیلوبایت باشد.");return}const r=new FileReader();r.onload=()=>setRequestImage(String(r.result||""));r.readAsDataURL(file);}
  async function loadRequestChat(requestId:string){if(!accessToken)return;try{const rows=await rpc("get_customer_request_messages",{p_access_token:accessToken,p_request_id:requestId});setRequestChats(v=>({...v,[requestId]:rows||[]}));}catch(e:any){setError(e?.message||"گفت‌وگو بارگذاری نشد.")}}
  async function sendRequestChat(requestId:string){const msg=(requestChatDrafts[requestId]||"").trim();if(!msg||!accessToken)return;setRequestChatSending(requestId);try{await rpc("send_customer_request_message",{p_access_token:accessToken,p_request_id:requestId,p_message:msg});setRequestChatDrafts(v=>({...v,[requestId]:""}));await loadRequestChat(requestId);}catch(e:any){setError(e?.message||"ارسال پیام انجام نشد.")}finally{setRequestChatSending(null)}}
  async function sendCatalogRequest(){
    if(!requestName.trim()||!name.trim()||!/^09\d{9}$/.test(normalizePhone(phone))) { setError("برای ثبت درخواست، نام و شماره موبایل را وارد کن."); return; }
    setSending(true);setError("");
    try {
      const t=await ensureToken();
      await rpc("ensure_customer",{p_access_token:t,p_name:name.trim(),p_phone:normalizePhone(phone),p_city:city.trim()||null,p_address:address.trim()||null});
      await rpc("submit_customer_request",{p_access_token:t,p_product_name:requestName.trim(),p_note:requestNote.trim()||null,p_image_data:requestImage||null});
      setRequests(await rpc("get_customer_requests",{p_access_token:t})||[]); setRequestName("");setRequestNote("");setRequestImage("");setRequestSent(true);
    } catch(e:any){setError(e?.message||"ثبت درخواست انجام نشد.");} finally{setSending(false)}
  }

  return <main className="public-shop" dir="rtl">
    <div className="shop-trust-neon" role="note" aria-label="اعتبار ما، اعتماد شماست"><span>اعتبار ما، اعتماد شماست</span></div>
    <header className="shop-hero"><div className="shop-brand"><span className="shop-brand-icon"><Store size={25}/></span><div className="shop-brand-title"><h1>ابزارآلات مجتبی <small className="shop-brand-owner">(افشار)</small></h1><p>همراه مطمئن ابزار و یراق شما</p></div></div><div className="shop-contact"><a href="tel:09100811101"><Phone size={17}/> ۰۹۱۰۰۸۱۱۱۰۱</a><a href="https://www.google.com/maps/search/?api=1&query=ساوه+خیابان+هلالی+جنب+اسدی+۴" target="_blank" rel="noreferrer"><MapPin size={17}/> ساوه، خیابان هلالی (اسدی)، جنب اسدی ۴</a><a href="https://instagram.com/abzar_mojtaba1" target="_blank" rel="noreferrer"><svg className="instagram-logo" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="2"/><circle cx="17.4" cy="6.7" r="1.2" fill="currentColor"/></svg> abzar_mojtaba1 <ArrowUpRight size={13}/></a></div></header>
    {activeDiscounts.length>0&&<section className="shop-special-offers" aria-label="پیشنهادهای ویژه و تخفیف‌دار">
      <div className="shop-special-heading"><div><span className="shop-special-kicker">🔥 فرصت محدود خرید</span><h2>پیشنهادهای ویژه فروشگاه</h2><p>این قیمت‌ها فقط تا پایان تاریخ اعلام‌شده معتبرند.</p></div><span className="shop-special-count">{fmt(activeDiscounts.length)} محصول تخفیف‌دار</span></div>
      <div className="shop-special-grid">{activeDiscounts.map(p=>{const left=Math.max(0,discountExpiryMs(p.discountUntil||"")-clockNow);const hours=Math.floor(left/3600000);const minutes=Math.floor((left%3600000)/60000);const seconds=Math.floor((left%60000)/1000);return <article className="shop-special-card" key={p.id}>
        <div className="shop-special-card-top"><span className="shop-special-percent">{fmt(Number(p.discount||0))}٪ تخفیف</span><span className="shop-special-until">تا {new Intl.DateTimeFormat("fa-IR-u-ca-persian",{day:"numeric",month:"long",year:"numeric"}).format(new Date(`${p.discountUntil}T12:00:00`))}</span></div>
        <div className="shop-special-product">{p.imageUrl?<img src={p.imageUrl} alt={p.name}/>:<div className="shop-special-placeholder"><ShoppingBag size={26}/></div>}<div><b>{p.name}</b><div className="shop-special-prices"><del>{fmt(p.sell)} تومان</del><strong>{fmt(price(p))} تومان</strong></div></div></div>
        <div className="shop-special-timer-meta"><span className="shop-special-timer-label">زمان باقی‌مانده</span><small className="shop-special-timer-date">پایان تخفیف: {new Intl.DateTimeFormat("fa-IR-u-ca-persian",{day:"numeric",month:"long",year:"numeric"}).format(new Date(`${p.discountUntil}T12:00:00`))}</small></div><div className="shop-special-timer" dir="ltr"><span>{fmt(hours).padStart(2,"۰")}</span><i>:</i><span>{fmt(minutes).padStart(2,"۰")}</span><i>:</i><span>{fmt(seconds).padStart(2,"۰")}</span></div><div className="shop-special-timer-units"><span>ساعت</span><span>دقیقه</span><span>ثانیه</span></div>
        <button type="button" className="shop-special-add" onClick={()=>{add(p,1);document.getElementById("shop-checkout")?.scrollIntoView({behavior:"smooth",block:"start"});}}>افزودن به سبد خرید <Plus size={16}/></button>
      </article>})}</div>
    </section>}
    <section className="shop-neon-ticker" aria-label="دسته‌بندی محصولات">
      <div className="shop-neon-marquee" dir="ltr">
        <div className="shop-neon-sequence" dir="rtl">
          <span>انواع قفل کتابی و آویز</span>
          <span>انواع قلاده و زنگوله (آهنی و برنجی)</span>
          <span>انواع زنجیر و کارابین</span>
          <span>انواع پیچ و لولا و یراق آلات</span>
          <span>انواع ابزار آلات دستی</span>
        </div>
      </div>
    </section>
    <section className="shop-category-selector" aria-label="دسته‌بندی محصولات">
      <button type="button" className="shop-category-button" onClick={()=>setCategoryMenuOpen(v=>!v)} aria-expanded={categoryMenuOpen}>
        <span>دسته‌بندی محصولات</span><span className="shop-category-current">{selectedCategory}</span><span aria-hidden="true">⌄</span>
      </button>
      {categoryMenuOpen&&<div className="shop-category-menu">
        <button type="button" className={selectedCategory==="همه محصولات"?"selected":""} onClick={()=>{setSelectedCategory("همه محصولات");setCategoryMenuOpen(false)}}>همه محصولات</button>
        {catalogCategories.map(category=><button type="button" key={category} className={selectedCategory===category?"selected":""} onClick={()=>{setSelectedCategory(category);setCategoryMenuOpen(false)}}>{category}</button>)}
      </div>}
    </section>
    {customer&&<section className="shop-welcome"><b>سلام {customer.name} 👋</b><p>این مرورگر مشتری شما را به خاطر می‌سپارد و سوابق سفارش‌ها و درخواست‌ها فقط برای همین مشتری قابل مشاهده است.</p><div className="shop-order-history"><button className="btn btn-outline" onClick={refreshHistory}><History size={16}/> مشاهده سوابق سفارش</button><button className="btn btn-outline" onClick={resetCustomer}><LogOut size={16}/> خروج از حساب مشتری</button></div></section>}
    <section className="shop-welcome"><span>فروشگاه آنلاین ابزار و یراق</span><h2>هر ابزاری که لازم داری، همین‌جا پیداش کن</h2><p>محصولات رو ببین، به سبد خرید اضافه کن و سفارش رو برای ما بفرست.</p></section>
    <section className="shop-catalog"><div className="shop-section-head"><div><h2>کاتالوگ محصولات</h2><p>محصولات فروشگاه</p></div><span className="shop-bag"><ShoppingBag size={18}/> {fmt(cart.reduce((s,x)=>s+x.qty,0))}</span></div><label className="shop-search"><Search size={19}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="نام محصول رو جست‌وجو کن..."/><kbd>جست‌وجو</kbd></label>
      <div className="shop-products compact-shop-grid">{loading?<div className="shop-empty">در حال بارگذاری کاتالوگ…</div>:visible.map((p,i)=>{const discounted=isDiscountActive(p,clockNow);const qty=cart.find(x=>x.product.id===p.id)?.qty||0;return <article role="button" tabIndex={0} aria-label={"مشاهده جزئیات "+p.name} onClick={()=>setDetailProduct(p)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setDetailProduct(p)}}} className={"shop-product compact-shop-product tile-"+(i%6)+(discounted?" shop-product-discounted":"")} key={p.id}>{p.imageUrl?<img className="shop-product-image" src={p.imageUrl} alt={p.name}/>:<div className="shop-product-art"><ShoppingBag size={25}/></div>}<div className="shop-product-info"><h3>{p.name}</h3><div className="shop-price">{discounted&&<del>{fmt(p.sell)} تومان</del>}<strong>{fmt(price(p))} <small>تومان</small></strong></div>{discounted&&<span className="shop-product-discount-badge">٪{fmt(Number(p.discount||0))} تخفیف</span>}<div className="shop-quantity compact-shop-quantity"><button aria-label="کاهش تعداد" onClick={e=>{e.stopPropagation();add(p,-1)}} disabled={!qty}><Minus size={13}/></button><b>{fmt(qty)}</b><button aria-label="افزایش تعداد" onClick={e=>{e.stopPropagation();add(p,1)}} disabled={qty>=p.stock}><Plus size={13}/></button></div></div></article>})}{!loading&&!visible.length&&<div className="shop-empty">فعلاً محصولی برای نمایش در کاتالوگ ثبت نشده.</div>}</div>
    </section>
    <section id="shop-checkout" className="shop-checkout"><div className="shop-section-head"><div><h2>سبد خرید و سفارش</h2><p>قیمت نهایی هنگام بررسی فروشگاه تأیید می‌شود.</p></div><ShoppingBag size={22}/></div>{cart.length===0?<p className="shop-empty">هنوز محصولی انتخاب نکردی.</p>:<><div className="shop-invoice"><div className="shop-invoice-head"><b>ابزارآلات مجتبی</b><span>پیش‌فاکتور مشتری</span></div><div className="shop-invoice-table-wrap"><table className="shop-invoice-table"><thead><tr><th>نام کالا</th><th>قیمت واحد</th><th>تعداد</th><th>مبلغ کل</th><th></th></tr></thead><tbody>{cart.map(x=><tr key={x.product.id}><td>{x.product.name}</td><td>{fmt(price(x.product))} تومان</td><td>{fmt(x.qty)}</td><td>{fmt(x.qty*price(x.product))} تومان</td><td><button onClick={()=>add(x.product,-x.qty)}><Trash2 size={15}/></button></td></tr>)}</tbody></table></div><div className="shop-invoice-total"><span>جمع کل</span><b>{fmt(total)} تومان</b></div></div><div className="shop-customer"><h3><UserRound size={18}/> اطلاعات مشتری</h3><input value={name} onChange={e=>setName(e.target.value)} placeholder="نام و نام خانوادگی"/><input value={phone} onChange={e=>setPhone(e.target.value)} inputMode="tel" placeholder="شماره موبایل"/><input value={city} onChange={e=>setCity(e.target.value)} placeholder="شهر (اختیاری)"/><input value={address} onChange={e=>setAddress(e.target.value)} placeholder="آدرس (اختیاری)"/><textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="توضیحات سفارش (اختیاری)"/><button className="shop-submit" onClick={sendOrder} disabled={sending||!name.trim()||!/^09\d{9}$/.test(normalizePhone(phone))}><Send size={17}/> {sending?"در حال ارسال…":"ارسال سفارش برای فروشگاه"}</button></div></>}</section>
    {orders.length>0&&<section className="shop-checkout"><div className="shop-section-head"><div><h2>سوابق سفارش‌های من</h2><p>این بخش فقط با شناسه امن همین مشتری باز می‌شود.</p></div><History size={22}/></div><div className="web-order-list">{orders.map(o=>{const receiptData=receiptDataByOrder[o.order_id]||"";const paymentConfirmed=!!paymentConfirmedByOrder[o.order_id];const receiptProcessing=receiptProcessingId===o.order_id;return <article className="web-order-card customer-order-card" key={o.order_id}>
      <div className="web-order-top"><div><b>فاکتور شماره {fmt(o.order_number)}</b><small>{new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeStyle:"short"}).format(new Date(o.created_at))}</small></div><strong>{fmt(o.total_amount)} تومان</strong></div>
      <div className="customer-order-status">{o.status==="pending"&&<span className="online-status status-pending">در انتظار بررسی فروشگاه</span>}{o.status==="approved"&&!o.payment_verified_at&&<span className="online-status status-approved">✓ سفارش شما تأیید شد</span>}{o.status==="rejected"&&<span className="online-status status-rejected">سفارش تأیید نشد</span>}{o.status==="cancelled"&&<span className="online-status status-rejected">سفارش لغو شد</span>}{o.payment_verified_at&&<span className="online-status status-payment-verified">✓ پرداخت تأیید شد</span>}{o.status==="fulfilled"&&<span className="online-status status-payment-verified">✓ سفارش ارسال شد</span>}</div>
      {o.status==="approved"&&!o.payment_verified_at&&<div className="customer-payment-panel"><b>لطفاً مبلغ کامل فاکتور را پرداخت کنید</b><p>مبلغ قابل پرداخت: <strong>{fmt(o.total_amount)} تومان</strong></p>{o.card_number?<div className="customer-card-details"><span>به نام: <b>{o.card_holder_name||"صاحب کارت"}</b></span><strong dir="ltr">{o.card_number}</strong><button className="btn btn-outline" onClick={()=>copyCardNumber(o.card_number!)}>کپی شماره کارت</button></div>:<p>اطلاعات کارت پرداخت هنوز توسط فروشگاه ثبت نشده است.</p>}{o.customer_payment_reported_at?<p className="payment-reported-note">✓ فیش و اعلام پرداخت شما دریافت شد؛ پس از بررسی فروشگاه تأیید می‌شود.</p>:<div className="receipt-submit-box"><label className="receipt-upload"><Camera size={18}/><span>{receiptData?"فیش آماده ارسال است":"انتخاب عکس فیش پرداخت"}</span><input type="file" accept="image/jpeg,image/png,image/webp,image/*" onChange={e=>handleReceiptImage(o.order_id,e.target.files?.[0])}/></label>{receiptProcessing&&<small className="receipt-help">در حال آماده‌سازی عکس فیش…</small>}{receiptData&&<img className="receipt-preview" src={receiptData} alt="پیش‌نمایش فیش پرداخت"/>}<div className={`payment-check ${paymentConfirmed?"checked":""}`} role="checkbox" aria-checked={paymentConfirmed} tabIndex={receiptData&&!receiptProcessing?0:-1} onClick={()=>{if(receiptData&&!receiptProcessing)setPaymentConfirmedByOrder(v=>({...v,[o.order_id]:!v[o.order_id]}));}} onKeyDown={e=>{if((e.key===" "||e.key==="Enter")&&receiptData&&!receiptProcessing){e.preventDefault();setPaymentConfirmedByOrder(v=>({...v,[o.order_id]:!v[o.order_id]}));}}}><span>{paymentConfirmed?<Check size={17}/>:null}</span><b>پرداخت کامل فاکتور را انجام دادم</b></div><button className="shop-submit" disabled={paymentReportingId===o.order_id||!o.card_number||!receiptData||!paymentConfirmed||receiptProcessing} onClick={()=>reportPayment(o)}>{paymentReportingId===o.order_id?"در حال ارسال فیش…":"ارسال فیش و اعلام پرداخت"}</button><small className="receipt-help">عکس فیش همراه با اعلام پرداخت برای فروشگاه ارسال می‌شود.</small></div>}</div>}
      {o.payment_verified_at&&<p className="payment-reported-note">پرداخت کامل شما توسط فروشگاه تأیید شد. سفارش برای ارسال آماده است.</p>}
      {o.manager_note&&<p>پیام فروشگاه: {o.manager_note}</p>}
    </article>})}</div></section>}
    <section className="shop-checkout shop-special-request"><div className="shop-section-head"><div><h2>محصولی که دنبالش هستی پیدا نکردی؟</h2><p>درخواست کالای خارج از کاتالوگ</p></div><Camera size={22}/></div><div className="shop-customer"><input value={requestName} onChange={e=>setRequestName(e.target.value)} placeholder="نام محصول موردنظرت چیه؟"/><textarea value={requestNote} onChange={e=>setRequestNote(e.target.value)} placeholder="برند، مدل، اندازه یا توضیح بیشتر"/><label className="shop-upload"><Camera size={18}/><span>{requestImage?"عکس انتخاب شد":"انتخاب عکس محصول"}</span><input type="file" accept="image/*" onChange={e=>handleRequestImage(e.target.files?.[0])}/></label>{requestImage&&<img className="shop-request-preview" src={requestImage} alt="پیش‌نمایش"/>}<button className="shop-submit" onClick={sendCatalogRequest} disabled={!requestName.trim()||sending}><Send size={17}/> ارسال درخواست کالا</button>{requestSent&&<p className="shop-request-success">درخواستت ثبت شد ❤️</p>}</div>{requests.length>0&&<div className="web-order-list">{requests.slice(0,10).map(r=><article className="web-order-card" key={r.id}><div className="web-order-top"><b>{r.product_name}</b><span>{r.status==="pending"?"در انتظار بررسی":r.status==="approved"?"تأیید شده":r.status==="rejected"?"رد شده":r.status}</span></div>{r.note&&<p>{r.note}</p>}{r.manager_note&&<p className="payment-reported-note"><b>پاسخ فروشگاه:</b> {r.manager_note}</p>}<div className="customer-request-chat" style={{display:"grid",gap:8,marginTop:10}}><b><MessageCircle size={16}/> گفت‌وگو با مدیریت</b>{(requestChats[r.id]||[]).length===0?<small className="customer-request-chat-empty">هنوز پیامی در این گفت‌وگو ثبت نشده است.</small>:(requestChats[r.id]||[]).map((m:any)=><div key={m.id} style={{justifySelf:m.sender_role==="customer"?"end":"start",maxWidth:"88%",padding:10,borderRadius:12,background:m.sender_role==="customer"?"#dbeafe":"#dcfce7"}}><small>{m.sender_role==="customer"?"شما":"فروشگاه"} · {new Date(m.created_at).toLocaleString("fa-IR")}</small><div style={{whiteSpace:"pre-wrap"}}>{m.message}</div></div>)}<textarea value={requestChatDrafts[r.id]||""} onChange={e=>setRequestChatDrafts(v=>({...v,[r.id]:e.target.value}))} placeholder="پیام یا پاسخ خود را برای فروشگاه بنویسید…"/><button className="shop-submit" disabled={requestChatSending===r.id||!(requestChatDrafts[r.id]||"").trim()} onClick={()=>sendRequestChat(r.id)}>{requestChatSending===r.id?"در حال ارسال…":"ارسال پیام"}</button></div></article>)}</div>}</section>
         {detailProduct&&(()=>{const p=detailProduct;const discounted=isDiscountActive(p,clockNow);const qty=cart.find(x=>x.product.id===p.id)?.qty||0;const rating=ratingSummaries[p.id];return <div className="shop-product-detail-backdrop" role="presentation" onClick={()=>setDetailProduct(null)}><section className="shop-product-detail" role="dialog" aria-modal="true" aria-label={"جزئیات "+p.name} onClick={e=>e.stopPropagation()}><button type="button" className="shop-detail-close" onClick={()=>setDetailProduct(null)} aria-label="بستن">×</button>{p.imageUrl?<img className="shop-detail-image" src={p.imageUrl} alt={p.name}/>:<div className="shop-detail-image shop-detail-placeholder"><ShoppingBag size={42}/></div>}<div className="shop-detail-content"><h2>{p.name}</h2><div className="shop-price shop-detail-price">{discounted&&<del>{fmt(p.sell)} تومان</del>}<strong>{fmt(price(p))} <small>تومان</small></strong></div>{discounted&&<span className="shop-product-discount-badge">٪{fmt(Number(p.discount||0))} تخفیف ویژه</span>}{p.description&&<p className="shop-detail-description">{p.description}</p>}<div className="shop-detail-rating"><span className="shop-rating-summary"><Star size={16} fill="currentColor"/> {fmt(Number(rating?.average_rating||0))} از ۵ <small>({fmt(Number(rating?.rating_count||0))} نظر)</small></span><div className="shop-rating-actions">{[1,2,3,4,5].map(n=><button type="button" key={n} disabled={ratingSavingId===p.id||!rating?.can_rate} onClick={()=>submitProductRating(p.id,n)} aria-label={"ثبت "+n+" ستاره"} title={rating?.can_rate?String(n)+" ستاره":"ثبت امتیاز پس از تحویل سفارش ممکن است"}><Star size={20} fill={Number(rating?.customer_rating||0)>=n?"currentColor":"none"}/></button>)}</div><small className="shop-rating-hint">{rating?.can_rate?"پس از دریافت سفارش می‌توانی امتیاز ثبت کنی":rating?.rating_count?"امتیاز مشتریان · ثبت امتیاز پس از تحویل سفارش":"امتیازدهی پس از دریافت سفارش فعال می‌شود"}</small></div><div className="shop-detail-order"><div className="shop-quantity"><button onClick={()=>add(p,-1)} disabled={!qty}><Minus size={18}/></button><b>{fmt(qty)}</b><button onClick={()=>add(p,1)} disabled={qty>=p.stock}><Plus size={18}/></button></div><button type="button" className="shop-submit" onClick={()=>{if(!qty)add(p,1);setDetailProduct(null);scrollToCart()}}>افزودن به سبد و ادامه سفارش</button></div></div></section></div>})()}
<button className="shop-floating-cart" onClick={scrollToCart} aria-label="نمایش سبد خرید"><ShoppingBag size={19}/><span>سبد</span><b>{fmt(cart.reduce((s,x)=>s+x.qty,0))}</b></button>
    {sent&&<div className="shop-toast" role="status">سفارش شما با موفقیت دریافت شد؛ سپاس از اعتمادتان ❤️</div>}{error&&<div className="shop-toast" role="alert">{error}</div>}
    <footer className="shop-footer">ابزارآلات مجتبی · ساوه <span>برای موجودی و قیمت نهایی با ما تماس بگیرید.</span></footer>
  </main>;
}
