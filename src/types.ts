export const categories = ["Tops", "Bottoms", "Outerwear", "Shoes", "Accessories"] as const;
export type Category = (typeof categories)[number];
export type OrderStatus = "pending" | "confirmed" | "delivered" | "cancelled";
export type PaymentMethod = "MTN MoMo" | "Airtel Money" | "Cash on Delivery";
export type UserRole = "admin" | "seller";
export type ContactPlatform = "whatsapp" | "instagram";

export interface SellerAccount {
  id: string;
  business_name: string;
  role: UserRole;
  contact_platform: ContactPlatform;
  contact_link: string;
  accepted_terms_at: string | null;
  created_at: string;
}

export interface Listing {
  id: string;
  seller_id: string;
  title: string;
  price: number;
  description: string;
  image_url: string | null;
  video_url: string | null;
  created_at: string;
}

export interface PublicListing extends Listing {
  seller: Pick<SellerAccount, "id" | "business_name" | "contact_platform" | "contact_link">
    | Pick<SellerAccount, "id" | "business_name" | "contact_platform" | "contact_link">[];
}

export interface ProductColor {
  name: string;
  hex: string;
  in_stock: boolean;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  category: Category;
  price_zmw: number;
  original_price_zmw: number | null;
  sizes: string[];
  color: string;
  colors?: ProductColor[];
  image_urls: string[];
  video_url: string | null;
  is_new: boolean;
  in_stock: boolean;
  created_at: string;
}

export interface CartLine {
  product: Product;
  size: string;
  color: string;
  quantity: number;
}

export interface Order {
  id: string;
  customer_name: string;
  phone: string;
  delivery_area: string;
  payment_method: PaymentMethod;
  items: Array<{ product_id: string; name: string; size: string; color?: string; quantity: number; unit_price_zmw: number }>;
  total_zmw: number;
  status: OrderStatus;
  created_at: string;
}
