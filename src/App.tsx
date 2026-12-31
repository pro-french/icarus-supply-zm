import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, NavLink, Route, Routes, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Minus, Moon, Plus, Search, ShoppingBag, Sun, X } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { categories, type CartLine, type Category, type Listing, type Order, type OrderStatus, type PaymentMethod, type Product, type ProductColor, type PublicListing, type SellerAccount } from "./types";
import { formatZmw, sellerOrderUrl, supabase, whatsappNumber } from "./lib/supabase";

type CartContextValue = {
  lines: CartLine[];
  add: (product: Product, size: string, color: string, quantity: number) => void;
  setQuantity: (productId: string, size: string, color: string, quantity: number) => void;
  setSize: (productId: string, oldSize: string, color: string, newSize: string) => void;
  remove: (productId: string, size: string, color: string) => void;
  count: number;
  subtotal: number;
  openCart: () => void;
  notify: (msg: string) => void;
};
const CartContext = createContext<CartContextValue | null>(null);
const useCart = () => {
  const value = useContext(CartContext);
  if (!value) throw new Error("Cart context is missing");
  return value;
};
const cartStorageKey = "icarus-supply-cart";
const themeStorageKey = "icarus-supply-theme";
const listingMediaBucket = "listing-media";

const namedColorHex: Record<string, string> = {
  black: "#111111", white: "#ffffff", navy: "#1e3a5f", burgundy: "#6d1d2c",
  cream: "#f3ece0", taupe: "#a8998a", espresso: "#4b3126", grey: "#808080",
  gray: "#808080", charcoal: "#374151", beige: "#d8c3a5", brown: "#6f4e37",
  blue: "#2563eb", red: "#dc2626", green: "#16a34a", olive: "#556b2f",
  pink: "#ec4899", purple: "#7c3aed", orange: "#ea580c", yellow: "#eab308",
  khaki: "#b5a67a", maroon: "#800000", tan: "#c29b61",
};

function guessColorHex(name: string): string {
  const key = name.trim().toLowerCase();
  if (namedColorHex[key]) return namedColorHex[key];
  const hit = Object.keys(namedColorHex).find((k) => key.includes(k));
  return hit ? namedColorHex[hit] : "#666666";
}

function getProductColors(product: Product): ProductColor[] {
  if (Array.isArray(product.colors) && product.colors.length > 0) {
    return product.colors.filter((c): c is ProductColor =>
      typeof c === "object" && c !== null && typeof c.name === "string" && c.name.trim().length > 0);
  }
  if (!product.color) return [];
  return product.color
    .split(/,|\/|;/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((name) => ({ name, hex: guessColorHex(name), in_stock: product.in_stock }));
}

function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem(themeStorageKey);
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(themeStorageKey, theme); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#0e0e10" : "#ffffff");
  }, [theme]);
  const toggleTheme = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  return { theme, toggleTheme };
}

function isSecureMediaUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

async function getFunctionFailureMessage(error: { message: string; context: unknown }): Promise<string> {
  if (error.context instanceof Response) {
    try {
      const body: unknown = await error.context.clone().json();
      if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
        return body.error;
      }
    } catch {
      return error.message;
    }
  }
  return error.message;
}

function useStoredCart() {
  const [lines, setLines] = useState<CartLine[]>(() => {
    try {
      const saved = localStorage.getItem(cartStorageKey);
      if (!saved) return [];
      const parsed: unknown = JSON.parse(saved);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is CartLine =>
            typeof item === "object" && item !== null && "product" in item && "size" in item && "quantity" in item)
        : [];
    } catch (error) {
      console.error("Could not restore saved cart:", error);
      return [];
    }
  });
  useEffect(() => {
    localStorage.setItem(cartStorageKey, JSON.stringify(lines));
  }, [lines]);
  useEffect(() => {
    const clearCart = () => setLines([]);
    window.addEventListener("icarus-cart-ordered", clearCart);
    return () => window.removeEventListener("icarus-cart-ordered", clearCart);
  }, []);
  const add = useCallback((product: Product, size: string, color: string, quantity: number) => {
    setLines((current) => {
      const match = current.find((line) => line.product.id === product.id && line.size === size && (line.color || "") === color);
      return match
        ? current.map((line) => line === match ? { ...line, quantity: line.quantity + quantity } : line)
        : [...current, { product, size, color, quantity }];
    });
  }, []);
  const setQuantity = useCallback((productId: string, size: string, color: string, quantity: number) => {
    setLines((current) => current.map((line) => line.product.id === productId && line.size === size && (line.color || "") === color ? { ...line, quantity: Math.max(1, quantity) } : line));
  }, []);
  const setSize = useCallback((productId: string, oldSize: string, color: string, newSize: string) => {
    setLines((current) => {
      const source = current.find((line) => line.product.id === productId && line.size === oldSize && (line.color || "") === color);
      if (!source || oldSize === newSize) return current;
      const duplicate = current.find((line) => line !== source && line.product.id === productId && line.size === newSize && (line.color || "") === color);
      return current.flatMap((line) => {
        if (line === source) return duplicate ? [] : [{ ...line, size: newSize }];
        if (line === duplicate) return [{ ...line, quantity: line.quantity + source.quantity }];
        return [line];
      });
    });
  }, []);
  const remove = useCallback((productId: string, size: string, color: string) => {
    setLines((current) => current.filter((line) => !(line.product.id === productId && line.size === size && (line.color || "") === color)));
  }, []);
  return { lines, add, setQuantity, setSize, remove };
}

function SplashLoader({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const t1 = window.setTimeout(() => setLeaving(true), 2450);
    const t2 = window.setTimeout(onDone, 2900);
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); };
  }, [onDone]);
  return (
    <div className={leaving ? "splash-loader leaving" : "splash-loader"} aria-label="Loading Icarus Supply ZM">
      <div className="splash-streaks">
        <div className="splash-streak" /><div className="splash-streak" /><div className="splash-streak" /><div className="splash-streak" /><div className="splash-streak" />
      </div>
      <div className="splash-halo" />
      <div className="splash-logo">
        <img src="/icarus_supply_zm_logo_4k_transparent.png" onError={(e) => { e.currentTarget.src = "/logo.png"; }} alt="Icarus Supply ZM" />
      </div>
      <div className="splash-brand">
        <p className="splash-brand-name">ICARUS SUPPLY ZM</p>
        <div className="splash-bar"><div className="splash-bar-fill" /></div>
        <p className="splash-brand-sub">EVERYDAY, ELEVATED.</p>
      </div>
    </div>
  );
}

function App() {
  const cart = useStoredCart();
  const { theme, toggleTheme } = useTheme();
  const [cartOpen, setCartOpen] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [toastMsg, setToastMsg] = useState("");
  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? "" : cur)), 2200);
  }, []);
  const count = cart.lines.reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = cart.lines.reduce((sum, line) => sum + line.product.price_zmw * line.quantity, 0);
  const context = useMemo(() => ({ ...cart, count, subtotal, openCart: () => setCartOpen(true), notify }), [cart, count, subtotal, notify]);
  return (
    <CartContext.Provider value={context}>
      <div className="app-shell">
        <Header theme={theme} onToggleTheme={toggleTheme} />
        <main><Routes>
          <Route path="/" element={<ShopPage />} />
          <Route path="/product/:id" element={<ProductPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes></main>
        <Footer />
        <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
        {showSplash && <SplashLoader onDone={() => setShowSplash(false)} />}
        {toastMsg && <div className="site-toast" role="status" aria-live="polite">{toastMsg}</div>}
      </div>
    </CartContext.Provider>
  );
}

function Header({ theme, onToggleTheme }: { theme: "light" | "dark"; onToggleTheme: () => void }) {
  const { count, openCart } = useCart();
  return <header className="site-header">
    <Link to="/" className="wordmark" aria-label="Icarus Supply home"><img src="/logo.png" alt="Icarus Supply ZM" /><span className="wordmark-label">ICARUS SUPPLY ZM</span></Link>
    <nav className="desktop-nav" aria-label="Main navigation"><NavLink to="/">Shop</NavLink><NavLink to="/contact">Contact</NavLink></nav>
    <div className="header-actions">
      <Link to="/contact" className="header-contact">Need help?</Link>
      <button className="theme-toggle" onClick={onToggleTheme} aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} title={theme === "dark" ? "Light mode" : "Dark mode"}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
      <button className="icon-button bag-button" onClick={openCart} aria-label={`Open cart, ${count} items`}><ShoppingBag size={19} /><span>Bag</span>{count > 0 && <b>{count}</b>}</button>
    </div>
  </header>;
}

function ShopPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [category, setCategory] = useState<Category | "All">("All");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"newest" | "price-asc" | "price-desc">("newest");
  useEffect(() => {
    let active = true;
    async function load() {
      if (!supabase) { setLoading(false); return; }
      const { data, error: queryError } = await supabase.from("products").select("*").order("created_at", { ascending: false });
      if (!active) return;
      if (queryError) setError(queryError.message);
      else setProducts((data ?? []) as Product[]);
      setLoading(false);
    }
    void load();
    return () => { active = false; };
  }, []);
  const visible = products
    .filter((product) =>
      (category === "All" || product.category === category) &&
      `${product.name} ${product.description} ${product.category}`.toLowerCase().includes(search.toLowerCase().trim()),
    )
    .sort((a, b) => sort === "price-asc" ? a.price_zmw - b.price_zmw : sort === "price-desc" ? b.price_zmw - a.price_zmw : 0);
  return <div className="page-container">
    <section className="hero">
      <div className="hero-copy"><p className="eyebrow">MADE FOR YOUR EVERYDAY</p><h1>Find your<br />own altitude.</h1><p className="hero-subtitle">A considered collection for wherever life takes you.</p><a className="button button-dark" href="#shop">Explore the collection <ArrowRight size={16} /></a></div>
      <div className="hero-art" role="img" aria-label="Minimal editorial image for Icarus Supply"><div className="hero-orbit" /><div className="hero-sun" /><span>ICARUS<br />SUPPLY</span></div>
      <div className="hero-index">01 / EVERYDAY UNIFORM</div>
    </section>
    <section className="trust-strip" aria-label="Store benefits"><div><span className="trust-icon">01</span><strong>Lusaka Delivery</strong><small>Reliable delivery across Lusaka</small></div><div><span className="trust-icon">02</span><strong>WhatsApp Support</strong><small>Real people, ready to help</small></div><div><span className="trust-icon">03</span><strong>Size Exchange</strong><small>Easy exchanges on unworn items</small></div></section>
    <section className="shop-section" id="shop">
      <div className="section-heading"><div><p className="eyebrow">THE ICARUS EDIT</p><h2>Shop the collection</h2></div><div className="shop-tools"><label className="search-box"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search pieces" aria-label="Search products" /></label><select className="sort-select" aria-label="Sort products" value={sort} onChange={(event) => setSort(event.target.value as "newest" | "price-asc" | "price-desc")}><option value="newest">Newest</option><option value="price-asc">Price: Low to High</option><option value="price-desc">Price: High to Low</option></select></div></div>
      <div className="filter-row" role="tablist" aria-label="Product categories">{(["All", ...categories] as const).map((item) => <button key={item} role="tab" aria-selected={category === item} className={category === item ? "filter active" : "filter"} onClick={() => setCategory(item)}>{item}</button>)}</div>
      {!supabase && <SetupNotice />}
      {error && <p className="notice error-notice">Could not load products: {error}</p>}
      {loading ? <div className="empty-state">Loading the collection…</div> : visible.length > 0 ? <div className="product-grid">{visible.map((product) => <ProductCard key={product.id} product={product} />)}</div> : <div className="empty-state"><span className="empty-mark">—</span><h3>{products.length ? "No pieces found" : "The next drop is on its way"}</h3><p>{products.length ? "Try another search or category." : "Check back soon for the latest from Icarus Supply."}</p></div>}
    </section>
    <SellerListingSection />
    <section className="newsletter-band"><p className="eyebrow">KEEP YOUR EYES UP</p><h2>Good things are<br />on the horizon.</h2><Link to="/contact" className="text-link">Talk to our team <ArrowRight size={15} /></Link></section>
  </div>;
}

function SellerListingSection() {
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      if (!supabase) { setLoading(false); return; }
      const { data, error: queryError } = await supabase
        .from("listings")
        .select("id,seller_id,title,price,description,image_url,video_url,created_at,seller:sellers(id,business_name,contact_platform,contact_link)")
        .order("created_at", { ascending: false });
      if (!active) return;
      if (queryError) setError(queryError.message);
      else setListings((data ?? []) as PublicListing[]);
      setLoading(false);
    }
    void load();
    return () => { active = false; };
  }, []);

  return <section className="seller-listings page-container" aria-labelledby="seller-listings-title">
    <div className="section-heading"><div><p className="eyebrow">INDEPENDENT BUSINESSES</p><h2 id="seller-listings-title">Shop our sellers</h2></div></div>
    {error && <p className="notice error-notice">Could not load seller listings: {error}</p>}
    {loading ? <div className="empty-state">Loading seller listings…</div> : listings.length ? <div className="product-grid">
      {listings.map((listing) => {
        const seller = Array.isArray(listing.seller) ? listing.seller[0] : listing.seller;
        const orderUrl = seller ? sellerOrderUrl(seller.contact_platform, seller.contact_link, listing.title, listing.price) : null;
        return <article className="seller-listing-card" key={listing.id}>
          <div className="product-image-wrap">{listing.image_url ? <img src={listing.image_url} alt={listing.title} loading="lazy" /> : <div className="image-placeholder"><span>SELLER LISTING</span></div>}</div>
          <div className="product-meta"><div><h3>{listing.title}</h3><p>{seller?.business_name ?? "Seller profile unavailable"}</p></div><div className="price">{formatZmw(listing.price)}</div></div>
          {listing.description && <p className="seller-listing-description">{listing.description}</p>}
          {listing.video_url && isSecureMediaUrl(listing.video_url) && <a className="seller-video-link" href={listing.video_url} target="_blank" rel="noopener noreferrer">Watch product video</a>}
          {orderUrl
            ? <a className="button button-dark seller-order-button" href={orderUrl} target="_blank" rel="noreferrer">Order via {seller?.contact_platform === "whatsapp" ? "WhatsApp" : "Instagram"} <ArrowRight size={15} /></a>
            : <p className="seller-contact-error">Seller contact link is invalid or unavailable.</p>}
        </article>;
      })}
    </div> : <div className="empty-state"><h3>No seller listings yet</h3><p>Listings from participating businesses will appear here.</p></div>}
  </section>;
}

function ProductCard({ product }: { product: Product }) {
  const isSale = product.original_price_zmw !== null && product.original_price_zmw > product.price_zmw;
  return <Link to={`/product/${product.id}`} className="product-card">
    <div className="product-image-wrap">{product.image_urls[0] ? <img src={product.image_urls[0]} alt={product.name} loading="lazy" /> : <div className="image-placeholder"><span>IS / ZM</span></div>}
      <div className="badges">{!product.in_stock ? <span className="badge sold-badge">Sold Out</span> : <>{product.is_new && <span className="badge">New</span>}{isSale && <span className="badge">Sale</span>}</>}</div><span className="quick-arrow"><ArrowRight size={16} /></span>
    </div>
    <div className="product-meta"><div><h3>{product.name}</h3><p>{product.color} · {product.category}</p></div><div className="price">{formatZmw(product.price_zmw)}{isSale && <del>{formatZmw(product.original_price_zmw!)}</del>}</div></div>
  </Link>;
}

function ProductPage() {
  const { id } = useParams();
  const { add, openCart, notify } = useCart();
  const [product, setProduct] = useState<Product | null>(null);
  const [imageIndex, setImageIndex] = useState(0);
  const [size, setSize] = useState("");
  const [selectedColor, setSelectedColor] = useState("");
  const [unitColors, setUnitColors] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    async function load() {
      if (!supabase || !id) { setLoading(false); return; }
      const { data, error: queryError } = await supabase.from("products").select("*").eq("id", id).maybeSingle();
      if (!active) return;
      if (queryError) setError(queryError.message);
      else if (data) {
        const result = data as Product;
        setProduct(result);
        setSize(result.sizes[0] ?? "One size");
        const opts = getProductColors(result);
        const firstInStock = opts.find((c) => c.in_stock);
        setSelectedColor(firstInStock?.name ?? "");
        setUnitColors(firstInStock ? [firstInStock.name] : []);
      }
      setLoading(false);
    }
    void load();
    return () => { active = false; };
  }, [id]);
  if (loading) return <div className="page-container inner-page"><p className="empty-state">Loading piece…</p></div>;
  if (!product) return <div className="page-container inner-page"><Link to="/" className="back-link"><ArrowLeft size={16} /> Back to shop</Link><div className="empty-state"><h2>Piece not found</h2><p>{error || "This product may have moved."}</p></div></div>;
  const sale = product.original_price_zmw !== null && product.original_price_zmw > product.price_zmw;
  const colorOptions = getProductColors(product);
  const inStockColors = colorOptions.filter((c) => c.in_stock);
  const hasInStockColor = colorOptions.length === 0 || inStockColors.length > 0;
  const canAdd = product.in_stock && hasInStockColor && (colorOptions.length === 0 || Boolean(selectedColor));
  const changeQuantity = (next: number) => {
    const q = Math.max(1, next);
    setQuantity(q);
    if (inStockColors.length > 0) {
      setUnitColors((cur) => {
        const fallback = selectedColor || inStockColors[0].name;
        if (q <= cur.length) return cur.slice(0, q);
        return [...cur, ...Array.from({ length: q - cur.length }, () => fallback)];
      });
    }
  };
  return <div className="page-container inner-page">
    <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to shop</Link>
    <div className="product-detail">
      <div className="gallery"><div className="gallery-main">{product.image_urls[imageIndex] ? <img src={product.image_urls[imageIndex]} alt={product.name} /> : <div className="image-placeholder"><span>IS / ZM</span></div>}<div className="gallery-counter">{String(imageIndex + 1).padStart(2, "0")} / {String(Math.max(product.image_urls.length, 1)).padStart(2, "0")}</div></div>
        {product.video_url && <video className="product-video" src={product.video_url} controls playsInline aria-label={`${product.name} product video`}>Your browser does not support video playback.</video>}
        {product.image_urls.length > 1 && <div className="thumb-row">{product.image_urls.map((url, index) => <button key={url} className={index === imageIndex ? "thumb selected" : "thumb"} onClick={() => setImageIndex(index)} aria-label={`Show product image ${index + 1}`}><img src={url} alt="" /></button>)}</div>}
      </div>
      <div className="detail-copy">{product.is_new && <span className="badge detail-badge">New</span>}<p className="eyebrow">{product.category} / ICARUS SUPPLY</p><h1>{product.name}</h1><div className="detail-price">{formatZmw(product.price_zmw)}{sale && <del>{formatZmw(product.original_price_zmw!)}</del>}</div>
        <div className="control-label" style={{ marginTop: 22 }}><span>Choose your colour</span><span className="muted">{selectedColor || (hasInStockColor ? "Select a colour" : "All colours sold out")}</span></div>
        <div className="color-options" role="radiogroup" aria-label="Choose your colour">{colorOptions.map((opt) => (
          <button key={opt.name} type="button" disabled={!opt.in_stock} aria-checked={selectedColor === opt.name} role="radio" title={opt.in_stock ? opt.name : `${opt.name} — Out of stock`} className={`color-swatch${selectedColor === opt.name ? " selected" : ""}${!opt.in_stock ? " out-of-stock" : ""}`} onClick={() => { if (opt.in_stock) { setSelectedColor(opt.name); setUnitColors((cur) => cur.length === 1 ? [opt.name] : cur); } }}>
            <span className="color-swatch-dot" style={{ backgroundColor: opt.hex || "#111" }} />
            <span>{opt.name}</span>
          </button>
        ))}</div>
        <p className="detail-description">{product.description || "Designed for everyday wear, made to move with you."}</p>
        <div className="control-label"><span>Choose your size</span><span className="muted">Size exchange available</span></div>
        <div className="size-options">{product.sizes.map((option) => <button key={option} className={size === option ? "size-option selected" : "size-option"} onClick={() => setSize(option)}>{option}</button>)}</div>
        <div className="control-label quantity-label">Quantity</div><div className="quantity-control"><button aria-label="Decrease quantity" onClick={() => changeQuantity(quantity - 1)}><Minus size={14} /></button><span>{quantity}</span><button aria-label="Increase quantity" onClick={() => changeQuantity(quantity + 1)}><Plus size={14} /></button></div>
        {quantity > 1 && inStockColors.length > 0 && <div style={{ marginTop: 14 }}>
          <div className="control-label"><span>Pick a colour for each item</span><span className="muted">{quantity} items</span></div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {Array.from({ length: quantity }, (_, idx) => (
              <label key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 11 }}>
                <span>Item {idx + 1}</span>
                <select className="sort-select" style={{ flex: 1, maxWidth: 200 }} value={unitColors[idx] || selectedColor || inStockColors[0].name} onChange={(e) => setUnitColors((cur) => { const next = [...cur]; while (next.length < quantity) next.push(selectedColor || inStockColors[0].name); next[idx] = e.target.value; return next; })}>
                  {inStockColors.map((opt) => <option key={opt.name} value={opt.name}>{opt.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>}
        <button className="button button-dark add-button" disabled={!canAdd} onClick={() => {
          if (inStockColors.length > 0 && quantity > 1) {
            for (let idx = 0; idx < quantity; idx++) {
              add(product, size, unitColors[idx] || selectedColor || inStockColors[0].name, 1);
            }
          } else {
            add(product, size, selectedColor || product.color, quantity);
          }
          notify(`Added ${quantity} × ${product.name} to bag`);
          openCart();
        }}>{!product.in_stock || !hasInStockColor ? "Sold out" : "Add to bag"} <ShoppingBag size={16} /></button>
        <p className="detail-note">Need a hand? <Link to="/contact">Message us on WhatsApp</Link></p>
      </div>
    </div>
  </div>;
}

function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { lines, setQuantity, setSize, remove, subtotal } = useCart();
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [area, setArea] = useState("");
  const [payment, setPayment] = useState<PaymentMethod>("MTN MoMo");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  useEffect(() => {
    document.body.classList.toggle("drawer-open", open);
    return () => document.body.classList.remove("drawer-open");
  }, [open]);
  async function submitOrder(event: FormEvent) {
    event.preventDefault();
    if (!lines.length) { setError("Your bag is empty."); return; }
    if (!supabase) { setError("Add your Supabase settings to .env to place orders."); return; }
    if (!whatsappNumber) { setError("Add VITE_WHATSAPP_NUMBER to your environment settings."); return; }
    setError(""); setSuccess(""); setSending(true);
    const whatsappWindow = window.open("about:blank", "_blank");
    const items = lines.map((line) => ({ product_id: line.product.id, name: line.product.name, size: line.size, color: line.color || line.product.color, quantity: line.quantity, unit_price_zmw: line.product.price_zmw }));
    const { error: saveError } = await supabase.from("orders").insert({
      customer_name: customerName.trim(), phone: phone.trim(), delivery_area: area.trim(), payment_method: payment, items, total_zmw: subtotal,
    });
    if (saveError) {
      whatsappWindow?.close();
      setError(`Could not save your order: ${saveError.message}`); setSending(false); return;
    }
    const itemText = lines.map((line) => `• ${line.product.name} — ${line.color || line.product.color} · ${line.size} × ${line.quantity}: ${formatZmw(line.product.price_zmw * line.quantity)}`).join("\n");
    const message = `Hello Icarus Supply ZM! I'd like to place an order:\n\n${itemText}\n\nSubtotal: ${formatZmw(subtotal)}\nName: ${customerName.trim()}\nPhone: ${phone.trim()}\nDelivery area: ${area.trim()}\nPayment: ${payment}`;
    if (whatsappWindow) whatsappWindow.location.href = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
    else window.location.href = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
    localStorage.removeItem(cartStorageKey);
    window.dispatchEvent(new Event("icarus-cart-ordered"));
    setSuccess("Order saved. Opening WhatsApp…"); setSending(false);
  }
  return <><button className={open ? "drawer-backdrop visible" : "drawer-backdrop"} onClick={onClose} aria-label="Close cart" tabIndex={open ? 0 : -1} /><aside className={open ? "cart-drawer open" : "cart-drawer"} aria-hidden={!open} aria-label="Shopping bag">
    <div className="drawer-heading"><div><p className="eyebrow">YOUR SELECTION</p><h2>Your bag <span>({lines.reduce((sum, line) => sum + line.quantity, 0)})</span></h2></div><button className="icon-button" onClick={onClose} aria-label="Close cart"><X size={20} /></button></div>
    {lines.length ? <><div className="cart-lines">{lines.map((line) => <div key={`${line.product.id}-${line.size}-${line.color || ""}`} className="cart-line">
      <Link to={`/product/${line.product.id}`} onClick={onClose} className="cart-image">{line.product.image_urls[0] ? <img src={line.product.image_urls[0]} alt="" /> : <span>IS</span>}</Link>
      <div className="cart-line-info"><Link to={`/product/${line.product.id}`} onClick={onClose}>{line.product.name}</Link><small>{formatZmw(line.product.price_zmw)}{line.color ? ` · ${line.color}` : ""}</small><select className="cart-size-select" aria-label={`Size for ${line.product.name}`} value={line.size} onChange={(event) => setSize(line.product.id, line.size, line.color || "", event.target.value)}>{line.product.sizes.map((option) => <option key={option}>{option}</option>)}</select><div className="cart-quantity"><button aria-label="Decrease item quantity" onClick={() => line.quantity === 1 ? remove(line.product.id, line.size, line.color || "") : setQuantity(line.product.id, line.size, line.color || "", line.quantity - 1)}><Minus size={12} /></button><span>{line.quantity}</span><button aria-label="Increase item quantity" onClick={() => setQuantity(line.product.id, line.size, line.color || "", line.quantity + 1)}><Plus size={12} /></button><button className="remove-link" onClick={() => remove(line.product.id, line.size, line.color || "")}>Remove</button></div></div>
      <strong className="cart-line-total">{formatZmw(line.product.price_zmw * line.quantity)}</strong>
    </div>)}</div>
    <form className="checkout-form" onSubmit={(event) => void submitOrder(event)}>
      <div className="subtotal-row"><span>Subtotal</span><strong>{formatZmw(subtotal)}</strong></div><p className="checkout-note">Delivery fees confirmed on WhatsApp.</p>
      <label>Your name<input required value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Full name" autoComplete="name" /></label>
      <label>Phone number<input required type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+260 97 000 0000" autoComplete="tel" /></label>
      <label>Delivery area<input required value={area} onChange={(event) => setArea(event.target.value)} placeholder="e.g. Kabulonga, Lusaka" /></label>
      <label>Payment preference<span className="select-wrap"><select value={payment} onChange={(event) => setPayment(event.target.value as PaymentMethod)}><option>MTN MoMo</option><option>Airtel Money</option><option>Cash on Delivery</option></select><ChevronDown size={16} /></span></label>
      {error && <p className="form-message error-notice">{error}</p>}{success && <p className="form-message success-message"><Check size={15} />{success}</p>}
      <button className="button button-dark whatsapp-button" type="submit" disabled={sending}>{sending ? "Saving order…" : "Order on WhatsApp"} <ArrowRight size={16} /></button>
    </form></> : <div className="empty-cart"><ShoppingBag size={28} /><h3>Your bag is taking a breather.</h3><p>Explore the collection and find your next favourite.</p><button className="button button-dark" onClick={onClose}>Continue shopping</button></div>}
  </aside></>;
}

function ContactPage() {
  const wa = whatsappNumber ? `https://wa.me/${whatsappNumber}` : "https://wa.me/";
  return <div className="page-container inner-page contact-page"><p className="eyebrow">WE’RE HERE TO HELP</p><h1>Let’s talk.</h1><p className="contact-intro">Questions about sizing, delivery, or your next favourite? Reach our team directly.</p>
    <div className="contact-grid"><a className="contact-card" href={wa} target="_blank" rel="noreferrer"><span className="contact-number">01 / WHATSAPP</span><h2>Message our team</h2><p>Order support, sizing advice and anything else you need.</p><span className="text-link">Chat on WhatsApp <ArrowRight size={15} /></span></a>
      <a className="contact-card" href="https://instagram.com/icarussupplyzm" target="_blank" rel="noreferrer"><span className="contact-number">02 / INSTAGRAM</span><h2>@icarussupplyzm</h2><p>Follow along for new drops, styling and what’s next.</p><span className="text-link">Find us on Instagram <ArrowRight size={15} /></span></a>
      <div className="contact-card"><span className="contact-number">03 / OPENING HOURS</span><h2>We’re around</h2><p>Monday – Saturday<br />09:00 – 18:00 CAT</p><span className="muted">We usually reply within one business day.</span></div>
      <div className="contact-card"><span className="contact-number">04 / LUSAKA</span><h2>Delivery & pickup</h2><p>Delivery available across Lusaka. Pickup details are arranged directly with our team after you get in touch.</p><span className="muted">Delivery fees confirmed at checkout.</span></div></div>
  </div>;
}

function AdminPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  useEffect(() => {
    if (!supabase) { setAuthLoading(false); return; }
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) setAuthError(error.message);
      setUser(data.session?.user ?? null); setAuthLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => subscription.unsubscribe();
  }, []);
  if (!supabase) return <div className="page-container inner-page"><SetupNotice /></div>;
  if (authLoading) return <div className="page-container inner-page">Checking your session…</div>;
  if (!user) return <AdminLogin initialError={authError} />;
  return <RoleDashboard user={user} />;
}

function RoleDashboard({ user }: { user: User }) {
  const [profile, setProfile] = useState<SellerAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      if (!supabase) { setLoading(false); return; }
      const { data, error: queryError } = await supabase
        .from("sellers")
        .select("id,business_name,role,contact_platform,contact_link,accepted_terms_at,created_at")
        .eq("id", user.id)
        .maybeSingle();
      if (!active) return;
      if (queryError) setError(queryError.message);
      else if (data) setProfile(data as SellerAccount);
      setLoading(false);
    }
    void loadProfile();
    return () => { active = false; };
  }, [user.id]);

  if (loading) return <div className="page-container inner-page">Loading account…</div>;
  if (error) return <div className="page-container inner-page"><p className="notice error-notice">Could not load your seller profile: {error}</p></div>;
  if (!profile) return <div className="page-container inner-page"><div className="setup-notice"><strong>Account role not configured</strong><p>An administrator must add a seller profile for <code>{user.email}</code> and assign the admin or seller role. See the onboarding steps in README.</p></div></div>;
  if (profile.role === "seller" && !profile.accepted_terms_at) {
    return <SellerTermsOnboarding onAccepted={(acceptedAt) => setProfile({ ...profile, accepted_terms_at: acceptedAt })} />;
  }
  return <>
    <SellerDashboard user={user} profile={profile} onProfileUpdated={setProfile} />
    {profile.role === "admin" && <AdminDashboard user={user} />}
  </>;
}

function SellerTermsOnboarding({ onAccepted }: { onAccepted: (acceptedAt: string) => void }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function acceptTerms(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !agreed) return;
    setBusy(true);
    setError("");
    const { data, error: acceptError } = await supabase.rpc("accept_seller_terms");
    if (acceptError) setError(`Could not record your acceptance: ${acceptError.message}`);
    else if (typeof data !== "string" || !data) setError("Could not confirm your acceptance. Please try again.");
    else {
      onAccepted(data);
      return;
    }
    setBusy(false);
  }

  return <div className="page-container seller-terms-page">
    <article className="seller-terms">
      <p className="eyebrow">SELLER ONBOARDING</p>
      <h1>Icarus Supply ZM Seller Terms &amp; Conditions</h1>
      <ol className="seller-terms-list">
        <li><h2>Our Role (Website Maintenance Only)</h2><p>Icarus Supply ZM provides the online platform, hosting, and technical maintenance to showcase your products. All customer inquiries, orders, payments, and deliveries are handled directly between you and your customers via your linked WhatsApp or Instagram account. Icarus Supply ZM is not responsible for order fulfillment, product quality, or customer disputes.</p></li>
        <li><h2>Weekly Payment Plan</h2><p>Access to a seller account is subject to the agreed weekly fee. Payments must be made on time each week. Payment plans and fees may change, and you will be notified at least one week in advance. Failure to pay within the agreed grace period may result in your listings being temporarily hidden or your account being suspended or deleted until the balance is cleared.</p></li>
        <li><h2>Product Listings &amp; Content</h2><p>You are responsible for ensuring that all product photos, descriptions, and prices you upload are accurate, honest, and legal to sell. Prohibited, counterfeit, or misleading items are not allowed and may be removed immediately without notice.</p></li>
        <li><h2>Account &amp; Post Deletion</h2><p>Icarus Supply ZM reserves the right to delete any product listing or terminate any seller account at any time if these terms are violated, if weekly payments are overdue, or if the platform undergoes structural changes. You may also request to have your account and listings removed at any time.</p></li>
        <li><h2>Platform Maintenance &amp; Availability</h2><p>While we work to keep the website online and running smoothly, occasional downtime may occur for updates or maintenance. Icarus Supply ZM is not liable for lost sales during maintenance windows.</p></li>
      </ol>
      <form className="seller-terms-form" onSubmit={(event) => void acceptTerms(event)}>
        <label><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} required /> <span>I agree to the Terms &amp; Conditions</span></label>
        {error && <p className="error-notice" role="alert">{error}</p>}
        <button className="button button-dark" disabled={!agreed || busy}>{busy ? "Saving acceptance…" : "Accept and continue"}</button>
      </form>
    </article>
  </div>;
}

function SellerDashboard({ user, profile, onProfileUpdated }: {
  user: User;
  profile: SellerAccount;
  onProfileUpdated: (profile: SellerAccount) => void;
}) {
  const [listings, setListings] = useState<Listing[]>([]);
  const [businessName, setBusinessName] = useState(profile.business_name);
  const [contactPlatform, setContactPlatform] = useState(profile.contact_platform);
  const [contactLink, setContactLink] = useState(profile.contact_link);
  const [editing, setEditing] = useState<Listing | null>(null);
  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  const [description, setDescription] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [listingsLoadError, setListingsLoadError] = useState("");
  const [totalWebsiteListings, setTotalWebsiteListings] = useState<number | null>(null);
  const [sellerAnalytics, setSellerAnalytics] = useState<Array<{
    id: string;
    business_name: string;
    contact_platform: SellerAccount["contact_platform"];
    listing_count: number;
  }>>([]);
  const [analyticsError, setAnalyticsError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [sellerActionBusy, setSellerActionBusy] = useState(false);
  const [sellerActionError, setSellerActionError] = useState("");
  const [sellerActionMessage, setSellerActionMessage] = useState("");
  const [newSellerBusinessName, setNewSellerBusinessName] = useState("");
  const [newSellerEmail, setNewSellerEmail] = useState("");
  const [newSellerPassword, setNewSellerPassword] = useState("");
  const [newSellerContactPlatform, setNewSellerContactPlatform] = useState<SellerAccount["contact_platform"]>("whatsapp");
  const [newSellerContactLink, setNewSellerContactLink] = useState("");

  const loadListings = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setAnalyticsError("");
    const pageSize = 500;
    const loadedListings: Listing[] = [];
    for (let offset = 0; ; offset += pageSize) {
      let query = supabase
        .from("listings")
        .select("id,seller_id,title,price,description,image_url,video_url,created_at")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (profile.role === "seller") query = query.eq("seller_id", user.id);
      const { data, error: queryError } = await query;
      if (queryError) {
        setListingsLoadError(queryError.message);
        setTotalWebsiteListings(null);
        setSellerAnalytics([]);
        setLoading(false);
        return;
      }
      const batch = (data ?? []) as Listing[];
      loadedListings.push(...batch);
      if (batch.length < pageSize) break;
    }
    setListings(loadedListings);
    setListingsLoadError("");
    if (profile.role === "admin") {
      setTotalWebsiteListings(loadedListings.length);
      const sellers: Array<{ id: string; business_name: string; contact_platform: SellerAccount["contact_platform"] }> = [];
      for (let offset = 0; ; offset += pageSize) {
        const { data, error: sellerError } = await supabase
          .from("sellers")
          .select("id,business_name,contact_platform")
          .eq("role", "seller")
          .order("business_name", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (sellerError) {
          setAnalyticsError(sellerError.message);
          setSellerAnalytics([]);
          setLoading(false);
          return;
        }
        const batch = data ?? [];
        sellers.push(...batch);
        if (batch.length < pageSize) break;
      }
      const counts = new Map<string, number>();
      for (const listing of loadedListings) {
        counts.set(listing.seller_id, (counts.get(listing.seller_id) ?? 0) + 1);
      }
      setSellerAnalytics(sellers.map((seller) => ({
          id: seller.id,
          business_name: seller.business_name,
          contact_platform: seller.contact_platform,
          listing_count: counts.get(seller.id) ?? 0,
      })));
      setAnalyticsError("");
    } else {
      setTotalWebsiteListings(null);
      setSellerAnalytics([]);
      setAnalyticsError("");
    }
    setLoading(false);
  }, [profile.role, user.id]);

  useEffect(() => { void loadListings(); }, [loadListings]);

  function startEditing(listing: Listing) {
    setEditing(listing);
    setTitle(listing.title);
    setPrice(String(listing.price));
    setDescription(listing.description);
    setImageUrl(listing.image_url ?? "");
    setVideoUrl(listing.video_url ?? "");
    setImageFile(null);
    setVideoFile(null);
    setError("");
    setMessage("");
  }

  function resetEditor() {
    setEditing(null);
    setTitle("");
    setPrice("");
    setDescription("");
    setImageUrl("");
    setVideoUrl("");
    setImageFile(null);
    setVideoFile(null);
  }

  function chooseMediaFile(file: File | undefined, kind: "image" | "video") {
    if (!file) return;
    const allowedTypes = kind === "image"
      ? ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]
      : ["video/mp4", "video/webm", "video/quicktime"];
    if (!allowedTypes.includes(file.type)) {
      if (kind === "image") setImageFile(null);
      else setVideoFile(null);
      setError(`Choose a supported ${kind} file (${kind === "image" ? "JPEG, PNG, WebP, GIF or AVIF" : "MP4, WebM or MOV"}).`);
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      if (kind === "image") setImageFile(null);
      else setVideoFile(null);
      setError("Each image or video must be 50 MB or smaller.");
      return;
    }
    setError("");
    setMessage("");
    if (kind === "image") {
      setImageFile(file);
      setImageUrl("");
    } else {
      setVideoFile(file);
      setVideoUrl("");
    }
  }

  async function uploadMedia(file: File): Promise<{ path: string; url: string } | { error: string }> {
    if (!supabase) return { error: "Supabase is not configured." };
    const extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
    const path = `${user.id}/${crypto.randomUUID()}${extension ? `.${extension}` : ""}`;
    const { error: uploadError } = await supabase.storage.from(listingMediaBucket).upload(path, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false,
    });
    if (uploadError) return { error: uploadError.message };
    const { data } = supabase.storage.from(listingMediaBucket).getPublicUrl(path);
    return { path, url: data.publicUrl };
  }

  async function cleanupUploadedMedia(paths: string[]): Promise<string> {
    if (!supabase || !paths.length) return "";
    const { error: cleanupError } = await supabase.storage.from(listingMediaBucket).remove(paths);
    return cleanupError ? ` Uploaded file cleanup failed: ${cleanupError.message}` : "";
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    if (!sellerOrderUrl(contactPlatform, contactLink, "listing", 0)) {
      setError("Enter a valid WhatsApp number/link or Instagram username/profile URL for the selected platform.");
      return;
    }
    setBusy(true); setError(""); setMessage("");
    const changes = { business_name: businessName.trim(), contact_platform: contactPlatform, contact_link: contactLink.trim() };
    const { error: updateError } = await supabase.from("sellers").update(changes).eq("id", user.id);
    if (updateError) setError(`Could not save your profile: ${updateError.message}`);
    else {
      onProfileUpdated({ ...profile, ...changes });
      setMessage("Seller profile saved.");
    }
    setBusy(false);
  }

  async function saveListing(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    if ((!imageFile && imageUrl.trim() && !isSecureMediaUrl(imageUrl.trim())) ||
      (!videoFile && videoUrl.trim() && !isSecureMediaUrl(videoUrl.trim()))) {
      setError("Use secure HTTPS URLs for listing images and videos.");
      return;
    }
    setBusy(true); setError(""); setMessage("");
    const uploadedPaths: string[] = [];
    let finalImageUrl = imageUrl.trim() || null;
    let finalVideoUrl = videoUrl.trim() || null;
    if (imageFile) {
      const upload = await uploadMedia(imageFile);
      if ("error" in upload) {
        setError(`Image upload failed: ${upload.error}`);
        setBusy(false);
        return;
      }
      uploadedPaths.push(upload.path);
      finalImageUrl = upload.url;
    }
    if (videoFile) {
      const upload = await uploadMedia(videoFile);
      if ("error" in upload) {
        const cleanupError = await cleanupUploadedMedia(uploadedPaths);
        setError(`Video upload failed: ${upload.error}.${cleanupError}`);
        setBusy(false);
        return;
      }
      uploadedPaths.push(upload.path);
      finalVideoUrl = upload.url;
    }
    const payload = {
      title: title.trim(),
      price: Number(price),
      description: description.trim(),
      image_url: finalImageUrl,
      video_url: finalVideoUrl,
    };
    const result = editing
      ? await supabase.from("listings").update(payload).eq("id", editing.id)
      : await supabase.from("listings").insert({ ...payload, seller_id: user.id });
    if (result.error) {
      const cleanupError = await cleanupUploadedMedia(uploadedPaths);
      setError(`Could not save listing: ${result.error.message}.${cleanupError}`);
      setBusy(false);
      return;
    }
    resetEditor();
    setMessage(editing ? "Listing updated." : "Listing published.");
    await loadListings();
    setBusy(false);
  }

  async function deleteListing(listing: Listing) {
    if (!supabase || !window.confirm(`Delete "${listing.title}"? This cannot be undone.`)) return;
    setError(""); setMessage("");
    const { error: deleteError } = await supabase.from("listings").delete().eq("id", listing.id);
    if (deleteError) setError(`Could not delete listing: ${deleteError.message}`);
    else { setMessage("Listing deleted."); await loadListings(); }
  }

  async function createSeller(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setSellerActionError("");
    setSellerActionMessage("");
    if (!sellerOrderUrl(newSellerContactPlatform, newSellerContactLink, "listing", 0)) {
      setSellerActionError("Enter a valid WhatsApp number/link or Instagram username/profile URL.");
      return;
    }
    setSellerActionBusy(true);
    const { data, error: createError } = await supabase.functions.invoke<{ seller_id: string }>("admin-sellers", {
      body: {
        action: "create_seller",
        business_name: newSellerBusinessName.trim(),
        email: newSellerEmail.trim(),
        temporary_password: newSellerPassword,
        contact_platform: newSellerContactPlatform,
        contact_link: newSellerContactLink.trim(),
      },
    });
    if (createError) {
      setSellerActionError(`Could not create seller: ${await getFunctionFailureMessage(createError)}`);
      setSellerActionBusy(false);
      return;
    }
    if (!data?.seller_id) {
      setSellerActionError("The seller account was not created. The Edge Function returned no seller ID.");
      setSellerActionBusy(false);
      return;
    }
    setNewSellerBusinessName("");
    setNewSellerEmail("");
    setNewSellerPassword("");
    setNewSellerContactLink("");
    setSellerActionMessage(`Seller account created for ${newSellerEmail.trim()}. Share the temporary password with them securely.`);
    await loadListings();
    setSellerActionBusy(false);
  }

  async function deleteSeller(seller: { id: string; business_name: string }) {
    if (!supabase || !window.confirm(`Delete seller "${seller.business_name}" and permanently remove their account, listings, and uploaded listing media?`)) return;
    setSellerActionBusy(true);
    setSellerActionError("");
    setSellerActionMessage("");
    const { data, error: deleteError } = await supabase.functions.invoke<{ deleted: boolean; warning?: string }>("admin-sellers", {
      body: { action: "delete_seller", seller_id: seller.id },
    });
    if (deleteError) {
      setSellerActionError(`Could not delete seller: ${await getFunctionFailureMessage(deleteError)}`);
      setSellerActionBusy(false);
      return;
    }
    if (!data?.deleted) {
      setSellerActionError("The seller account was not deleted. The Edge Function did not confirm the deletion.");
      setSellerActionBusy(false);
      return;
    }
    if (data.warning) setSellerActionError(data.warning);
    else setSellerActionMessage(`Seller "${seller.business_name}" and their listings were deleted.`);
    await loadListings();
    setSellerActionBusy(false);
  }

  async function signOut() {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError(signOutError.message);
  }

  return <div className="page-container admin-page">
    <div className="admin-heading"><div><p className="eyebrow">ICARUS SUPPLY / {profile.role.toUpperCase()}</p><h1>{profile.business_name}</h1><p className="muted">{user.email} · {profile.role}</p></div><button className="button button-outline" onClick={() => void signOut()}>Sign out</button></div>
    {profile.role === "admin" && <>
      <section className="admin-analytics-panel">
        <div className="admin-action-row"><h2>Listing analytics</h2><button className="button button-outline" onClick={() => void loadListings()}>Refresh</button></div>
        <div className="analytics-total"><strong>{loading ? "…" : totalWebsiteListings === null ? "—" : totalWebsiteListings}</strong><span>Total listings across the website</span></div>
        {analyticsError && <p className="notice error-notice">Could not load seller analytics: {analyticsError}</p>}
        {!loading && !analyticsError && (sellerAnalytics.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Business</th><th>Contact platform</th><th>Listings</th><th>Account</th></tr></thead><tbody>{sellerAnalytics.map((seller) => <tr key={seller.id}><td>{seller.business_name}</td><td>{seller.contact_platform === "whatsapp" ? "WhatsApp" : "Instagram"}</td><td>{seller.listing_count}</td><td><button className="table-action delete-action" disabled={sellerActionBusy} onClick={() => void deleteSeller(seller)}>Delete Seller</button></td></tr>)}</tbody></table></div> : <div className="empty-state"><h3>No seller accounts yet</h3><p>Create a seller account below to get started.</p></div>)}
      </section>
      <section className="admin-seller-create">
        <h2>Create a seller account</h2>
        <p className="muted">The seller will sign in with the temporary password and accept the terms before accessing their dashboard.</p>
        <form className="admin-form seller-create-form" onSubmit={(event) => void createSeller(event)}>
          <label>Business name<input required maxLength={120} value={newSellerBusinessName} onChange={(event) => setNewSellerBusinessName(event.target.value)} /></label>
          <div className="form-two-col">
            <label>Email<input type="email" required maxLength={254} autoComplete="email" value={newSellerEmail} onChange={(event) => setNewSellerEmail(event.target.value)} /></label>
            <label>Temporary password<input type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={newSellerPassword} onChange={(event) => setNewSellerPassword(event.target.value)} /><small>Use at least 12 characters and share it with the seller securely.</small></label>
          </div>
          <div className="form-two-col">
            <label>Contact platform<select value={newSellerContactPlatform} onChange={(event) => setNewSellerContactPlatform(event.target.value as SellerAccount["contact_platform"])}><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option></select></label>
            <label>WhatsApp / Instagram link<input required value={newSellerContactLink} onChange={(event) => setNewSellerContactLink(event.target.value)} placeholder="WhatsApp number/link or Instagram username/link" /></label>
          </div>
          {sellerActionError && <p className="error-notice" role="alert">{sellerActionError}</p>}
          {sellerActionMessage && <p className="form-message success-message"><Check size={15} />{sellerActionMessage}</p>}
          <button className="button button-dark" disabled={sellerActionBusy}>{sellerActionBusy ? "Working…" : "Create seller account"}</button>
        </form>
      </section>
    </>}
    <section className="seller-profile-panel">
      <h2>Seller contact details</h2>
      <p className="muted">These details are shown on your listings and receive customer orders.</p>
      <form className="admin-form seller-profile-form" onSubmit={(event) => void saveProfile(event)}>
        <label>Business name<input required value={businessName} onChange={(event) => setBusinessName(event.target.value)} /></label>
        <div className="form-two-col">
          <label>Order platform<select value={contactPlatform} onChange={(event) => setContactPlatform(event.target.value as SellerAccount["contact_platform"])}><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option></select></label>
          <label>Contact link<input required value={contactLink} onChange={(event) => setContactLink(event.target.value)} placeholder="WhatsApp number/link or Instagram username/link" /></label>
        </div>
        <button className="button button-outline" disabled={busy}>Save contact details</button>
      </form>
    </section>
    <div className="seller-listing-manager">
      <div className="admin-action-row"><h2>{profile.role === "admin" ? "All website listings / post moderation" : "Your listings"} <span className="seller-listing-count">{loading ? "…" : listingsLoadError ? "—" : listings.length}</span></h2></div>
      <form className="admin-form listing-editor-form" onSubmit={(event) => void saveListing(event)}>
        <h3>{editing ? "Edit listing" : "Add a listing"}</h3>
        <label>Title<input required value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Description<textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <div className="form-two-col">
          <label>Price (ZMW)<input type="number" min="0" step="0.01" required value={price} onChange={(event) => setPrice(event.target.value)} /></label>
          <label>Image URL<input type="url" value={imageUrl} onChange={(event) => { setImageUrl(event.target.value); setImageFile(null); }} placeholder="Paste an image URL" /></label>
        </div>
        <label>Or upload an image<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={(event) => { chooseMediaFile(event.target.files?.[0], "image"); event.target.value = ""; }} /><small>JPEG, PNG, WebP, GIF or AVIF; up to 50 MB.</small></label>
        {imageFile && <div className="selected-media"><span className="file-chip">{imageFile.name}</span><button type="button" className="table-action delete-action" onClick={() => setImageFile(null)}>Remove selected image</button></div>}
        <div className="form-two-col">
          <label>Video URL (optional)<input type="url" value={videoUrl} onChange={(event) => { setVideoUrl(event.target.value); setVideoFile(null); }} placeholder="Paste a video URL" /></label>
          <label>Or upload a video<input type="file" accept="video/mp4,video/webm,video/quicktime" onChange={(event) => { chooseMediaFile(event.target.files?.[0], "video"); event.target.value = ""; }} /><small>MP4, WebM or MOV; up to 50 MB.</small></label>
        </div>
        {videoFile && <div className="selected-media"><span className="file-chip">{videoFile.name}</span><button type="button" className="table-action delete-action" onClick={() => setVideoFile(null)}>Remove selected video</button></div>}
        <div className="editor-actions">{editing && <button type="button" className="button button-outline" onClick={resetEditor}>Cancel edit</button>}<button className="button button-dark" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Publish listing"}</button></div>
      </form>
      {error && <p className="notice error-notice">{error}</p>}{message && <p className="form-message success-message"><Check size={15} />{message}</p>}
      {loading ? <p>Loading listings…</p> : listingsLoadError ? <p className="notice error-notice">Could not load listings: {listingsLoadError}</p> : listings.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Title</th>{profile.role === "admin" && <th>Seller</th>}<th>Price</th><th>Created</th><th>Actions</th></tr></thead><tbody>{listings.map((listing) => {
        const owner = sellerAnalytics.find((seller) => seller.id === listing.seller_id);
        return <tr key={listing.id}><td>{listing.title}</td>{profile.role === "admin" && <td>{owner?.business_name ?? (listing.seller_id === user.id ? profile.business_name : "Unknown seller")}<small>{owner?.contact_platform ?? (listing.seller_id === user.id ? profile.contact_platform : "")}</small></td>}<td>{formatZmw(listing.price)}</td><td>{new Date(listing.created_at).toLocaleDateString()}</td><td><button className="table-action" onClick={() => startEditing(listing)}>Edit</button><button className="table-action delete-action" onClick={() => void deleteListing(listing)}>Delete</button></td></tr>;
      })}</tbody></table></div> : <div className="empty-state"><h3>No listings yet</h3><p>Publish a listing to show it in the seller marketplace.</p></div>}
    </div>
  </div>;
}

function AdminLogin({ initialError }: { initialError: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  async function login(event: FormEvent) {
    event.preventDefault(); if (!supabase) return;
    setBusy(true); setError("");
    const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
    if (authError) setError(authError.message);
    setBusy(false);
  }
  return <div className="page-container admin-login"><div className="login-card"><p className="eyebrow">ICARUS SUPPLY / ADMIN</p><h1>Seller sign in</h1><p className="muted">Use your Supabase Auth account to continue.</p><form className="admin-form" onSubmit={(event) => void login(event)}><label>Email<input type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></label><label>Password<input type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>{error && <p className="error-notice">{error}</p>}<button className="button button-dark" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button></form></div></div>;
}

function AdminDashboard({ user }: { user: User }) {
  const [tab, setTab] = useState<"products" | "orders">("products");
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Product | null | "new">(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!supabase) return;
    setError("");
    const [productResult, orderResult] = await Promise.all([
      supabase.from("products").select("*").order("created_at", { ascending: false }),
      supabase.from("orders").select("*").order("created_at", { ascending: false }),
    ]);
    if (productResult.error) setError(`Products: ${productResult.error.message}`);
    else setProducts((productResult.data ?? []) as Product[]);
    if (orderResult.error) setError((current) => current ? `${current} · Orders: ${orderResult.error.message}` : `Orders: ${orderResult.error.message}`);
    else setOrders((orderResult.data ?? []) as Order[]);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function toggleStock(product: Product) {
    if (!supabase) return;
    const { error: updateError } = await supabase.from("products").update({ in_stock: !product.in_stock }).eq("id", product.id);
    if (updateError) setError(updateError.message); else await load();
  }
  async function deleteProduct(product: Product) {
    if (!supabase || !window.confirm(`Delete "${product.name}"? This cannot be undone.`)) return;
    const { error: deleteError } = await supabase.from("products").delete().eq("id", product.id);
    if (deleteError) setError(deleteError.message); else await load();
  }
  async function updateOrder(id: string, status: OrderStatus) {
    if (!supabase) return;
    const { error: updateError } = await supabase.from("orders").update({ status }).eq("id", id);
    if (updateError) setError(updateError.message); else await load();
  }
  return <div className="page-container admin-page"><div className="admin-heading"><div><p className="eyebrow">ICARUS SUPPLY / ADMIN</p><h1>Store management</h1><p className="muted">{user.email}</p></div></div>
    <div className="admin-tabs"><button className={tab === "products" ? "admin-tab selected" : "admin-tab"} onClick={() => setTab("products")}>Products <span>{products.length}</span></button><button className={tab === "orders" ? "admin-tab selected" : "admin-tab"} onClick={() => setTab("orders")}>Orders <span>{orders.length}</span></button></div>
    {error && <p className="notice error-notice">{error}</p>}
    {tab === "products" ? <><div className="admin-action-row"><h2>Products</h2><button className="button button-dark" onClick={() => setEditing("new")}><Plus size={16} /> Add product</button></div>{loading ? <p>Loading dashboard…</p> : products.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Availability</th><th>Actions</th></tr></thead><tbody>{products.map((product) => <tr key={product.id}><td><div className="table-product">{product.image_urls[0] ? <img src={product.image_urls[0]} alt="" /> : <span className="table-placeholder">IS</span>}<strong>{product.name}</strong></div></td><td>{product.category}</td><td>{formatZmw(product.price_zmw)}</td><td><button className={product.in_stock ? "stock-pill in-stock" : "stock-pill sold-stock"} onClick={() => void toggleStock(product)}>{product.in_stock ? "In stock" : "Sold out"}</button></td><td><button className="table-action" onClick={() => setEditing(product)}>Edit</button><button className="table-action delete-action" onClick={() => void deleteProduct(product)}>Delete</button></td></tr>)}</tbody></table></div> : <div className="empty-state"><h3>No products yet</h3><p>Add your first product to start your storefront.</p></div>}</> :
      <><div className="admin-action-row"><h2>Orders</h2><button className="button button-outline" onClick={() => void load()}>Refresh</button></div>{loading ? <p>Loading orders…</p> : orders.length ? <div className="admin-table-wrap"><table className="admin-table order-table"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th></tr></thead><tbody>{orders.map((order) => <tr key={order.id}><td><strong>#{order.id.slice(0, 8)}</strong><small>{new Date(order.created_at).toLocaleDateString()}</small></td><td>{order.customer_name}<small>{order.phone} · {order.delivery_area}</small></td><td>{order.items.map((item) => `${item.name} (${item.size}) ×${item.quantity}`).join(", ")}</td><td>{formatZmw(order.total_zmw)}</td><td><select className="status-select" value={order.status} onChange={(event) => void updateOrder(order.id, event.target.value as OrderStatus)}><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option></select></td></tr>)}</tbody></table></div> : <div className="empty-state"><h3>No orders yet</h3><p>Customer orders will appear here.</p></div>}</>}
    {editing && <ProductEditor product={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
  </div>;
}

function ProductEditor({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [category, setCategory] = useState<Category>(product?.category ?? "Tops");
  const [price, setPrice] = useState(product?.price_zmw.toString() ?? "");
  const [originalPrice, setOriginalPrice] = useState(product?.original_price_zmw?.toString() ?? "");
  const [sizes, setSizes] = useState(product?.sizes.join(", ") ?? "");
  const [color, setColor] = useState(product?.color ?? "");
  const [colorList, setColorList] = useState<ProductColor[]>(() =>
    product ? getProductColors(product) : [],
  );
  const [isNew, setIsNew] = useState(product?.is_new ?? false);
  const [inStock, setInStock] = useState(product?.in_stock ?? true);
  const [images, setImages] = useState<string[]>(product?.image_urls ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [videoUrl, setVideoUrl] = useState<string | null>(product?.video_url ?? null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true); setError("");
    const urls = [...images];
    for (const file of files) {
      const path = `${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
      const { error: uploadError } = await supabase.storage.from("product-images").upload(path, file, { upsert: false });
      if (uploadError) { setError(`Image upload failed: ${uploadError.message}`); setBusy(false); return; }
      const { data } = supabase.storage.from("product-images").getPublicUrl(path);
      urls.push(data.publicUrl);
    }
    let finalVideoUrl = videoUrl;
    if (videoFile) {
      const path = `products/${crypto.randomUUID()}-${videoFile.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
      const { error: uploadError } = await supabase.storage.from(listingMediaBucket).upload(path, videoFile, {
        contentType: videoFile.type,
        cacheControl: "3600",
        upsert: false,
      });
      if (uploadError) { setError(`Video upload failed: ${uploadError.message}`); setBusy(false); return; }
      const { data } = supabase.storage.from(listingMediaBucket).getPublicUrl(path);
      finalVideoUrl = data.publicUrl;
    }
    const cleanColors = colorList.map((c) => ({ ...c, name: c.name.trim() })).filter((c) => c.name);
    const payload = {
      name: name.trim(), description: description.trim(), category, price_zmw: Number(price),
      original_price_zmw: originalPrice ? Number(originalPrice) : null,
      sizes: sizes.split(",").map((part) => part.trim()).filter(Boolean),
      color: color.trim() || cleanColors[0]?.name || "Default",
      colors: cleanColors,
      image_urls: urls, video_url: finalVideoUrl, is_new: isNew, in_stock: inStock,
    };
    const result = product
      ? await supabase.from("products").update(payload).eq("id", product.id)
      : await supabase.from("products").insert(payload);
    if (result.error) { setError(result.error.message); setBusy(false); return; }
    setBusy(false); onSaved();
  }
  return <div className="modal-backdrop" role="presentation" onClick={onClose}><section className="editor-modal" role="dialog" aria-modal="true" aria-labelledby="editor-title" onClick={(event) => event.stopPropagation()}>
    <div className="editor-heading"><div><p className="eyebrow">INVENTORY</p><h2 id="editor-title">{product ? "Edit product" : "Add a product"}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close editor"><X size={20} /></button></div>
    <form className="admin-form editor-form" onSubmit={(event) => void save(event)}>
      <label>Product name<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>Description<textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <div className="form-two-col"><label>Category<select value={category} onChange={(event) => setCategory(event.target.value as Category)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label><label>Color<input required value={color} onChange={(event) => setColor(event.target.value)} /></label></div>
      <div className="form-two-col"><label>Price (ZMW)<input type="number" min="0" step="0.01" required value={price} onChange={(event) => setPrice(event.target.value)} /></label><label>Original price (optional)<input type="number" min="0" step="0.01" value={originalPrice} onChange={(event) => setOriginalPrice(event.target.value)} /></label></div>
      <label>Sizes <small>Separate sizes with commas. Use “One size” for accessories.</small><input required value={sizes} onChange={(event) => setSizes(event.target.value)} placeholder="S, M, L, XL" /></label>
      <div className="control-label" style={{ marginTop: 12 }}><span>Colour variants &amp; stock</span><button type="button" className="table-action" onClick={() => setColorList((cur) => [...cur, { name: "", hex: "#111111", in_stock: true }])}>+ Add colour</button></div>
      <div className="color-editor-list">{colorList.map((item, idx) => (
        <div key={idx} className="color-editor-row">
          <input placeholder="e.g. Black" value={item.name} onChange={(e) => {
            const nextName = e.target.value;
            const autoHex = guessColorHex(nextName);
            setColorList((cur) => cur.map((c, i) => i === idx ? { ...c, name: nextName, hex: nextName.trim() ? autoHex : c.hex } : c));
          }} />
          <input type="color" aria-label="Colour swatch" value={item.hex || "#111111"} onChange={(e) => setColorList((cur) => cur.map((c, i) => i === idx ? { ...c, hex: e.target.value } : c))} />
          <label className="checkbox-inline"><input type="checkbox" checked={item.in_stock} onChange={(e) => setColorList((cur) => cur.map((c, i) => i === idx ? { ...c, in_stock: e.target.checked } : c))} /> In stock</label>
          <button type="button" className="table-action delete-action" onClick={() => setColorList((cur) => cur.filter((_, i) => i !== idx))}>Remove</button>
        </div>
      ))}</div>
      <label>Product photos <small>JPEG, PNG, WebP, GIF or AVIF; up to 10 MB each. Existing photos remain unless removed below.</small><input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple onChange={(event) => {
        const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];
        const chosen = Array.from(event.target.files ?? []);
        const valid = chosen.filter((file) => allowed.includes(file.type) && file.size <= 10 * 1024 * 1024);
        if (valid.length !== chosen.length) setError("Some files were skipped (only JPEG, PNG, WebP, GIF or AVIF up to 10 MB allowed).");
        else setError("");
        setFiles((current) => [...current, ...valid]);
        event.target.value = "";
      }} /></label>
      {(images.length > 0 || files.length > 0) && <div className="image-manage-row">{images.map((url, index) => <div key={url} className="managed-image"><img src={url} alt={`Product ${index + 1}`} /><button type="button" onClick={() => setImages((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove image ${index + 1}`}><X size={13} /></button></div>)}{files.map((file, index) => <span className="file-chip" key={`${file.name}-${index}`}>{file.name}</span>)}</div>}
      <label>Product video (MP4/WebM/MOV) <small>Optional. Existing video stays unless you replace or remove it.</small><input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" onChange={(event) => setVideoFile(event.target.files?.[0] ?? null)} /></label>
      {(videoFile || videoUrl) && <div className="image-manage-row">{videoFile ? <span className="file-chip">{videoFile.name}</span> : <a className="file-chip" href={videoUrl ?? undefined} target="_blank" rel="noreferrer">Current product video</a>}<button type="button" className="table-action delete-action" onClick={() => { setVideoFile(null); setVideoUrl(null); }}>Remove video</button></div>}
      <div className="checkbox-row"><label><input type="checkbox" checked={isNew} onChange={(event) => setIsNew(event.target.checked)} /> Mark as new</label><label><input type="checkbox" checked={inStock} onChange={(event) => setInStock(event.target.checked)} /> In stock</label></div>
      {error && <p className="error-notice">{error}</p>}<div className="editor-actions"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={busy}>{busy ? "Saving…" : "Save product"}</button></div>
    </form>
  </section></div>;
}

function SetupNotice() {
  return <div className="setup-notice"><strong>Store setup needed</strong><p>Configure <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to connect this storefront to your Supabase project.</p></div>;
}
function Footer() {
  return <footer className="site-footer"><Link to="/" className="wordmark footer-mark"><img src="/logo.png" alt="Icarus Supply ZM" /></Link><p>Everyday, elevated.</p><div><Link to="/">Shop</Link><Link to="/contact">Contact</Link><Link to="/admin">Seller login</Link></div><small>© {new Date().getFullYear()} Icarus Supply ZM</small></footer>;
}
function NotFound() { return <div className="page-container inner-page empty-state"><h1>Not found</h1><p>That page isn’t part of this collection.</p><Link className="button button-dark" to="/">Back to shop</Link></div>; }

export default App;
