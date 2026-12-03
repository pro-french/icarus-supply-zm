export const categories = ["Tops", "Bottoms", "Outerwear", "Shoes", "Accessories"] as const;
export type Category = (typeof categories)[number];
export type OrderStatus = "pending" | "confirmed" | "delivered" | "cancelled";
export type PaymentMethod = "MTN MoMo" | "Airtel Money" | "Cash on Delivery";

export interface Product {
  id: string;
  name: string;
  description: string;
  category: Category;
  price_zmw: number;
  original_price_zmw: number | null;
  sizes: string[];
  color: string;
  image_urls: string[];
  is_new: boolean;
  in_stock: boolean;
  created_at: string;
}

export interface CartLine {
  product: Product;
  size: string;
  quantity: number;
}

export interface Order {
  id: string;
  customer_name: string;
  phone: string;
  delivery_area: string;
  payment_method: PaymentMethod;
  items: Array<{ product_id: string; name: string; size: string; quantity: number; unit_price_zmw: number }>;
  total_zmw: number;
  status: OrderStatus;
  created_at: string;
}
