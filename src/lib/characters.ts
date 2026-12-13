/**
 * The store's two assistants announce business alerts:
 *   Haru (girl): new orders, deliveries, low stock, staff work, products and customers
 *   Jin (boy)  : money — payments, bank transfers, staff payment requests, sales milestones
 */
export interface Character {
  name: "Haru" | "Jin";
  face: string;
}
const HARU: Character = { name: "Haru", face: "/mascots/girl-face.png" };
const JIN: Character = { name: "Jin", face: "/mascots/boy-face.png" };

export function characterFor(category: string, kind?: string): Character {
  if (category === "payments" || kind === "withdrawal_request" || kind === "sales_milestone") return JIN;
  return HARU;
}
